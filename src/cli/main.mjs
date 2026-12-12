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

const defaultOut = input => path.join('cardset-out', String(input).replace(/^https?:\/\//, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60));

function bail(v) { if (p.isCancel(v)) { p.cancel('Cancelled. Nothing was written.'); process.exit(0); } return v; }

// ---------------------------------------------------------------- generation with a progress thread
const LABELS = {
  browser: ['Starting headless Chromium', 'Browser ready'],
  repo: ['Reading the GitHub repository', d => `Read ${pc.bold(d.name)}${d.stars != null ? dim(` · ★ ${d.stars}`) : ''}${d.language ? dim(` · ${d.language}`) : ''}`],
  site: ['Reading the live site', d => `Read ${pc.bold(hostOf(d.url))}`],
  brand: ['Matching the brand', d => `Brand matched ${swatch(d.accent)} ${pc.bold(d.accent)}${dim(` · ${d.mode} · ${d.font}`)}`],
  render: ['Rendering images', d => `Rendered ${pc.bold(d.count)} images`],
  reel: ['Cutting the reel', d => `Reel cut${dim(` · ${d.transitions.length} seeded transitions`)}`],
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
    else if (phase === 'fail') { s?.error(`${busy} failed`); s = null; }
  };
  return generate(input, { ...opts, onStep });
}

// ---------------------------------------------------------------- the interactive thread
async function ask(cli, env) {
  const g = cli.given;
  const a = { input: cli.input, mode: g.mode || 'pack', out: g.out, note: g.note, baseUrl: g.baseUrl, reel: !!g.reel, share: g.share !== false };

  if (!a.input) {
    const here = localRepo();
    // Signed in to GitHub (token or `gh`)? Offer their repositories, searchable, private ones included.
    let mine = [], who = null;
    const sp = p.spinner();
    if (githubToken()) {
      sp.start('Loading your GitHub repositories');
      try { who = await viewer(); mine = who ? await listMyRepos() : []; sp.stop(who ? `Signed in as ${pc.bold(who.login)} ${dim('· ' + mine.length + ' repositories')}` : 'GitHub token found but not usable, skipping your repositories'); }
      catch (e) { sp.stop(dim(`Could not load your repositories (${e.message.split('.')[0]})`)); }
    }
    if (mine.length) {
      env.privateRepos = new Set(mine.filter(r => r.private).map(r => r.fullName));
      const options = [
        ...(here ? [{ value: here, label: here, hint: 'this folder' }] : []),
        ...mine.filter(r => r.fullName !== here).map(r => ({ value: r.fullName, label: r.fullName, hint: [r.private ? 'private' : null, r.archived ? 'archived' : null, r.description].filter(Boolean).join(' · ').slice(0, 46) || undefined })),
        { value: '__other', label: 'Another GitHub repo or website…', hint: 'type it' },
      ];
      const choice = bail(await p.autocomplete({
        message: 'Which repository? (type to search)', options, maxItems: 8, placeholder: 'start typing a name',
        filter: (search, o) => o.value === '__other' || `${o.label} ${o.hint || ''}`.toLowerCase().includes(search.toLowerCase()),
      }));
      a.input = choice === '__other' ? null : choice;
    } else if (here) {
      const choice = bail(await p.select({
        message: 'What are you making cards for?',
        options: [
          { value: here, label: here, hint: 'this folder' },
          { value: '__other', label: 'Another GitHub repo or website' },
        ],
      }));
      a.input = choice === '__other' ? null : choice;
    }
    if (!a.input) a.input = bail(await p.text({ message: 'GitHub repo or website', placeholder: 'owner/repo, https://your-site.com, or . for this folder', validate: validateSource })).trim();
  }

  const repoLike = isRepoInput(a.input);
  if (!g.mode && repoLike) {
    a.mode = bail(await p.select({
      message: 'What should it make?',
      options: [
        { value: 'pack', label: 'Card pack', hint: 'swipeable cards for a launch or release' },
        { value: 'wrapped', label: 'Year in review', hint: 'a "wrapped" pack from real commit data' },
      ],
    }));
  }

  if (g.reel === undefined && g.share === undefined) {
    const options = [
      { value: 'share', label: 'Link preview + share page', hint: 'og.png, share.html, snippet.html' },
      env.ffmpeg ? { value: 'reel', label: 'Reel (9:16 video)', hint: 'silent, seeded-random transitions' } : { value: 'reel', label: 'Reel (9:16 video)', hint: 'ffmpeg not found, install it to enable', disabled: true },
    ];
    const picked = bail(await p.multiselect({ message: 'Also create', options, initialValues: ['share'], required: false }));
    a.share = picked.includes('share'); a.reel = picked.includes('reel');
  }

  if (a.note === undefined && a.mode === 'pack') {
    const n = bail(await p.text({ message: `What's new? ${dim('(optional, becomes its own card)')}`, placeholder: 'v1.2 adds dark mode, press enter to skip' }));
    a.note = n?.trim() || undefined;
  }
  if (a.baseUrl === undefined && a.share) {
    const b = bail(await p.text({ message: `Where will you host the output? ${dim('(optional, makes link previews work)')}`, placeholder: 'https://your-site.com/cards/, press enter to skip', validate: v => (!v || /^https?:\/\//i.test(v) ? undefined : 'Must start with http:// or https://') }));
    a.baseUrl = b?.trim() || undefined;
  }
  if (!a.out) {
    const def = defaultOut(a.input);
    a.out = bail(await p.text({ message: 'Output folder', placeholder: def, defaultValue: def })).trim() || def;
  }
  return a;
}

function summary(a, cli, env) {
  const exists = fs.existsSync(a.out) && fs.readdirSync(a.out).length > 0;
  const rows = [
    ['Source', a.input + (env.privateRepos?.has(a.input) ? pc.yellow('  private repo') : '')],
    ['Makes', a.mode === 'wrapped' ? `Year in review ${cli.year || new Date().getFullYear()}` : 'Card pack (PNG)'],
    ['Extras', [a.share && 'link preview + share page', a.reel && 'reel'].filter(Boolean).join(', ') || 'none'],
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
  const files = r.files.map(f => ({ f, size: fs.statSync(f).size }));
  const extra = ['share.html', 'snippet.html', 'pack.html', 'cardset.json', ...(r.reel ? ['reel.mp4'] : [])].filter(n => fs.existsSync(path.join(r.outDir, n)));
  const lines = [
    ...files.map(({ f, size }) => `${pc.green('+')} ${path.basename(f).padEnd(26)} ${dim(kb(size))}`),
    ...extra.map(n => `${pc.green('+')} ${n.padEnd(26)} ${dim(kb(fs.statSync(path.join(r.outDir, n)).size))}`),
  ];
  p.note(lines.join('\n'), `${files.length} images in ${tidy(path.resolve(r.outDir))}`);
  const warn = [...r.issues.map(i => `Layout: ${i}`), ...r.notes];
  for (const w of warn) p.log.warn(w.startsWith('No --base-url') ? 'No base URL: link previews need an absolute og:image. Re-run with --base-url once you know where it will live.' : w);
  const next = [`Open   ${pc.cyan(tidy(path.resolve(r.outDir, 'pack.html')))}  ${dim('(all cards at a glance)')}`];
  if (a.share) next.push(`Host   ${dim('upload the folder' + (a.baseUrl ? ' to ' + a.baseUrl : '') + ', then post the share.html link, not the image')}`);
  next.push(`Post   ${dim('the cards are yours to publish, cardset never posts for you')}`);
  p.note(next.join('\n'), 'Next steps');
}

// ---------------------------------------------------------------- plain / json output (no TTY, agents, CI)
function printJson(r) {
  console.log(JSON.stringify({ ok: true, outDir: path.resolve(r.outDir), files: r.files.map(f => path.resolve(f)), og: r.files.some(f => f.endsWith('og.png')) ? path.resolve(r.outDir, 'og.png') : null, link: r.link, brand: { accent: r.brand.accent, bg: r.brand.bg, mode: r.brand.mode, font: r.font.family }, issues: r.issues, notes: r.notes }, null, 2));
}
function printPlain(r) {
  console.log(`✔ ${r.cards.length} images → ${path.resolve(r.outDir)}`);
  console.log(`  brand: accent ${r.brand.accent} (${r.brand.provenance.accent}), ${r.brand.mode}, font ${r.font.family} [${r.font.source}]`);
  if (r.issues.length) console.log(`  ⚠ layout issues: ${r.issues.join('; ')}`);
  for (const n of r.notes) console.log(`  note: ${n}`);
  if (fs.existsSync(path.join(r.outDir, 'share.html'))) console.log(`  share page: ${path.resolve(r.outDir, 'share.html')}`);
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
      reel: !!cli.given.reel, share: cli.given.share !== false,
    };
    a.out ||= defaultOut(a.input);
    if (a.reel && !env.ffmpeg) { if (pretty) p.log.warn('ffmpeg not found, skipping the reel.'); a.reel = false; }
    const brandOverride = cli.brandFile ? JSON.parse(await fs.promises.readFile(cli.brandFile, 'utf8')) : {};

    if (interactive) { summary(a, cli, env); if (!bail(await p.confirm({ message: 'Proceed?', initialValue: true }))) { p.cancel('Nothing was written.'); return 0; } }

    const opts = { out: a.out, note: a.note, brandOverride, allowLocal: cli.allowLocal, attribution: cli.attribution, baseUrl: a.baseUrl, mode: a.mode, reel: a.reel, seed: cli.seed, share: a.share, ...(cli.year ? { year: cli.year } : {}) };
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

    if (cli.json) printJson(r);
    else if (pretty) { result(r, a); p.outro(`${pc.green('Done')} in ${secs(Date.now() - t0)}  ${dim('·')}  ${dim('star it? github.com/thekusaldarshana/cardset')}`); }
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
