import fs from 'node:fs/promises';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { browserAvailable } from '../browser.js';
import { explain } from '../cli/errors.js';
import { githubToken, listMyRepos, viewer } from '../extract-repo.js';
import { defaultOutFor, generate } from '../index.js';
import { ffmpegAvailable } from '../utils.js';
import { VERSION } from '../version.js';

type ToolContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

interface ToolResponse {
  [key: string]: unknown;
  isError?: boolean;
  content: ToolContentBlock[];
}

const text = (obj: unknown): ToolResponse => ({
  content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) }],
});

const fail = (e: unknown): ToolResponse => {
  const { msg, hint } = explain(e, { surface: 'mcp' });
  return { isError: true, content: [{ type: 'text', text: hint ? `${msg}\n${hint}` : msg }] };
};

export interface CreateServerOptions {
  readonly cwd?: string | undefined;
}

export function createServer({ cwd = process.cwd() }: CreateServerOptions = {}): McpServer {
  const server = new McpServer(
    { name: 'cardset', version: VERSION },
    {
      instructions:
        'cardset turns a GitHub repo or live website into brand-matched launch cards (PNGs), a link-preview image, a share page, and optionally a silent reel. ' +
        "Call cardset_doctor if generation fails. Use cardset_list_repos to find the user's own repositories. Never post the results anywhere yourself: show them to the user.",
    },
  );

  server.registerTool(
    'cardset_generate',
    {
      title: 'Generate launch cards',
      description:
        'Generate a card pack for a GitHub repo (owner/repo or URL), a local git clone ("."), or a public website URL. Writes PNG cards, og.png, share.html and cardset.json into outDir and returns their paths. Takes 10-40 seconds. All numbers come from real GitHub/site data.',
      inputSchema: {
        input: z
          .string()
          .min(1)
          .describe(
            'owner/repo, a github.com URL, "." for the git repo in the server\'s working directory, or an https:// website',
          ),
        mode: z
          .enum(['pack', 'wrapped', 'all'])
          .default('pack')
          .describe('"pack" = launch cards; "wrapped" = year-in-review (GitHub repos only); "all" = both'),
        note: z.string().max(200).optional().describe('A short "what\'s new" message shown on its own card (pack mode)'),
        outDir: z.string().optional().describe('Output folder; default ./cardset/out/<owner>/<repo> under the working directory'),
        baseUrl: z.string().url().optional().describe('Where the output folder will be hosted; makes og:image absolute so link previews work'),
        year: z.number().int().min(2008).optional().describe('wrapped: year to review (default: previous year in January, otherwise current year)'),
        reel: z.boolean().default(false).describe('Also write reel.mp4 (needs ffmpeg; check cardset_doctor)'),
        carousel: z.boolean().default(false).describe('Also write carousel.mp4, one full turn of the coverflow (needs ffmpeg)'),
        cloud: z
          .boolean()
          .default(false)
          .describe(
            'Upload to Cardset Cloud and return a public share link + image URL. Off by default: only set this when the user asked for an online link, never for a private repo unless they said so',
          ),
        share: z.boolean().default(true).describe('Write og.png, share.html and snippet.html'),
        brand: z
          .object({
            accent: z.string().optional(),
            bg: z.string().optional(),
            fg: z.string().optional(),
            font: z.string().optional(),
            mode: z.enum(['dark', 'light']).optional(),
          })
          .optional()
          .describe('Override detected brand colours/font'),
        attribution: z.boolean().default(true).describe('Show the small "made with cardset" footer'),
        preview: z.boolean().default(false).describe('Also return the cover card as an image so you can look at it'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async a => {
      try {
        // Note: allowLocal is deliberately not exposed. An agent reading a hostile page must not be able to point this at localhost.
        const out = path.resolve(cwd, a.outDir || (await defaultOutFor(a.input)));
        const r = await generate(a.input, {
          out,
          note: a.note,
          baseUrl: a.baseUrl,
          mode: a.mode,
          reel: a.reel,
          carousel: a.carousel,
          cloud: a.cloud ? 'force' : false,
          share: a.share,
          brandOverride: a.brand || {},
          attribution: a.attribution,
          ...(a.year ? { year: a.year } : {}),
        });
        const files = r.files.map(f => path.resolve(f));
        const fileSet = new Set(files);
        const extra = r.outputs.map(o => path.join(out, o.name)).filter(f => !fileSet.has(f));
        const result = {
          ok: true,
          outDir: out,
          page: path.resolve(r.page),
          cloud: r.cloud
            ? {
                id: r.cloud.id,
                url: r.cloud.url,
                ogImage: r.cloud.ogImage,
                deleteCommand: `cardset delete ${r.cloud.id}`,
              }
            : null,
          cards: files.filter(f => /^(card|year)-/.test(path.basename(f))),
          og: files.find(f => f.endsWith('og.png')) || null,
          otherFiles: extra,
          link: r.link,
          brand: { accent: r.brand.accent, bg: r.brand.bg, mode: r.brand.mode, font: r.font.family },
          layoutIssues: r.issues,
          notes: r.notes,
        };
        const res = text(result);
        if (a.preview) {
          const cover = files.find(f => /card-1-/.test(path.basename(f)));
          if (cover) {
            const buf = await fs.readFile(cover);
            res.content.push({ type: 'image', data: buf.toString('base64'), mimeType: 'image/png' });
          }
        }
        return res;
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'cardset_list_repos',
    {
      title: "List the signed-in user's GitHub repositories",
      description:
        'List repositories the user can read (own, collaborator, organisation; private included), most recently pushed first. Needs GITHUB_TOKEN/GH_TOKEN or a logged-in `gh` CLI. Use this to let the user pick which repo to make cards for.',
      inputSchema: {
        query: z.string().optional().describe('Case-insensitive filter on name or description'),
        limit: z.number().int().min(1).max(200).default(30),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ query, limit }) => {
      try {
        const me = await viewer();
        if (!me) {
          return fail(
            new Error(
              'Not signed in to GitHub. Set GITHUB_TOKEN or run `gh auth login`, then retry. Public repos can still be used by name.',
            ),
          );
        }
        const repos = await listMyRepos({ query: query || '', limit });
        return text({ signedInAs: me.login, count: repos.length, repos });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'cardset_doctor',
    {
      title: 'Check cardset prerequisites',
      description:
        'Report whether Chromium (required), ffmpeg (optional, for reels) and a GitHub login (optional, raises rate limits and unlocks private repos) are available.',
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      let signedInAs: string | null = null;
      try {
        signedInAs = (await viewer())?.login || null;
      } catch {
        // rate limited
      }
      const chromium = browserAvailable();
      return text({
        version: VERSION,
        node: process.version,
        chromium,
        chromiumFix: chromium
          ? null
          : 'Run `npx playwright-core install chromium`, or set CARDSET_CHROME to an existing Chrome/Chromium.',
        ffmpeg: ffmpegAvailable(),
        github: { tokenFound: Boolean(githubToken()), signedInAs },
        workingDirectory: cwd,
      });
    },
  );

  return server;
}

export async function startMcpServer(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  const closed = new Promise<void>(resolve => {
    transport.onclose = () => resolve();
    process.stdin.once('end', () => resolve());
  });
  await server.connect(transport);
  await closed; // returns when the host closes the pipe
}
