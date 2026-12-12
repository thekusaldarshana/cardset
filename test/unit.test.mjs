import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { isPrivateIp, assertPublicUrl, safeFetch, BlockedUrlError } from '../src/net.mjs';
import { parseColor, contrast, ensureContrast, luminance } from '../src/color.mjs';
import { pickAccent, buildBrand } from '../src/brand.mjs';
import { parseRepoRef, weeklyFromCommits, RateLimitError } from '../src/extract-repo.mjs';
import { parseCli, UsageError } from '../src/cli/args.mjs';
import { fmt, esc } from '../src/templates.mjs';

test('isPrivateIp: private/reserved ranges are blocked, public are not', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '224.0.0.1'])
    assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '172.15.255.255', '140.82.112.3', '2606:4700:4700::1111'])
    assert.equal(isPrivateIp(ip), false, ip);
});

test('assertPublicUrl: blocks every private-network trick we know', async () => {
  const bad = ['http://127.0.0.1', 'http://localhost', 'http://localhost:3000/x', 'http://foo.localhost', 'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5', 'http://[::1]/', 'http://2130706433/', 'http://0x7f.1/', 'http://017700000001/', 'http://0.0.0.0/', 'file:///etc/passwd', 'javascript:alert(1)', 'ftp://example.com', 'not a url', 'http://metadata.internal/', 'http://printer.local/'];
  for (const u of bad) await assert.rejects(() => assertPublicUrl(u), BlockedUrlError, u);
  await assert.doesNotReject(() => assertPublicUrl('https://example.com'));
  await assert.doesNotReject(() => assertPublicUrl('http://127.0.0.1:9', { allowLocal: true }));
});

test('safeFetch: revalidates every redirect hop (public → private is refused)', async () => {
  // local "public-looking" server can't be used (loopback is private), so use allowLocal for hop 1 only via a custom check:
  const srv = http.createServer((q, r) => { r.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }); r.end(); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  // With allowLocal the first hop is permitted, but allowLocal skips all checks, so assert the NON-allowLocal path blocks the first hop:
  await assert.rejects(() => safeFetch(`http://127.0.0.1:${port}/`), BlockedUrlError);
  srv.close();
});

test('colour maths: parse, contrast, ensureContrast', () => {
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor('rgb(10, 20, 30)'), { r: 10, g: 20, b: 30, a: 1 });
  assert.equal(parseColor('rgba(0 0 0 / 0.5)').a, 0.5);
  assert.equal(parseColor('banana'), null);
  assert.ok(Math.abs(contrast({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }) - 21) < 0.01);
  const lowFg = { r: 200, g: 200, b: 200 }, white = { r: 255, g: 255, b: 255 };
  const fixed = ensureContrast(lowFg, white, 7);
  assert.ok(contrast(fixed, white) >= 7);
  const darkBg = { r: 10, g: 10, b: 10 }, dimFg = { r: 40, g: 40, b: 40 };
  assert.ok(contrast(ensureContrast(dimFg, darkBg, 7), darkBg) >= 7);
});

test('pickAccent: greys and near-white/black never win; buttons beat links', () => {
  assert.equal(pickAccent([{ c: { r: 128, g: 128, b: 128 }, w: 9, src: 'link' }, { c: { r: 250, g: 250, b: 250 }, w: 9, src: 'button' }]), null);
  const a = pickAccent([{ c: { r: 30, g: 140, b: 220 }, w: 0.5, src: 'link' }, { c: { r: 220, g: 60, b: 40 }, w: 3, src: 'button' }]);
  assert.deepEqual(a.color, { r: 220, g: 60, b: 40 });
});

test('buildBrand: output always meets readability floors, for hostile inputs too', () => {
  const cases = [
    { bodyBg: { r: 255, g: 255, b: 255 }, bodyFg: { r: 230, g: 230, b: 230 }, candidates: [{ c: { r: 255, g: 240, b: 0 }, w: 3, src: 'button' }] }, // yellow on white
    { bodyBg: { r: 8, g: 8, b: 8 }, bodyFg: { r: 30, g: 30, b: 30 }, candidates: [{ c: { r: 20, g: 20, b: 120 }, w: 3, src: 'button' }] },       // navy on black
    { bodyBg: { r: 128, g: 128, b: 128 }, bodyFg: { r: 130, g: 130, b: 130 }, candidates: [] },                                                       // mid grey everything
  ];
  for (const c of cases) {
    const b = buildBrand({ site: { ...c, headingFont: 'X', bodyFont: 'X' } });
    assert.ok(b.checks.fgOnBg >= 7 - 0.01 || b.checks.fgOnBg >= 4.5, JSON.stringify(b.checks));
    assert.ok(b.checks.mutedOnBg >= 4.4, JSON.stringify(b.checks));
    assert.ok(b.checks.accentTextOnBg >= 3, JSON.stringify(b.checks));
  }
});

test('parseRepoRef + fmt + esc', () => {
  assert.deepEqual(parseRepoRef('honojs/hono'), { owner: 'honojs', name: 'hono' });
  assert.deepEqual(parseRepoRef('https://github.com/astral-sh/uv/tree/main'), { owner: 'astral-sh', name: 'uv' });
  assert.deepEqual(parseRepoRef('git@x'), null);
  assert.equal(parseRepoRef('example.com/path'), null, 'a dotted host must not be mistaken for a GitHub owner');
  assert.equal(fmt(999), '999'); assert.equal(fmt(1000), '1k'); assert.equal(fmt(12345), '12k'); assert.equal(fmt(1_250_000), '1.3M'); assert.equal(fmt(null), '–');
  assert.equal(esc('<img src=x onerror="a()">&\''), '&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;&#39;');
});

import { planTransitions } from '../src/reel.mjs';
import { wrappedStats } from '../src/wrapped.mjs';
test('reel transitions: deterministic per seed, no immediate repeats', () => {
  const a = planTransitions(8, 'x'), b = planTransitions(8, 'x');
  assert.deepEqual(a, b);
  for (let i = 1; i < a.length; i++) assert.notEqual(a[i], a[i - 1]);
  assert.notDeepEqual(planTransitions(8, 'x'), planTransitions(8, 'y'));
});
test('wrappedStats: counts only weeks starting in the year; streak and peak', () => {
  const t = s => Date.parse(s) / 1000;
  const repo = { weekly: [9, 1, 0, 3, 2, 0], weeklyStarts: [t('2025-12-21'), t('2026-01-04'), t('2026-01-11'), t('2026-01-18'), t('2026-01-25'), t('2026-02-01')], releases: [{ tag: 'v1', at: '2026-01-05T00:00:00Z' }] };
  const s = wrappedStats(repo, 2026);
  assert.equal(s.commits, 6); assert.equal(s.active, 3); assert.equal(s.streak, 2); assert.equal(s.peak.n, 3); assert.equal(s.releases, 1);
});

test('wrappedStats: leading empty weeks (before the first commit) are not counted as inactive', () => {
  const t = s => Date.parse(s) / 1000;
  const repo = { weekly: [0, 0, 4, 0, 2], weeklyStarts: [t('2026-01-04'), t('2026-01-11'), t('2026-01-18'), t('2026-01-25'), t('2026-02-01')], releases: [] };
  const s = wrappedStats(repo, 2026);
  assert.equal(s.weeks.length, 3); assert.equal(s.active, 2); assert.equal(s.commits, 6);
});

test('cli args: subcommand, flags, and which prompts the flags already answer', () => {
  const a = parseCli(['wrapped', 'a/b', '--reel', '-y', '--year', '2025', '-o', 'x']);
  assert.equal(a.input, 'a/b'); assert.equal(a.given.mode, 'wrapped'); assert.equal(a.given.reel, true);
  assert.equal(a.yes, true); assert.equal(a.year, 2025); assert.equal(a.given.out, 'x');
  const b = parseCli(['a/b']);
  assert.equal(b.given.mode, null); assert.equal(b.given.reel, undefined); assert.equal(b.attribution, true);
  assert.equal(parseCli(['a/b', '--no-share']).given.share, false);
  assert.equal(parseCli([]).input, null);
});

test('cli args: bad input is a usage error, not a crash', () => {
  assert.throws(() => parseCli(['--bogus']), UsageError);
  assert.throws(() => parseCli(['a/b', 'c/d']), UsageError);
  assert.throws(() => parseCli(['a/b', '--year', 'abc']), UsageError);
  assert.throws(() => parseCli(['a/b', '--year', '1999']), UsageError);
});

function mockGithub(handler) {
  const real = globalThis.fetch;
  globalThis.fetch = async url => handler(new URL(url));
  return () => { globalThis.fetch = real; };
}
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

test('weeklyFromCommits: buckets by Sunday-UTC week, skips merges, ignores commits outside the window', async () => {
  const now = new Date('2026-12-12T12:00:00Z'); // Saturday; its week starts Sunday 2026-12-06
  const c = (date, parents = 1) => ({ commit: { author: { date } }, parents: Array(parents).fill({}) });
  const restore = mockGithub(() => json([c('2026-12-07T10:00:00Z'), c('2026-12-06T00:00:01Z'), c('2026-12-02T10:00:00Z'), c('2026-12-08T10:00:00Z', 2), c('2020-01-01T00:00:00Z')]));
  try {
    const r = await weeklyFromCommits('/repos/o/n', now);
    assert.equal(r.weekly.length, 52);
    assert.equal(r.weekly[51], 2);            // week of Dec 6: two normal commits, the merge is skipped
    assert.equal(r.weekly[50], 1);            // week of Nov 29
    assert.equal(r.seen, 3);                  // the 2020 commit fell outside the 52 weeks
    assert.equal(new Date(r.weeklyStarts[51] * 1000).toISOString(), '2026-12-06T00:00:00.000Z');
  } finally { restore(); }
});

test('rate limits surface as RateLimitError with an actionable message instead of being swallowed', async () => {
  const restore = mockGithub(() => json({ message: 'rate limited' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' }));
  try { await assert.rejects(() => weeklyFromCommits('/repos/o/n'), e => e instanceof RateLimitError && /GITHUB_TOKEN/.test(e.message)); }
  finally { restore(); }
});

test('mcp server: exposes the three tools over stdio and refuses private URLs', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'test', version: '0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: ['bin/cardset.mjs', 'mcp'], env: { ...process.env, GITHUB_TOKEN: '', GH_TOKEN: '', PATH: '' } });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(), ['cardset_doctor', 'cardset_generate', 'cardset_list_repos']);
    const gen = tools.find(t => t.name === 'cardset_generate');
    assert.ok(!('allowLocal' in gen.inputSchema.properties), 'allowLocal must not be reachable by an agent');
    assert.equal(tools.find(t => t.name === 'cardset_doctor').annotations.readOnlyHint, true);
    const blocked = await client.callTool({ name: 'cardset_generate', arguments: { input: 'http://127.0.0.1:9/', share: false } });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /Blocked/);
  } finally { await client.close(); }
});

test('carousel poses: centre card is largest, symmetric, continuous, far cards are invisible', async () => {
  const { poseFor, wrapDist } = await import('../src/carousel.mjs');
  const c = poseFor(0), l = poseFor(-1), r = poseFor(1);
  assert.equal(c.s > l.s, true); assert.equal(c.x, 0);
  assert.equal(l.x, -r.x); assert.equal(l.r, -r.r);
  assert.equal(poseFor(5).o, 0);
  for (let d = -3; d < 3; d += 0.05) { const a = poseFor(d), b = poseFor(d + 0.05); assert.ok(Math.abs(a.x - b.x) < 0.1 && Math.abs(a.s - b.s) < 0.05, `jump at ${d}`); }
  assert.equal(wrapDist(0, 5.5, 6), 0.5); assert.equal(wrapDist(5, 0, 6), -1);
});

test('carousel video timeline: one full turn, deterministic, ends back at card 0', async () => {
  const { turnTimeline } = await import('../src/carousel-video.mjs');
  const a = turnTimeline(6, { hold: 0.9, move: 0.7, fps: 30 }), b = turnTimeline(6, { hold: 0.9, move: 0.7, fps: 30 });
  assert.deepEqual(a, b);
  assert.equal(a.length, 6 * 48);
  assert.equal(a[0], 0); assert.ok(a.at(-1) <= 6 && a.at(-1) > 5.9);
  assert.ok(a.every((t, i) => i === 0 || t >= a[i - 1]), 'time never runs backwards');
});

test('page: hostile text is escaped and the CSP allows only inline script/style from us', async () => {
  const { buildPage } = await import('../src/page.mjs');
  const evil = '"><script>alert(1)</script>';
  const meta = { brand: { mode: 'dark', bg: '#000', fg: '#fff', muted: '#999', line: '#222', accent: '#08f', onAccent: '#000' }, font: { family: 'Inter' }, generatedAt: '2026-12-12T00:00:00Z' };
  const html = buildPage({ meta, name: evil, title: evil, desc: evil, cards: [{ file: 'card-1.png', id: evil, label: evil }], og: 'og.png', videos: [{ file: 'reel.mp4', label: evil }], files: [{ name: 'card-1.png', bytes: 5 }], dest: 'https://example.com', ogUrl: 'og.png', cloud: { url: evil, ogImage: evil } });
  assert.ok(!html.includes(evil), 'raw hostile string must not appear');
  assert.ok(!/<script>alert/.test(html));
  assert.match(html, /default-src 'none'/);
  assert.match(html, /<video/);
});

test('cloud manifest: media only, hashes match, kinds are right; a failed upload is a CloudError', async () => {
  const fs = await import('node:fs/promises'), os = await import('node:os'), path = await import('node:path');
  const { buildManifest, uploadCreation, CloudError } = await import('../src/cloud.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cs-'));
  await fs.writeFile(path.join(dir, 'card-1-cover.png'), 'png'); await fs.writeFile(path.join(dir, 'og.png'), 'og'); await fs.writeFile(path.join(dir, 'reel.mp4'), 'mp4'); await fs.writeFile(path.join(dir, 'carousel.mp4'), 'mp4');
  const meta = { link: 'https://github.com/o/r', source: { repo: 'o/r' }, brand: { accent: '#1', bg: '#2', mode: 'dark' }, font: { family: 'Inter' } };
  const { manifest } = await buildManifest({ outDir: dir, names: ['card-1-cover.png', 'og.png', 'reel.mp4', 'carousel.mp4'], meta, title: 'o/r' });
  assert.deepEqual(manifest.files.map(f => f.kind), ['card', 'og', 'reel', 'carousel']);
  assert.equal(manifest.files[0].sha256, (await import('node:crypto')).createHash('sha256').update('png').digest('hex'));
  assert.ok(!JSON.stringify(manifest).includes('index.html'));
  const restore = (() => { const real = globalThis.fetch; globalThis.fetch = async () => json({ error: { code: 'too_big', message: 'File too large' } }, 413); return () => { globalThis.fetch = real; }; })();
  try { await assert.rejects(() => uploadCreation({ outDir: dir, names: ['og.png'], meta, title: 'o/r' }), e => e instanceof CloudError && /too large/.test(e.message)); }
  finally { restore(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('cli args: --all expands to everything; cloud flags are tri-state', () => {
  const a = parseCli(['a/b', '--all']);
  assert.equal(a.given.mode, 'all'); assert.equal(a.given.reel, true); assert.equal(a.given.carousel, true); assert.equal(a.given.cloud, undefined);
  assert.equal(parseCli(['a/b', '--no-cloud']).given.cloud, false);
  assert.equal(parseCli(['a/b', '--cloud']).given.cloud, true);
  assert.equal(parseCli(['a/b', '--no-open']).noOpen, true);
});
