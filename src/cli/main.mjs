import path from 'node:path';
import fs from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import pc from 'picocolors';
import * as p from '@clack/prompts';
import { generate } from '../index.mjs';
import { parseRepoRef, viewer, listMyRepos, githubToken } from '../extract-repo.mjs';
import { NoBrowserError } from '../browser.mjs';
import { parseCli, UsageError } from './args.mjs';
import { logo } from './logo.mjs';
import { HELP, VERSION, MCP_HELP } from './help.mjs';
import { explain } from './errors.mjs';
import { openInBrowser } from './open.mjs';
import { runDelete } from './delete.mjs';
import { classify } from '../index.mjs';
import { pathToFileURL } from 'node:url';

const tag = pc.bgCyan(pc.black(' cardset '));
const dim = pc.dim;
const secs = ms => (ms / 1000).toFixed(1) + 's';
const kb = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const tidy = f => { const r = path.relative(process.cwd(), f); return r && !r.startsWith('..') ? r : f; };
const hostOf = u => { try { return new URL(u).host; } catch { return u; } };

function ffmpegAvailable() { try { return spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0; } catch { return false; } }

// "owner/name" of the git repo in the current directory, if its origin is on GitHub.
function localRepo() {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().replace(/^git@github\.com:/, 'https://github.com/');
    const ref = /github\.com\//i.test(url) ? parseRepoRef(url) : null;
    return ref ? `${ref.owner}/${ref.name}` : null;
  } catch { return null; }
}

function validateSource(v) {
  v = (v || '').trim();
  if (!v) return 'Enter a GitHub repo, a URL, or . for this repo';
  if (v === '.' || /^https?:\/\//i.test(v) || parseRepoRef(v) || /^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(v)) return undefined;
  try { if (fs.statSync(v).isDirectory()) return undefined; } catch { /* not a path */ }
  return 'That does not look like owner/repo, a URL, or a folder';
}
const isRepoInput = v => v === '.' || (!!parseRepoRef(v) && (!/^https?:\/\//i.test(v) || /^https?:\/\/(www\.)?github\.com\//i.test(v)));

// ./cardset/out/<owner>/<repo>/ for repos, ./cardset/out/sites/<host>/ for websites.
async function defaultOutFor(input) {
  const k = await classify(input).catch(() => null);
  const safe = x => String(x).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'out';
  if (k?.type === 'repo') { const [o, n] = k.value.split('/'); return path.join('cardset', 'out', safe(o), safe(n)); }
  if (k?.type === 'site') { let h = k.value; try { h = new URL(k.value).host; } catch { /* keep */ } return path.join('cardset', 'out', 'sites', safe(h)); }
  return path.join('cardset', 'out', safe(input));
}

function bail(v) { if (p.isCancel(v)) { p.cancel('Cancelled. Nothing was written.'); process.exit(0); } return v; }

// ---------------------------------------------------------------- generation with a progress thread
const LABELS = {
  browser: ['Starting headless Chromium', 'Browser ready'],
  repo: ['Reading the GitHub repository', d => `Read ${pc.bold(d.name)}${d.stars != null ? dim(` · ★ ${d.stars}`) : ''}${d.language ? dim(` · ${d.language}`) : ''}${d.rate ? dim(d.rate.authed ? ` · signed in, ${d.rate.remaining.toLocaleString('en-US')} of ${d.rate.limit.toLocaleString('en-US')} GitHub requests left this hour` : ` · not signed in, ${d.rate.remaining} of ${d.rate.limit} requests left (run gh auth login for more)`) : ''}`],
  site: ['Reading the live site', d => `Read ${pc.bold(hostOf(d.url))}`],
  brand: ['Matching the brand', d => `Brand matched ${swatch(d.accent)} ${pc.bold(d.accent)}${dim(` · ${d.mode} · ${d.font}`)}`],
  render: ['Rendering images', d => `Rendered ${pc.bold(d.count)} images`],
  reel: ['Cutting the reel', d => `Reel cut${dim(` · ${d.transitions.length} seeded transitions`)}`],
  carousel: ['Filming the carousel, one full turn', d => `Carousel filmed${dim(` · ${d.cards} cards, ${d.seconds}s`)}`],
  cloud: ['Uploading to OpenDX', d => `Uploaded ${dim('· ' + hostOf(d.url))}`],
};
function swatch(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m || !pc.isColorSupported) return '■';
  const n = parseInt(m[1], 16); return `\x1b[38;2;${n >> 16};${(n >> 8) & 255};${n & 255}m■\x1b[39m`;
}

async function runPretty(input, opts) {
  let s = null, t0 = 0;
  const onStep = (id, phase, detail) => {
    const [busy, done] = LABELS[id] || [id, id];
    if (phase === 'start') { s = p.spinner(); t0 = Date.now(); s.start(busy); }
    else if (phase === 'done') { s?.stop(`${typeof done === 'function' ? done(detail || {}) : done} ${dim(secs(Date.now() - t0))}`); s = null; }
    else if (phase === 'progress') { if (id === 'carousel') s?.message(`${busy} ${dim(detail.pct + '%')}`); }
    else if (phase === 'fail') { s?.error(`${busy} failed${id === 'carousel' || id === 'cloud' || id === 'reel' ? dim(' (continuing without it)') : ''}`); s = null; }
  };
  return generate(input, { ...opts, onStep });
}

// ---------------------------------------------------------------- the interactive thread
async function ask(cli, env) {
  const g = cli.given;
  const a = { input: cli.input, mode: g.mode || 'pack', out: g.out, note: g.note, baseUrl: g.baseUrl, reel: !!g.reel, carousel: !!g.carousel, share: g.share !== false, cloud: g.cloud };

  if (!a.input) {
    const here = localRepo();
    const signedIn = !!githubToken();
    // First choose WHERE the source comes from; being signed in to GitHub must not silently decide it.
    const from = bail(await p.select({
      message: 'What are you making cards for?',
      options: [
        ...(here ? [{ value: 'here', label: 'This folder', hint: here }] : []),
        ...(signedIn ? [{ value: 'mine', label: 'One of my GitHub repositories', hint: 'pick from your list, private ones included' }] : []),
        { value: 'public', label: 'Any public GitHub repository', hint: 'owner/repo or a github.com link' },
        { value: 'site', label: 'A website', hint: 'any live URL, no repository needed' },
      ],
    }));
    if (from === 'here') a.input = here;
    else if (from === 'mine') {
      const sp = p.spinner();
      let mine = [], who = null;
      sp.start('Loading your GitHub repositories');
      try { who = await viewer(); mine = who ? await listMyRepos() : []; sp.stop(who ? `Signed in as ${pc.bold(who.login)} ${dim('· ' + mine.length + ' repositories')}` : 'GitHub token found but not usable'); }
      catch (e) { sp.stop(dim(`Could not load your repositories (${e.message.split('.')[0]})`)); }
      if (mine.length) {
        env.privateRepos = new Set(mine.filter(r => r.private).map(r => r.fullName));
        a.input = bail(await p.autocomplete({
          message: 'Which repository? (type to search)', maxItems: 8, placeholder: 'start typing a name',
          options: mine.map(r => ({ value: r.fullName, label: r.fullName, hint: [r.private ? 'private' : null, r.archived ? 'archived' : null, r.description].filter(Boolean).join(' · ').slice(0, 46) || undefined })),
          filter: (search, o) => `${o.label} ${o.hint || ''}`.toLowerCase().includes(search.toLowerCase()),
        }));
      } else p.log.warn('No repositories to list, type one instead.');
    }
    if (!a.input) a.input = bail(await p.text(from === 'site'
      ? { message: 'Website URL', placeholder: 'https://your-site.com', validate: v => (/^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/.*)?$/.test((v || '').trim()) ? undefined : 'Enter a website address, e.g. https://your-site.com') }
      : { message: 'GitHub repo, website, or . for this folder', placeholder: 'owner/repo, https://your-site.com, or .', validate: validateSource })).trim();
  }

  const repoLike = isRepoInput(a.input);
  let everything = g.mode === 'all';
  if (!g.mode) {
    const choice = bail(await p.select({
      message: 'What should it make?',
      options: [
        { value: 'everything', label: 'Everything', hint: repoLike ? 'launch cards, year in review, reel, carousel video, one page' : 'cards, reel, carousel video, one page' },
        { value: 'pack', label: 'Card pack', hint: 'swipeable cards for a launch or release' },
        ...(repoLike ? [{ value: 'wrapped', label: 'Year in review', hint: 'a "wrapped" pack from real commit data' }] : []),
      ],
    }));
    if (choice === 'everything') { everything = true; a.mode = repoLike ? 'all' : 'pack'; } else a.mode = choice;
  }
  if (everything) {
    a.share = g.share !== false; a.reel = g.reel ?? true; a.carousel = g.carousel ?? true;
    if (!env.ffmpeg) { a.reel = false; a.carousel = false; p.log.warn('ffmpeg not found: skipping the reel and carousel video. Install ffmpeg to get them.'); }
  } else if (g.reel === undefined && g.carousel === undefined && g.share === undefined) {
    const need = hint => (env.ffmpeg ? hint : 'ffmpeg not found, install it to enable');
    const picked = bail(await p.multiselect({
      message: 'Also create', required: false, initialValues: ['share'],
      options: [
        { value: 'share', label: 'Link preview image', hint: 'og.png + snippet, shown on the page' },
        { value: 'reel', label: 'Reel (9:16 video)', hint: need('silent, seeded-random transitions'), disabled: !env.ffmpeg },
        { value: 'carousel', label: 'Carousel video (16:9)', hint: need('one full turn of the coverflow'), disabled: !env.ffmpeg },
      ],
    }));
    a.share = picked.includes('share'); a.reel = picked.includes('reel'); a.carousel = picked.includes('carousel');
  }

  if (a.cloud === undefined) {
    const priv = env.privateRepos?.has(a.input);
    a.cloud = bail(await p.confirm({ message: `Get a shareable link? ${dim(priv ? '(private repo: off by default)' : '(hosted on opendx.kusaldarshana.com, public to anyone with the link, delete any time)')}`, initialValue: !priv }));
    if (a.cloud && priv) a.cloud = 'force';
  }
  if (a.note === undefined && a.mode === 'pack') {
    const n = bail(await p.text({ message: `What's new? ${dim('(optional, becomes its own card)')}`, placeholder: 'v1.2 adds dark mode, press enter to skip' }));
    a.note = n?.trim() || undefined;
  }
  if (a.baseUrl === undefined && a.share && !a.cloud) {
    const b = bail(await p.text({ message: `Where will you host the output? ${dim('(optional, makes link previews work)')}`, placeholder: 'https://your-site.com/cards/, press enter to skip', validate: v => (!v || /^https?:\/\//i.test(v) ? undefined : 'Must start with http:// or https://') }));
    a.baseUrl = b?.trim() || undefined;
  }
  if (!a.out) {
    const def = await defaultOutFor(a.input);
    a.out = bail(await p.text({ message: 'Output folder', placeholder: def, defaultValue: def })).trim() || def;
  }
  return a;
}

function summary(a, cli, env) {
  const exists = fs.existsSync(a.out) && fs.readdirSync(a.out).length > 0;
  const rows = [
    ['Source', a.input + (env.privateRepos?.has(a.input) ? pc.yellow('  private repo') : '')],
    ['Makes', a.mode === 'wrapped' ? `Year in review ${cli.year || new Date().getFullYear()}` : a.mode === 'all' ? `Launch cards + ${cli.year || new Date().getFullYear()} in review` : 'Card pack (PNG)'],
    ['Extras', ['one page', a.share && 'link preview', a.reel && 'reel', a.carousel && 'carousel video'].filter(Boolean).join(', ')],
    ['Online', a.cloud ? 'upload for a shareable link' : 'local only'],
    ...(a.note ? [['Note card', `"${a.note}"`]] : []),
    ...(a.baseUrl ? [['Hosted at', a.baseUrl]] : []),
    ['Folder', pc.cyan(tidy(path.resolve(a.out)))],
  ];
  const w = Math.max(...rows.map(r => r[0].length));
  let body = rows.map(([k, v]) => `${dim(k.padEnd(w))}  ${v}`).join('\n');
  if (env.privateRepos?.has(a.input)) body += `\n\n${pc.yellow('!')} ${dim('Private repo: the cards show its name and numbers. Share them only where you mean to.')}`;
  if (exists) body += `\n\n${pc.yellow('!')} ${dim('Folder is not empty. Files with the same names will be overwritten.')}`;
  p.note(body, 'Summary');
}

// ---------------------------------------------------------------- results
function result(r, a) {
  const lines = r.outputs.map(o => `${pc.green('+')} ${o.name.padEnd(28)} ${dim(kb(o.bytes))}`);
  p.note(lines.join('\n'), `${r.outputs.length} files in ${tidy(path.resolve(r.outDir))}`);
  for (const w of [...r.issues.map(i => `Layout: ${i}`), ...r.notes]) p.log.warn(w.startsWith('No --base-url') ? 'No base URL: link previews need an absolute og:image. Turn on cloud sharing, or re-run with --base-url.' : w);
}
function links(r) {
  const rows = [['Page', pathToFileURL(path.resolve(r.page)).href]];
  if (r.cloud) rows.push(['Share', r.cloud.url], ['Image', r.cloud.ogImage]);
  const w = Math.max(...rows.map(x => x[0].length));
  return rows.map(([k, v]) => `${pc.bold(k.padEnd(w))}  ${pc.cyan(v)}`).join('\n');
}

// ---------------------------------------------------------------- plain / json output (no TTY, agents, CI)
function printJson(r, showToken = false) {
  console.log(JSON.stringify({ ok: true, outDir: path.resolve(r.outDir), files: r.files.map(f => path.resolve(f)), og: r.files.some(f => f.endsWith('og.png')) ? path.resolve(r.outDir, 'og.png') : null, link: r.link, brand: { accent: r.brand.accent, bg: r.brand.bg, mode: r.brand.mode, font: r.font.family }, issues: r.issues, notes: r.notes, page: path.resolve(r.page), videos: r.videos.map(v => path.resolve(v)), cloud: r.cloud ? { id: r.cloud.id, url: r.cloud.url, ogImage: r.cloud.ogImage, deleteCommand: `cardset delete ${r.cloud.id}`, ...(showToken ? { deleteToken: r.cloud.deleteToken } : {}) } : null }, null, 2));
}
function printPlain(r) {
  console.log(`✔ ${r.cards.length} images → ${path.resolve(r.outDir)}`);
  console.log(`  brand: accent ${r.brand.accent} (${r.brand.provenance.accent}), ${r.brand.mode}, font ${r.font.family} [${r.font.source}]`);
  if (r.issues.length) console.log(`  ⚠ layout issues: ${r.issues.join('; ')}`);
  for (const n of r.notes) console.log(`  note: ${n}`);
  console.log(`  page: ${pathToFileURL(path.resolve(r.page)).href}`);
  if (r.cloud) console.log(`  share: ${r.cloud.url}\n  image: ${r.cloud.ogImage}\n  delete: cardset delete ${r.cloud.id}   (token saved in cardset.json, keep it private)`);
}

async function installChromium(pretty) {
  const cli = createRequire(import.meta.url).resolve('playwright-core/cli.js');
  const s = pretty ? p.spinner() : null;
  s?.start('Downloading Chromium, one time only (~150 MB)');
  const r = spawnSync(process.execPath, [cli, 'install', 'chromium'], { encoding: 'utf8' });
  if (r.status !== 0) { s?.error('Chromium download failed'); throw new Error((r.stderr || r.stdout || 'install failed').trim().split('\n').slice(-3).join(' ')); }
  s?.stop('Chromium installed');
}

// ---------------------------------------------------------------- entry
export async function main(argv) {
  // `cardset mcp` runs the MCP server on stdio; nothing else may write to stdout in that mode.
  if (argv[0] === 'mcp') {
    if (argv.includes('--help') || argv.includes('-h')) { console.log(MCP_HELP); return 0; }
    const { startMcpServer } = await import('../mcp/server.mjs');
    await startMcpServer(); // resolves when the host closes stdin
    return 0;
  }
  if (argv[0] === 'delete') return runDelete(argv.slice(1));
  let cli;
  try { cli = parseCli(argv); }
  catch (e) {
    if (e instanceof UsageError) { console.error(`${pc.red('✖')} ${e.message}\n  Run ${pc.cyan('cardset --help')} for usage.`); return 2; }
    throw e;
  }
  if (cli.version) { console.log(VERSION); return 0; }
  const tty = !!(process.stdout.isTTY && process.stdin.isTTY);
  if (cli.help) { console.log(HELP(tty)); return 0; }

  const pretty = tty && !cli.json;
  const interactive = pretty && !cli.yes;
  if (!cli.input && !interactive) { console.error(`${pc.red('✖')} Missing source: give a GitHub repo, a URL, or . for this folder.\n  Run ${pc.cyan('cardset')} in a terminal for the guided flow, or ${pc.cyan('cardset --help')}.`); return 2; }

  const env = { ffmpeg: ffmpegAvailable() };
  if (pretty) { console.log('\n' + logo() + '\n'); p.intro(tag + dim('  turn a repo or site into launch cards')); }

  try {
    const a = interactive ? await ask(cli, env) : {
      input: cli.input, mode: cli.given.mode || 'pack', out: cli.given.out, note: cli.given.note, baseUrl: cli.given.baseUrl,
      reel: !!cli.given.reel, carousel: !!cli.given.carousel, share: cli.given.share !== false,
      // A human at a terminal (--yes) gets the shareable link by default; scripts, agents and --json must opt in with --cloud.
      cloud: cli.given.cloud === undefined ? pretty : cli.given.cloud,
    };
    a.out ||= await defaultOutFor(a.input);
    if ((a.reel || a.carousel) && !env.ffmpeg) { if (pretty) p.log.warn('ffmpeg not found, skipping the video outputs.'); a.reel = false; a.carousel = false; }
    if (cli.given.cloud === true) a.cloud = 'force'; // said explicitly: also for private repos
    if (process.env.CARDSET_NO_CLOUD) a.cloud = false;
    const brandOverride = cli.brandFile ? JSON.parse(await fs.promises.readFile(cli.brandFile, 'utf8')) : {};

    if (interactive) { summary(a, cli, env); if (!bail(await p.confirm({ message: 'Proceed?', initialValue: true }))) { p.cancel('Nothing was written.'); return 0; } }

    const opts = { out: a.out, note: a.note, brandOverride, allowLocal: cli.allowLocal, attribution: cli.attribution, baseUrl: a.baseUrl, mode: a.mode, reel: a.reel, carousel: a.carousel, cloud: a.cloud, seed: cli.seed, share: a.share, ...(cli.year ? { year: cli.year } : {}) };
    const t0 = Date.now();
    let r;
    try { r = pretty ? await runPretty(a.input, opts) : await generate(a.input, opts); }
    catch (e) {
      if (!(e instanceof NoBrowserError)) throw e;
      if (pretty && interactive && bail(await p.confirm({ message: 'cardset needs Chromium to render images and none was found. Download it now?', initialValue: true }))) {
        await installChromium(true); r = await runPretty(a.input, opts);
      } else if (!interactive) { await installChromium(pretty); r = pretty ? await runPretty(a.input, opts) : await generate(a.input, opts); }
      else throw new Error('Chromium is required. Run `npx playwright-core install chromium`, or set CARDSET_CHROME to an existing Chrome/Chromium binary.');
    }

    if (cli.json) printJson(r, cli.showToken);
    else if (pretty) {
      result(r, a);
      const opened = !cli.noOpen && openInBrowser(pathToFileURL(path.resolve(r.page)).href);
      p.log.success(`${opened ? 'Opened in your browser.' : 'Your page is ready.'}\n${links(r)}`);
      if (r.cloud) p.log.info(dim(`Delete the online copy any time: cardset delete ${r.cloud.id}   (token saved in ${tidy(path.resolve(r.outDir, 'cardset.json'))}, keep that file private)`));
      p.outro(`${pc.green('Done')} in ${secs(Date.now() - t0)}  ${dim('·')}  ${dim('star it? github.com/thekusaldarshana/cardset')}`);
    }
    else printPlain(r);
    return 0;
  } catch (e) {
    const { msg, hint } = explain(e);
    if (cli.json) console.log(JSON.stringify({ ok: false, error: e.message, kind: e.name }));
    else if (pretty) { p.log.error(msg); if (hint) p.log.info(hint); p.outro(pc.red('Failed. Nothing was published anywhere.')); }
    else { console.error(`✖ ${msg}`); if (hint) console.error(`  ${hint}`); }
    return 1;
  }
}
