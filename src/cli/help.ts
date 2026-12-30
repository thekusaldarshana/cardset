import pc from 'picocolors';
import { VERSION } from '../version.js';
import { logo } from './logo.js';

export { VERSION };

export function HELP(tty: boolean): string {
  const h = (s: string): string => pc.bold(s);
  const c = (s: string): string => pc.cyan(s);
  const d = (s: string): string => pc.dim(s);
  const row = (l: string, r: string): string => `  ${c(l.padEnd(24))}${r}`;
  return [
    tty ? `\n${logo()}\n` : '',
    `${h('cardset')} ${d(`v${VERSION}`)}  turn a GitHub repo or live site into brand-matched launch cards`,
    '',
    h('Usage'),
    `  cardset                         ${d('interactive: it asks, you pick')}`,
    `  cardset ${c('<repo | url | .>')} [options]`,
    `  cardset wrapped ${c('<owner/repo>')} [options]   ${d('year in review')}`,
    `  cardset delete ${c('<link-or-id>')}      ${d('remove the online copy (see: cardset delete --help)')}`,
    `  cardset mcp                     ${d('MCP server for AI agents (stdio)')}`,
    '',
    h('Source'),
    row('owner/repo', 'a GitHub repository'),
    row('https://…', 'a live website'),
    row('.', "this folder's git origin (must be on GitHub)"),
    '',
    h('Options'),
    row('-o, --out <dir>', 'output folder (default: ./cardset/out/<owner>/<repo>)'),
    row('-n, --note "<text>"', 'a "what\'s new" message, shown on its own card'),
    row('    --base-url <url>', 'where you will host the folder; makes link previews work'),
    row('    --brand <file>', 'brand.json override: accent, bg, fg, font, mode'),
    row('    --all', 'everything: launch cards, year in review, reel, carousel video'),
    row('    --reel', 'also write reel.mp4 (9:16, silent; needs ffmpeg)'),
    row('    --carousel', 'also write carousel.mp4: one full turn of the coverflow (needs ffmpeg)'),
    row('    --no-cloud', 'do not upload; keep everything local (default: upload when you are at a terminal)'),
    row('    --cloud', 'upload even without a terminal, or for a private repo'),
    row('    --no-open', 'do not open the page in your browser when done'),
    row('    --seed <text>', 'reel transition seed (default: from the name)'),
    row('    --year <YYYY>', 'wrapped: year to review (default: previous year in January, otherwise this year)'),
    row('    --no-share', 'skip og.png and snippet.html'),
    row('    --no-attribution', 'hide the "made with cardset" footer'),
    row('    --allow-local', 'allow localhost / private URLs (your own dev server)'),
    row('-y, --yes', 'no questions: use flags and defaults'),
    row('    --json', 'machine-readable result on stdout (for agents)'),
    row('    --show-token', 'with --json: also print the online delete token (secret; default: never)'),
    row('-v, --version', 'print the version'),
    '',
    h('Examples'),
    `  ${d('$')} cardset                                  ${d('guided')}`,
    `  ${d('$')} cardset vercel/next.js --note "v16 is out"`,
    `  ${d('$')} cardset you/your-repo --all --yes             ${d('everything, no questions')}`,
    `  ${d('$')} cardset wrapped you/your-repo --reel --no-cloud`,
    '',
    h('Environment'),
    row('GITHUB_TOKEN / GH_TOKEN', 'raises GitHub rate limits (60 → 5,000/h); `gh auth` is used if found'),
    row('CARDSET_CHROME', 'path to an existing Chrome/Chromium'),
    row('NO_COLOR', 'disable colours'),
    '',
    d('Docs: https://github.com/thekusaldarshana/cardset'),
  ].join('\n');
}

export const MCP_HELP = `cardset mcp: run cardset as an MCP server on stdio, for AI coding agents.

Add it to your agent's MCP config:

  {
    "mcpServers": {
      "cardset": { "command": "npx", "args": ["-y", "@opendx/cardset", "mcp"] }
    }
  }

Claude Code: claude mcp add cardset -- npx -y @opendx/cardset mcp

Tools
  cardset_generate     make a card pack, link preview, share page or reel
  cardset_list_repos   list the signed-in user's GitHub repositories
  cardset_doctor       check Chromium, ffmpeg and GitHub sign-in

Sign in once with \`gh auth login\` (or set GITHUB_TOKEN) to unlock private repos and higher rate limits.`;
