import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as p from '@clack/prompts';
import pc from 'picocolors';
import { NoBrowserError, resolvePlaywrightCli } from '../browser.js';
import { defaultWrappedYear } from '../default-year.js';
import { githubToken, listMyRepos, parseRepoRef, viewer } from '../extract-repo.js';
import { defaultOutFor, generate } from '../index.js';
import type {
  BrandOverride,
  CloudOption,
  GenerateMode,
  GenerateOptions,
  GenerateResult,
  ListedRepo,
  RateLimitInfo,
  StepCallback,
  StepId,
} from '../types.js';
import { ffmpegAvailable, formatBytes, getErrorMessage, getErrorName } from '../utils.js';
import { parseCli, UsageError, type ParsedCli } from './args.js';
import { runDelete } from './delete.js';
import { explain } from './errors.js';
import { HELP, MCP_HELP, VERSION } from './help.js';
import { logo } from './logo.js';
import { openInBrowser } from './open.js';

const tag = pc.bgCyan(pc.black(' cardset '));
const dim = pc.dim;
const secs = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;
const tidy = (f: string): string => {
  const r = path.relative(process.cwd(), f);
  return r && !r.startsWith('..') ? r : f;
};
const hostOf = (u: string): string => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

// "owner/name" of the git repo in the current directory, if its origin is on GitHub.
function localRepo(): string | null {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .trim()
      .replace(/^git@github\.com:/, 'https://github.com/');
    const ref = /github\.com\//i.test(url) ? parseRepoRef(url) : null;
    return ref ? `${ref.owner}/${ref.name}` : null;
  } catch {
    return null;
  }
}

function validateSource(v: string | undefined): string | undefined {
  const s = (v || '').trim();
  if (!s) return 'Enter a GitHub repo, a URL, or . for this repo';
  if (s === '.' || /^https?:\/\//i.test(s) || parseRepoRef(s) || /^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(s)) return undefined;
  try {
    if (fs.statSync(s).isDirectory()) return undefined;
  } catch {
    // not a path
  }
  return 'That does not look like owner/repo, a URL, or a folder';
}

const isRepoInput = (v: string): boolean =>
  v === '.' || (Boolean(parseRepoRef(v)) && (!/^https?:\/\//i.test(v) || /^https?:\/\/(www\.)?github\.com\//i.test(v)));

function bail<T>(v: T): Exclude<T, symbol> {
  if (p.isCancel(v)) {
    p.cancel('Cancelled. Nothing was written.');
    process.exit(0);
  }
  return v as Exclude<T, symbol>;
}

// ---------------------------------------------------------------- generation with a progress thread
interface RepoStepDetail {
  name?: string;
  stars?: number;
  language?: string | null;
  rate?: RateLimitInfo | null;
}

type DoneFormatter = string | ((detail: Record<string, unknown>) => string);

const LABELS: Readonly<Record<StepId, readonly [string, DoneFormatter]>> = {
  browser: ['Starting headless Chromium', 'Browser ready'],
  repo: [
    'Reading the GitHub repository',
    raw => {
      const d = raw as RepoStepDetail;
      const rateStr = d.rate
        ? dim(
            d.rate.authed
              ? ` · signed in, ${d.rate.remaining.toLocaleString('en-US')} of ${d.rate.limit.toLocaleString('en-US')} GitHub requests left this hour`
              : ` · not signed in, ${d.rate.remaining} of ${d.rate.limit} requests left (run gh auth login for more)`,
          )
        : '';
      return `Read ${pc.bold(d.name ?? '')}${d.stars != null ? dim(` · ★ ${d.stars}`) : ''}${d.language ? dim(` · ${d.language}`) : ''}${rateStr}`;
    },
  ],
  site: ['Reading the live site', d => `Read ${pc.bold(hostOf(String(d.url ?? '')))}`],
  brand: [
    'Matching the brand',
    d =>
      `Brand matched ${swatch(String(d.accent ?? ''))} ${pc.bold(String(d.accent ?? ''))}${dim(` · ${String(d.mode ?? '')} · ${String(d.font ?? '')}`)}`,
  ],
  render: ['Rendering images', d => `Rendered ${pc.bold(String(d.count ?? 0))} images`],
  reel: [
    'Cutting the reel',
    d => `Reel cut${dim(` · ${Array.isArray(d.transitions) ? d.transitions.length : 0} seeded transitions`)}`,
  ],
  carousel: [
    'Filming the carousel, one full turn',
    d => `Carousel filmed${dim(` · ${String(d.cards ?? 0)} cards, ${String(d.seconds ?? 0)}s`)}`,
  ],
  cloud: ['Uploading to Cardset Cloud', () => 'Uploaded to Cardset Cloud'],
};

function swatch(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m || !m[1] || !pc.isColorSupported) return '■';
  const n = parseInt(m[1], 16);
  return `\x1b[38;2;${n >> 16};${(n >> 8) & 255};${n & 255}m■\x1b[39m`;
}

async function runPretty(input: string, opts: GenerateOptions): Promise<GenerateResult> {
  let s: ReturnType<typeof p.spinner> | null = null;
  let t0 = 0;
  const onStep: StepCallback = (id, phase, detail) => {
    const [busy, done] = LABELS[id] ?? [id, id];
    const obj = (detail && typeof detail === 'object' ? detail : {}) as Record<string, unknown>;
    if (phase === 'start') {
      s = p.spinner();
      t0 = Date.now();
      s.start(busy);
    } else if (phase === 'done') {
      s?.stop(`${typeof done === 'function' ? done(obj) : done} ${dim(secs(Date.now() - t0))}`);
      s = null;
    } else if (phase === 'progress') {
      if (id === 'carousel') s?.message(`${busy} ${dim(`${String(obj.pct ?? 0)}%`)}`);
    } else if (phase === 'fail') {
      s?.error(
        `${busy} failed${id === 'carousel' || id === 'cloud' || id === 'reel' ? dim(' (continuing without it)') : ''}`,
      );
      s = null;
    }
  };
  return generate(input, { ...opts, onStep });
}

// ---------------------------------------------------------------- the interactive thread
interface CliEnv {
  readonly ffmpeg: boolean;
  privateRepos?: Set<string>;
}

interface ResolvedAnswers {
  input: string;
  mode: GenerateMode;
  out: string;
  note: string | undefined;
  baseUrl: string | undefined;
  reel: boolean;
  carousel: boolean;
  share: boolean;
  cloud: CloudOption;
}

async function ask(cli: ParsedCli, env: CliEnv): Promise<ResolvedAnswers> {
  const g = cli.given;
  let input = cli.input ?? '';
  let mode: GenerateMode = g.mode || 'pack';
  let out = g.out ?? '';
  let note = g.note;
  let baseUrl = g.baseUrl;
  let reel = Boolean(g.reel);
  let carousel = Boolean(g.carousel);
  let share = g.share !== false;
  let cloud: CloudOption | undefined = g.cloud;

  if (!input) {
    const here = localRepo();
    const signedIn = Boolean(githubToken());
    // First choose WHERE the source comes from; being signed in to GitHub must not silently decide it.
    const from = bail(
      await p.select<'here' | 'mine' | 'public' | 'site'>({
        message: 'What are you making cards for?',
        options: [
          ...(here ? [{ value: 'here' as const, label: 'This folder', hint: here }] : []),
          ...(signedIn
            ? [{ value: 'mine' as const, label: 'One of my GitHub repositories', hint: 'pick from your list, private ones included' }]
            : []),
          { value: 'public' as const, label: 'Any public GitHub repository', hint: 'owner/repo or a github.com link' },
          { value: 'site' as const, label: 'A website', hint: 'any live URL, no repository needed' },
        ],
      }),
    );
    if (from === 'here' && here) {
      input = here;
    } else if (from === 'mine') {
      const sp = p.spinner();
      let mine: ListedRepo[] = [];
      let who = null;
      sp.start('Loading your GitHub repositories');
      try {
        who = await viewer();
        mine = who ? await listMyRepos() : [];
        sp.stop(
          who
            ? `Signed in as ${pc.bold(who.login)} ${dim(`· ${mine.length} repositories`)}`
            : 'GitHub token found but not usable',
        );
      } catch (e) {
        sp.stop(dim(`Could not load your repositories (${getErrorMessage(e).split('.')[0]})`));
      }
      if (mine.length > 0) {
        env.privateRepos = new Set(mine.filter(r => r.private).map(r => r.fullName));
        input = bail(
          await p.autocomplete<string>({
            message: 'Which repository? (type to search)',
            maxItems: 8,
            placeholder: 'start typing a name',
            options: mine.map(r => ({
              value: r.fullName,
              label: r.fullName,
              hint:
                [r.private ? 'private' : null, r.archived ? 'archived' : null, r.description]
                  .filter(Boolean)
                  .join(' · ')
                  .slice(0, 46) || undefined,
            })),
            filter: (search, o) => `${o.label ?? ''} ${o.hint ?? ''}`.toLowerCase().includes(search.toLowerCase()),
          }),
        );
      } else {
        p.log.warn('No repositories to list, type one instead.');
      }
    }
    if (!input) {
      input = bail(
        await p.text(
          from === 'site'
            ? {
                message: 'Website URL',
                placeholder: 'https://your-site.com',
                validate: v =>
                  /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/.*)?$/.test((v || '').trim())
                    ? undefined
                    : 'Enter a website address, e.g. https://your-site.com',
              }
            : {
                message: 'GitHub repo, website, or . for this folder',
                placeholder: 'owner/repo, https://your-site.com, or .',
                validate: validateSource,
              },
        ),
      ).trim();
    }
  }

  const repoLike = isRepoInput(input);
  let everything = g.mode === 'all';
  if (!g.mode) {
    const choice = bail(
      await p.select<'everything' | 'pack' | 'wrapped'>({
        message: 'What should it make?',
        options: [
          {
            value: 'everything',
            label: 'Everything',
            hint: repoLike ? 'launch cards, year in review, reel, carousel video, one page' : 'cards, reel, carousel video, one page',
          },
          { value: 'pack', label: 'Card pack', hint: 'swipeable cards for a launch or release' },
          ...(repoLike ? [{ value: 'wrapped' as const, label: 'Year in review', hint: 'a "wrapped" pack from real commit data' }] : []),
        ],
      }),
    );
    if (choice === 'everything') {
      everything = true;
      mode = repoLike ? 'all' : 'pack';
    } else {
      mode = choice;
    }
  }
  if (everything) {
    share = g.share !== false;
    reel = g.reel ?? true;
    carousel = g.carousel ?? true;
    if (!env.ffmpeg) {
      reel = false;
      carousel = false;
      p.log.warn('ffmpeg not found: skipping the reel and carousel video. Install ffmpeg to get them.');
    }
  } else if (g.reel === undefined && g.carousel === undefined && g.share === undefined) {
    const need = (hint: string): string => (env.ffmpeg ? hint : 'ffmpeg not found, install it to enable');
    const picked = bail(
      await p.multiselect<'share' | 'reel' | 'carousel'>({
        message: 'Also create',
        required: false,
        initialValues: ['share'],
        options: [
          { value: 'share', label: 'Link preview image', hint: 'og.png + snippet, shown on the page' },
          { value: 'reel', label: 'Reel (9:16 video)', hint: need('silent, seeded-random transitions'), disabled: !env.ffmpeg },
          { value: 'carousel', label: 'Carousel video (16:9)', hint: need('one full turn of the coverflow'), disabled: !env.ffmpeg },
        ],
      }),
    );
    share = picked.includes('share');
    reel = picked.includes('reel');
    carousel = picked.includes('carousel');
  }

  if (cloud === undefined) {
    const priv = Boolean(env.privateRepos?.has(input));
    const wantsCloud = bail(
      await p.confirm({
        message: `Get a shareable link? ${dim(priv ? '(private repo: off by default)' : '(hosted on Cardset Cloud, public to anyone with the link, delete any time)')}`,
        initialValue: !priv,
      }),
    );
    cloud = wantsCloud && priv ? 'force' : wantsCloud;
  }
  if (note === undefined && mode === 'pack') {
    const n = bail(
      await p.text({
        message: `What's new? ${dim('(optional, becomes its own card)')}`,
        placeholder: 'v1.2 adds dark mode, press enter to skip',
      }),
    );
    note = n?.trim() || undefined;
  }
  if (baseUrl === undefined && share && !cloud) {
    const b = bail(
      await p.text({
        message: `Where will you host the output? ${dim('(optional, makes link previews work)')}`,
        placeholder: 'https://your-site.com/cards/, press enter to skip',
        validate: v => (!v || /^https?:\/\//i.test(v) ? undefined : 'Must start with http:// or https://'),
      }),
    );
    baseUrl = b?.trim() || undefined;
  }
  if (!out) {
    const def = await defaultOutFor(input);
    out =
      bail(await p.text({ message: 'Output folder', placeholder: def, defaultValue: def })).trim() || def;
  }
  return { input, mode, out, note, baseUrl, reel, carousel, share, cloud };
}

function summary(a: ResolvedAnswers, cli: ParsedCli, env: CliEnv): void {
  const exists = fs.existsSync(a.out) && fs.readdirSync(a.out).length > 0;
  const rows: Array<[string, string]> = [
    ['Source', a.input + (env.privateRepos?.has(a.input) ? pc.yellow('  private repo') : '')],
    [
      'Makes',
      a.mode === 'wrapped'
        ? `Year in review ${cli.year || defaultWrappedYear()}`
        : a.mode === 'all'
          ? `Launch cards + ${cli.year || defaultWrappedYear()} in review`
          : 'Card pack (PNG)',
    ],
    ['Extras', ['one page', a.share && 'link preview', a.reel && 'reel', a.carousel && 'carousel video'].filter(Boolean).join(', ')],
    ['Online', a.cloud ? 'upload for a shareable link' : 'local only'],
    ...(a.note ? [['Note card', `"${a.note}"`] as [string, string]] : []),
    ...(a.baseUrl ? [['Hosted at', a.baseUrl] as [string, string]] : []),
    ['Folder', pc.cyan(tidy(path.resolve(a.out)))],
  ];
  const w = Math.max(...rows.map(r => r[0].length));
  let body = rows.map(([k, v]) => `${dim(k.padEnd(w))}  ${v}`).join('\n');
  if (env.privateRepos?.has(a.input)) {
    body += `\n\n${pc.yellow('!')} ${dim('Private repo: the cards show its name and numbers. Share them only where you mean to.')}`;
  }
  if (exists) {
    body += `\n\n${pc.yellow('!')} ${dim('Folder is not empty. Files with the same names will be overwritten.')}`;
  }
  p.note(body, 'Summary');
}

// ---------------------------------------------------------------- results
function result(r: GenerateResult): void {
  const lines = r.outputs.map(o => `${pc.green('+')} ${o.name.padEnd(28)} ${dim(formatBytes(o.bytes))}`);
  p.note(lines.join('\n'), `${r.outputs.length} files in ${tidy(path.resolve(r.outDir))}`);
  for (const w of [...r.issues.map(i => `Layout: ${i}`), ...r.notes]) {
    p.log.warn(
      w.startsWith('No --base-url')
        ? 'No base URL: link previews need an absolute og:image. Turn on cloud sharing, or re-run with --base-url.'
        : w,
    );
  }
}

function links(r: GenerateResult): string {
  const rows: Array<[string, string]> = [['Page', pathToFileURL(path.resolve(r.page)).href]];
  if (r.cloud) rows.push(['Share', r.cloud.url], ['Image', r.cloud.ogImage]);
  const w = Math.max(...rows.map(x => x[0].length));
  return rows.map(([k, v]) => `${pc.bold(k.padEnd(w))}  ${pc.cyan(v)}`).join('\n');
}

// ---------------------------------------------------------------- plain / json output (no TTY, agents, CI)
function printJson(r: GenerateResult, showToken = false): void {
  console.log(
    JSON.stringify(
      {
        ok: true,
        outDir: path.resolve(r.outDir),
        files: r.files.map(f => path.resolve(f)),
        og: r.files.some(f => f.endsWith('og.png')) ? path.resolve(r.outDir, 'og.png') : null,
        link: r.link,
        brand: { accent: r.brand.accent, bg: r.brand.bg, mode: r.brand.mode, font: r.font.family },
        issues: r.issues,
        notes: r.notes,
        page: path.resolve(r.page),
        videos: r.videos.map(v => path.resolve(v)),
        cloud: r.cloud
          ? {
              id: r.cloud.id,
              url: r.cloud.url,
              ogImage: r.cloud.ogImage,
              deleteCommand: `cardset delete ${r.cloud.id}`,
              ...(showToken ? { deleteToken: r.cloud.deleteToken } : {}),
            }
          : null,
      },
      null,
      2,
    ),
  );
}

function printPlain(r: GenerateResult): void {
  console.log(`✔ ${r.cards.length} images → ${path.resolve(r.outDir)}`);
  console.log(
    `  brand: accent ${r.brand.accent} (${r.brand.provenance.accent}), ${r.brand.mode}, font ${r.font.family} [${r.font.source}]`,
  );
  if (r.issues.length) console.log(`  ⚠ layout issues: ${r.issues.join('; ')}`);
  for (const n of r.notes) console.log(`  note: ${n}`);
  console.log(`  page: ${pathToFileURL(path.resolve(r.page)).href}`);
  if (r.cloud) {
    console.log(
      `  share: ${r.cloud.url}\n  image: ${r.cloud.ogImage}\n  delete: cardset delete ${r.cloud.id}   (token saved in cardset.json, keep it private)`,
    );
  }
}

async function installChromium(pretty: boolean): Promise<void> {
  const cliPath = resolvePlaywrightCli();
  const s = pretty ? p.spinner() : null;
  s?.start('Downloading Chromium, one time only (~150 MB)');
  const { code, output } = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, 'install', 'chromium'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let stdout = '';
    const appendCapped = (cur: string, chunk: Buffer): string => {
      const next = cur + chunk.toString('utf8');
      return next.length > 8192 ? next.slice(-8192) : next;
    };
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = appendCapped(stderr, chunk);
    });
    child.stdout.on('data', (chunk: Buffer) => {
      stdout = appendCapped(stdout, chunk);
    });
    child.on('error', reject);
    child.on('close', exitCode => resolve({ code: exitCode, output: stderr || stdout }));
  }).catch((err: unknown) => {
    s?.error('Chromium download failed');
    throw err;
  });
  if (code !== 0) {
    s?.error('Chromium download failed');
    throw new Error((output || 'install failed').trim().split('\n').slice(-3).join(' '));
  }
  s?.stop('Chromium installed');
}

// ---------------------------------------------------------------- entry
export async function main(argv: readonly string[]): Promise<number> {
  // `cardset mcp` runs the MCP server on stdio; nothing else may write to stdout in that mode.
  if (argv[0] === 'mcp') {
    if (argv.includes('--help') || argv.includes('-h')) {
      console.log(MCP_HELP);
      return 0;
    }
    const { startMcpServer } = await import('../mcp/server.js');
    await startMcpServer(); // resolves when the host closes stdin
    return 0;
  }
  if (argv[0] === 'delete') return runDelete(argv.slice(1));

  let cli: ParsedCli;
  try {
    cli = parseCli(argv);
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`${pc.red('✖')} ${e.message}\n  Run ${pc.cyan('cardset --help')} for usage.`);
      return 2;
    }
    throw e;
  }
  if (cli.version) {
    console.log(VERSION);
    return 0;
  }
  const tty = Boolean(process.stdout.isTTY && process.stdin.isTTY);
  if (cli.help) {
    console.log(HELP(tty));
    return 0;
  }

  const pretty = tty && !cli.json;
  const interactive = pretty && !cli.yes;
  if (!cli.input && !interactive) {
    console.error(
      `${pc.red('✖')} Missing source: give a GitHub repo, a URL, or . for this folder.\n  Run ${pc.cyan('cardset')} in a terminal for the guided flow, or ${pc.cyan('cardset --help')}.`,
    );
    return 2;
  }

  const env: CliEnv = { ffmpeg: ffmpegAvailable() };
  if (pretty) {
    console.log(`\n${logo()}\n`);
    p.intro(tag + dim('  turn a repo or site into launch cards'));
  }

  try {
    const a: ResolvedAnswers = interactive
      ? await ask(cli, env)
      : {
          input: cli.input!,
          mode: cli.given.mode || 'pack',
          out: cli.given.out || (await defaultOutFor(cli.input!)),
          note: cli.given.note,
          baseUrl: cli.given.baseUrl,
          reel: Boolean(cli.given.reel),
          carousel: Boolean(cli.given.carousel),
          share: cli.given.share !== false,
          // A human at a terminal (--yes) gets the shareable link by default; scripts, agents and --json must opt in with --cloud.
          cloud: cli.given.cloud === undefined ? pretty : cli.given.cloud,
        };
    if ((a.reel || a.carousel) && !env.ffmpeg) {
      if (pretty) p.log.warn('ffmpeg not found, skipping the video outputs.');
      a.reel = false;
      a.carousel = false;
    }
    if (cli.given.cloud === true) a.cloud = 'force'; // said explicitly: also for private repos
    if (process.env.CARDSET_NO_CLOUD) a.cloud = false;
    const brandOverride: BrandOverride = cli.brandFile
      ? (JSON.parse(await fs.promises.readFile(cli.brandFile, 'utf8')) as BrandOverride)
      : {};

    if (interactive) {
      summary(a, cli, env);
      if (!bail(await p.confirm({ message: 'Proceed?', initialValue: true }))) {
        p.cancel('Nothing was written.');
        return 0;
      }
    }

    const opts: GenerateOptions = {
      out: a.out,
      note: a.note,
      brandOverride,
      allowLocal: cli.allowLocal,
      attribution: cli.attribution,
      baseUrl: a.baseUrl,
      mode: a.mode,
      reel: a.reel,
      carousel: a.carousel,
      cloud: a.cloud,
      seed: cli.seed,
      share: a.share,
      ...(cli.year ? { year: cli.year } : {}),
    };
    const t0 = Date.now();
    let r: GenerateResult;
    try {
      r = pretty ? await runPretty(a.input, opts) : await generate(a.input, opts);
    } catch (e) {
      if (!(e instanceof NoBrowserError)) throw e;
      if (
        pretty &&
        interactive &&
        bail(await p.confirm({ message: 'cardset needs Chromium to render images and none was found. Download it now?', initialValue: true }))
      ) {
        await installChromium(true);
        r = await runPretty(a.input, opts);
      } else if (!interactive) {
        await installChromium(pretty);
        r = pretty ? await runPretty(a.input, opts) : await generate(a.input, opts);
      } else {
        throw new Error(
          'Chromium is required. Run `npx playwright-core install chromium`, or set CARDSET_CHROME to an existing Chrome/Chromium binary.',
        );
      }
    }

    if (cli.json) printJson(r, cli.showToken);
    else if (pretty) {
      result(r);
      const opened = !cli.noOpen && openInBrowser(pathToFileURL(path.resolve(r.page)).href);
      p.log.success(`${opened ? 'Opened in your browser.' : 'Your page is ready.'}\n${links(r)}`);
      if (r.cloud) {
        p.log.info(
          dim(
            `Delete the online copy any time: cardset delete ${r.cloud.id}   (token saved in ${tidy(path.resolve(r.outDir, 'cardset.json'))}, keep that file private)`,
          ),
        );
      }
      p.outro(`${pc.green('Done')} in ${secs(Date.now() - t0)}  ${dim('·')}  ${dim('star it? github.com/thekusaldarshana/cardset')}`);
    } else {
      printPlain(r);
    }
    return 0;
  } catch (e) {
    const { msg, hint } = explain(e);
    if (cli.json) console.log(JSON.stringify({ ok: false, error: getErrorMessage(e), kind: getErrorName(e) }));
    else if (pretty) {
      p.log.error(msg);
      if (hint) p.log.info(hint);
      p.outro(pc.red('Failed. Nothing was published anywhere.'));
    } else {
      console.error(`✖ ${msg}`);
      if (hint) console.error(`  ${hint}`);
    }
    return 1;
  }
}
