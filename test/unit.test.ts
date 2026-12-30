import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildBrand, pickAccent } from '../src/brand.js';
import { browserAvailable, launch, resolvePlaywrightCli } from '../src/browser.js';
import { APPLY_JS, poseFor, wrapDist } from '../src/carousel.js';
import { turnTimeline } from '../src/carousel-video.js';
import { parseCli, UsageError } from '../src/cli/args.js';
import { runDelete } from '../src/cli/delete.js';
import {
  buildManifest,
  CloudError,
  deleteRemote,
  findToken,
  listCreations,
  parseTarget,
  registryPath,
  removeCreation,
  saveCreation,
  uploadCreation,
} from '../src/cloud.js';
import { contrast, ensureContrast, parseColor, toHex } from '../src/color.js';
import { defaultWrappedYear, resolveWrappedYear } from '../src/default-year.js';
import { parseRepoRef, RateLimitError, weeklyFromCommits } from '../src/extract-repo.js';
import { assertPublicUrl, BlockedUrlError, isPrivateIp, safeFetch } from '../src/net.js';
import { buildPage } from '../src/page.js';
import { planTransitions } from '../src/reel.js';
import { renderAll } from '../src/render.js';
import { esc, fmt } from '../src/templates.js';
import type { RepoData } from '../src/types.js';
import { TtlLruCache } from '../src/utils.js';
import { wrappedCards, wrappedStats } from '../src/wrapped.js';

test('isPrivateIp: private/reserved ranges are blocked, public are not', () => {
  for (const ip of [
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '224.0.0.1',
  ]) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '172.15.255.255', '140.82.112.3', '2606:4700:4700::1111']) {
    assert.equal(isPrivateIp(ip), false, ip);
  }
});

test('assertPublicUrl: blocks every private-network trick we know', async () => {
  const bad = [
    'http://127.0.0.1',
    'http://localhost',
    'http://localhost:3000/x',
    'http://foo.localhost',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5',
    'http://[::1]/',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://017700000001/',
    'http://0.0.0.0/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'ftp://example.com',
    'not a url',
    'http://metadata.internal/',
    'http://printer.local/',
  ];
  for (const u of bad) await assert.rejects(() => assertPublicUrl(u), BlockedUrlError, u);
  await assert.doesNotReject(() => assertPublicUrl('https://example.com'));
  await assert.doesNotReject(() => assertPublicUrl('http://127.0.0.1:9', { allowLocal: true }));
});

test('safeFetch: blocks private targets and enforces Content-Length & streamed byte caps', async () => {
  const srv = http.createServer((q, r) => {
    if (q.url === '/big-header') {
      r.writeHead(200, { 'content-length': '100000' });
      r.end('x');
      return;
    }
    if (q.url === '/big-stream') {
      r.writeHead(200, { 'transfer-encoding': 'chunked' });
      r.end('x'.repeat(200));
      return;
    }
    r.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
    r.end();
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    await assert.rejects(() => safeFetch(`http://127.0.0.1:${port}/`), BlockedUrlError);
    await assert.rejects(
      () => safeFetch(`http://127.0.0.1:${port}/big-header`, { allowLocal: true, maxBytes: 100 }),
      /too large/i,
    );
    await assert.rejects(
      () => safeFetch(`http://127.0.0.1:${port}/big-stream`, { allowLocal: true, maxBytes: 100 }),
      /too large/i,
    );
  } finally {
    srv.close();
  }
});

test('colour maths: parse, contrast, ensureContrast (binary-search accuracy)', () => {
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor('#0f8c'), { r: 0, g: 255, b: 136, a: 0xcc / 255 });
  assert.deepEqual(parseColor('#112233'), { r: 0x11, g: 0x22, b: 0x33, a: 1 });
  assert.deepEqual(parseColor('rgb(10, 20, 30)'), { r: 10, g: 20, b: 30, a: 1 });
  assert.equal(parseColor('rgba(0 0 0 / 0.5)')?.a, 0.5);
  assert.equal(parseColor('banana'), null);
  assert.ok(Math.abs(contrast({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }) - 21) < 0.01);
  const lowFg = { r: 200, g: 200, b: 200 };
  const white = { r: 255, g: 255, b: 255 };
  const fixed = ensureContrast(lowFg, white, 7);
  assert.ok(contrast(fixed, white) >= 7);
  assert.ok(contrast(fixed, white) < 7.15, 'binary search stays tight to target contrast without overshooting');
  const darkBg = { r: 10, g: 10, b: 10 };
  const dimFg = { r: 40, g: 40, b: 40 };
  assert.ok(contrast(ensureContrast(dimFg, darkBg, 7), darkBg) >= 7);
});

test('pickAccent: greys and near-white/black never win; buttons beat links', () => {
  assert.equal(
    pickAccent([
      { c: { r: 128, g: 128, b: 128 }, w: 9, src: 'link' },
      { c: { r: 250, g: 250, b: 250 }, w: 9, src: 'button' },
    ]),
    null,
  );
  const a = pickAccent([
    { c: { r: 30, g: 140, b: 220 }, w: 0.5, src: 'link' },
    { c: { r: 220, g: 60, b: 40 }, w: 3, src: 'button' },
  ]);
  assert.deepEqual(a?.color, { r: 220, g: 60, b: 40 });
});

test('buildBrand: output always meets readability floors, for hostile inputs too', () => {
  const cases = [
    {
      bodyBg: { r: 255, g: 255, b: 255 },
      bodyFg: { r: 230, g: 230, b: 230 },
      candidates: [{ c: { r: 255, g: 240, b: 0 }, w: 3, src: 'button' }],
    }, // yellow on white
    {
      bodyBg: { r: 8, g: 8, b: 8 },
      bodyFg: { r: 30, g: 30, b: 30 },
      candidates: [{ c: { r: 20, g: 20, b: 120 }, w: 3, src: 'button' }],
    }, // navy on black
    { bodyBg: { r: 128, g: 128, b: 128 }, bodyFg: { r: 130, g: 130, b: 130 }, candidates: [] }, // mid grey everything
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
  assert.equal(fmt(999), '999');
  assert.equal(fmt(1000), '1k');
  assert.equal(fmt(12345), '12k');
  assert.equal(fmt(1_250_000), '1.3M');
  assert.equal(fmt(null), '–');
  assert.equal(esc('<img src=x onerror="a()">&\''), '&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;&#39;');
});

test('TtlLruCache: enforces O(1) capacity eviction and TTL expiration', async () => {
  const cache = new TtlLruCache<string, number>(2, 40);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1); // 'a' becomes MRU, 'b' is LRU
  cache.set('c', 3); // evicts 'b'
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('c'), 3);
  assert.equal(cache.size, 2);
  await new Promise(r => setTimeout(r, 60));
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.get('c'), undefined);
});

test('reel transitions: deterministic per seed, no immediate repeats', () => {
  const a = planTransitions(8, 'x');
  const b = planTransitions(8, 'x');
  assert.deepEqual(a, b);
  for (let i = 1; i < a.length; i++) assert.notEqual(a[i], a[i - 1]);
  assert.notDeepEqual(planTransitions(8, 'x'), planTransitions(8, 'y'));
});

test('wrappedStats: counts only weeks starting in the year; streak and peak', () => {
  const t = (s: string): number => Date.parse(s) / 1000;
  const repo = {
    weekly: [9, 1, 0, 3, 2, 0],
    weeklyStarts: [t('2025-12-21'), t('2026-01-04'), t('2026-01-11'), t('2026-01-18'), t('2026-01-25'), t('2026-02-01')],
    releases: [{ tag: 'v1', at: '2026-01-05T00:00:00Z' }],
  };
  const s = wrappedStats(repo, 2026);
  assert.ok(s);
  assert.equal(s.commits, 6);
  assert.equal(s.active, 3);
  assert.equal(s.streak, 2);
  assert.equal(s.peak.n, 3);
  assert.equal(s.releases, 1);
});

test('wrappedStats: leading empty weeks (before the first commit) are not counted as inactive', () => {
  const t = (s: string): number => Date.parse(s) / 1000;
  const repo = {
    weekly: [0, 0, 4, 0, 2],
    weeklyStarts: [t('2026-01-04'), t('2026-01-11'), t('2026-01-18'), t('2026-01-25'), t('2026-02-01')],
    releases: [],
  };
  const s = wrappedStats(repo, 2026);
  assert.ok(s);
  assert.equal(s.weeks.length, 3);
  assert.equal(s.active, 2);
  assert.equal(s.commits, 6);
});

test('cli args: subcommand, flags, and which prompts the flags already answer', () => {
  const a = parseCli(['wrapped', 'a/b', '--reel', '-y', '--year', '2025', '-o', 'x']);
  assert.equal(a.input, 'a/b');
  assert.equal(a.given.mode, 'wrapped');
  assert.equal(a.given.reel, true);
  assert.equal(a.yes, true);
  assert.equal(a.year, 2025);
  assert.equal(a.given.out, 'x');
  const b = parseCli(['a/b']);
  assert.equal(b.given.mode, null);
  assert.equal(b.given.reel, undefined);
  assert.equal(b.attribution, true);
  assert.equal(parseCli(['a/b', '--no-share']).given.share, false);
  assert.equal(parseCli([]).input, null);
});

test('cli args: bad input is a usage error, not a crash', () => {
  assert.throws(() => parseCli(['--bogus']), UsageError);
  assert.throws(() => parseCli(['a/b', 'c/d']), UsageError);
  assert.throws(() => parseCli(['a/b', '--year', 'abc']), UsageError);
  assert.throws(() => parseCli(['a/b', '--year', '1999']), UsageError);
});

function mockGithub(handler: (u: URL) => Response | Promise<Response>): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => handler(new URL(String(url)))) as typeof fetch;
  return () => {
    globalThis.fetch = real;
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

test('weeklyFromCommits: buckets by Sunday-UTC week, skips merges, ignores commits outside the window', async () => {
  const now = new Date('2026-12-12T12:00:00Z'); // Saturday; its week starts Sunday 2026-12-06
  const c = (date: string, parents = 1) => ({ commit: { author: { date } }, parents: Array(parents).fill({}) });
  const restore = mockGithub(() =>
    json([
      c('2026-12-07T10:00:00Z'),
      c('2026-12-06T00:00:01Z'),
      c('2026-12-02T10:00:00Z'),
      c('2026-12-08T10:00:00Z', 2),
      c('2020-01-01T00:00:00Z'),
    ]),
  );
  try {
    const r = await weeklyFromCommits('/repos/o/n', now);
    assert.equal(r.weekly.length, 52);
    assert.equal(r.weekly[51], 2); // week of Dec 6: two normal commits, the merge is skipped
    assert.equal(r.weekly[50], 1); // week of Nov 29
    assert.equal(r.seen, 3); // the 2020 commit fell outside the 52 weeks
    assert.equal(new Date(r.weeklyStarts[51]! * 1000).toISOString(), '2026-12-06T00:00:00.000Z');
  } finally {
    restore();
  }
});

test('rate limits surface as RateLimitError with an actionable message instead of being swallowed', async () => {
  const restore = mockGithub(() =>
    json({ message: 'rate limited' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' }),
  );
  try {
    await assert.rejects(
      () => weeklyFromCommits('/repos/o/n'),
      e => e instanceof RateLimitError && /GITHUB_TOKEN/.test(e.message),
    );
  } finally {
    restore();
  }
});

test('mcp server: exposes the three tools over stdio and refuses private URLs', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'test', version: '0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['dist/bin.js', 'mcp'],
    env: { ...process.env, GITHUB_TOKEN: '', GH_TOKEN: '', PATH: '' },
  });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map(t => t.name).sort(),
      ['cardset_doctor', 'cardset_generate', 'cardset_list_repos'],
    );
    const gen = tools.find(t => t.name === 'cardset_generate');
    assert.ok(gen && gen.inputSchema.properties && !('allowLocal' in gen.inputSchema.properties), 'allowLocal must not be reachable by an agent');
    assert.equal(tools.find(t => t.name === 'cardset_doctor')?.annotations?.readOnlyHint, true);
    const blocked = await client.callTool({
      name: 'cardset_generate',
      arguments: { input: 'http://127.0.0.1:9/', share: false },
    });
    assert.equal(blocked.isError, true);
    const content = blocked.content as Array<{ type: string; text?: string }>;
    assert.match(content[0]?.text ?? '', /Blocked/);
  } finally {
    await client.close();
  }
});

test('carousel poses: centre card is largest, symmetric, continuous, far cards are invisible, APPLY_JS is valid JS', () => {
  const c = poseFor(0);
  const l = poseFor(-1);
  const r = poseFor(1);
  assert.equal(c.s > l.s, true);
  assert.equal(c.x, 0);
  assert.equal(l.x, -r.x);
  assert.equal(l.r, -r.r);
  assert.equal(poseFor(5).o, 0);
  for (let d = -3; d < 3; d += 0.05) {
    const a = poseFor(d);
    const b = poseFor(d + 0.05);
    assert.ok(Math.abs(a.x - b.x) < 0.1 && Math.abs(a.s - b.s) < 0.05, `jump at ${d}`);
  }
  assert.equal(wrapDist(0, 5.5, 6), 0.5);
  assert.equal(wrapDist(5, 0, 6), -1);

  // Verify compiled APPLY_JS is syntactically valid browser JS with zero TS syntax artifacts.
  const fn = new Function(`${APPLY_JS}; return { poseFor, wrapDist, applyPoses };`) as () => {
    poseFor: typeof poseFor;
    wrapDist: typeof wrapDist;
  };
  const embedded = fn();
  assert.deepEqual(embedded.poseFor(0), poseFor(0));
  assert.equal(embedded.wrapDist(5, 0, 6), -1);
});

test('carousel video timeline: one full turn, deterministic, ends back at card 0', () => {
  const a = turnTimeline(6, { hold: 0.9, move: 0.7, fps: 30 });
  const b = turnTimeline(6, { hold: 0.9, move: 0.7, fps: 30 });
  assert.deepEqual(a, b);
  assert.equal(a.length, 6 * 48);
  assert.equal(a[0], 0);
  const last = a.at(-1)!;
  assert.ok(last <= 6 && last > 5.9);
  assert.ok(
    a.every((t, i) => i === 0 || t >= a[i - 1]!),
    'time never runs backwards',
  );
});

test('page: hostile text is escaped and the CSP allows only inline script/style from us', () => {
  const evil = '"><script>alert(1)</script>';
  const meta = {
    brand: { mode: 'dark' as const, bg: '#000', fg: '#fff', muted: '#999', line: '#222', accent: '#08f', onAccent: '#000' },
    font: { family: 'Inter' },
    generatedAt: '2026-12-12T00:00:00Z',
  };
  const html = buildPage({
    meta,
    name: evil,
    title: evil,
    desc: evil,
    cards: [{ file: 'card-1.png', id: evil, label: evil }],
    og: 'og.png',
    videos: [{ file: 'reel.mp4', label: evil }],
    files: [{ name: 'card-1.png', bytes: 5 }],
    dest: 'https://example.com',
    ogUrl: 'og.png',
    cloud: { url: evil, ogImage: evil },
  });
  assert.ok(!html.includes(evil), 'raw hostile string must not appear');
  assert.ok(!/<script>alert/.test(html));
  assert.match(html, /default-src 'none'/);
  assert.match(html, /<video/);
});

test('cloud manifest: media only, streamed hashes match, kinds are right; a failed upload is a CloudError', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cs-'));
  await fs.writeFile(path.join(dir, 'card-1-cover.png'), 'png');
  await fs.writeFile(path.join(dir, 'og.png'), 'og');
  await fs.writeFile(path.join(dir, 'reel.mp4'), 'mp4');
  await fs.writeFile(path.join(dir, 'carousel.mp4'), 'mp4');
  const meta = {
    link: 'https://github.com/o/r',
    source: { repo: 'o/r' },
    brand: { accent: '#1', bg: '#2', mode: 'dark' as const },
    font: { family: 'Inter' },
  };
  const { manifest } = await buildManifest({
    outDir: dir,
    names: ['card-1-cover.png', 'og.png', 'reel.mp4', 'carousel.mp4'],
    meta,
    title: 'o/r',
  });
  assert.deepEqual(
    manifest.files.map(f => f.kind),
    ['card', 'og', 'reel', 'carousel'],
  );
  assert.equal(manifest.files[0]?.sha256, createHash('sha256').update('png').digest('hex'));
  assert.ok(!JSON.stringify(manifest).includes('index.html'));
  const restore = (() => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => json({ error: { code: 'too_big', message: 'File too large' } }, 413)) as typeof fetch;
    return () => {
      globalThis.fetch = real;
    };
  })();
  try {
    await assert.rejects(
      () => uploadCreation({ outDir: dir, names: ['og.png'], meta, title: 'o/r' }),
      e => e instanceof CloudError && /too large/.test(e.message),
    );
  } finally {
    restore();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('cli args: --all expands to everything; cloud flags are tri-state', () => {
  const a = parseCli(['a/b', '--all']);
  assert.equal(a.given.mode, 'all');
  assert.equal(a.given.reel, true);
  assert.equal(a.given.carousel, true);
  assert.equal(a.given.cloud, undefined);
  assert.equal(parseCli(['a/b', '--no-cloud']).given.cloud, false);
  assert.equal(parseCli(['a/b', '--cloud']).given.cloud, true);
  assert.equal(parseCli(['a/b', '--no-open']).noOpen, true);
});

// ---------------------------------------------------------------- cloud delete
async function cloudSandbox() {
  const cfg = await fs.mkdtemp(path.join(os.tmpdir(), 'cs-cfg-'));
  const prev = { dir: process.env.CARDSET_CONFIG_DIR, tok: process.env.CARDSET_DELETE_TOKEN };
  process.env.CARDSET_CONFIG_DIR = cfg;
  delete process.env.CARDSET_DELETE_TOKEN;
  return {
    cfg,
    done: async () => {
      for (const [k, v] of [
        ['CARDSET_CONFIG_DIR', prev.dir],
        ['CARDSET_DELETE_TOKEN', prev.tok],
      ] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      await fs.rm(cfg, { recursive: true, force: true });
    },
  };
}

test('delete: only a bare id or a creation URL on our host is accepted', () => {
  const id = 'k3j9x0a7b2cd';
  assert.equal(parseTarget(id), id);
  assert.equal(parseTarget(`https://opendx.kusaldarshana.com/cardset/creations/${id}`), id);
  assert.equal(parseTarget(`https://opendx.kusaldarshana.com/cardset/creations/${id}/og.png`), id);
  for (const bad of [
    '',
    'short',
    'K3J9X0A7B2CD',
    `${id}x`,
    `https://evil.example/cardset/creations/${id}`,
    `https://opendx.kusaldarshana.com.evil.example/cardset/creations/${id}`,
    `https://u:p@opendx.kusaldarshana.com/cardset/creations/${id}`,
    `http://opendx.kusaldarshana.com/cardset/creations/${id}`,
    `https://opendx.kusaldarshana.com/other/${id}`,
    `https://opendx.kusaldarshana.com/cardset/creations/${id}/../x`,
    '../../etc/passwd',
    `${id}/../x`,
    null,
  ]) {
    assert.throws(() => parseTarget(bad), /creation|link|id/i, String(bad));
  }
});

test('delete: token lookup order is --token, env, registry, then a matching cardset.json', async () => {
  const sb = await cloudSandbox();
  try {
    const id = 'aaaaaaaaaaaa';
    const dir = await fs.mkdtemp(path.join(sb.cfg, 'out-'));
    assert.equal(await findToken(id, { dirs: [dir] }), null);
    await fs.writeFile(path.join(dir, 'cardset.json'), JSON.stringify({ cloud: { id, deleteToken: 'cdt_fromfile000' } }));
    await fs.writeFile(path.join(dir, 'other.json'), '{}');
    assert.deepEqual(await findToken(id, { dirs: [dir] }), {
      token: 'cdt_fromfile000',
      source: path.join(dir, 'cardset.json'),
    });
    assert.equal(await findToken('bbbbbbbbbbbb', { dirs: [dir] }), null, 'a cardset.json for another id is ignored');
    await saveCreation({ id, url: 'u', token: 'cdt_registry000', createdAt: 'now', source: 'o/r' });
    assert.equal((await findToken(id, { dirs: [dir] }))?.token, 'cdt_registry000');
    assert.deepEqual(await findToken(id, { env: { CARDSET_DELETE_TOKEN: 'cdt_env0000000' }, dirs: [dir] }), {
      token: 'cdt_env0000000',
      source: 'CARDSET_DELETE_TOKEN',
    });
    assert.equal(
      (await findToken(id, { token: 'cdt_flag0000000', env: { CARDSET_DELETE_TOKEN: 'cdt_env0000000' } }))?.source,
      '--token',
    );
    await assert.rejects(() => findToken(id, { token: 'bad token\r\nx: y' }), /token/);
  } finally {
    await sb.done();
  }
});

test('registry: owner-only file and directory, entry removed on delete', async () => {
  const sb = await cloudSandbox();
  try {
    await saveCreation({ id: 'cccccccccccc', url: 'https://x/y', token: 'cdt_secret0000', createdAt: '2026-01-01', source: 'o/r' });
    assert.equal((await fs.stat(registryPath())).mode & 0o777, 0o600);
    assert.equal((await fs.stat(path.dirname(registryPath()))).mode & 0o777, 0o700);
    assert.deepEqual(
      (await listCreations()).map(c => c.id),
      ['cccccccccccc'],
    );
    assert.ok(!JSON.stringify(await listCreations()).includes('cdt_secret'), 'listing never carries the token');
    assert.equal(await removeCreation('cccccccccccc'), true);
    assert.deepEqual(await listCreations(), []);
  } finally {
    await sb.done();
  }
});

test('delete: response codes map to clear outcomes, and the request is built from the id only', async () => {
  const id = 'dddddddddddd';
  let seen: { url: string; init: RequestInit | undefined } | undefined;
  const mk =
    (status: number, headers: Record<string, string> = {}): typeof fetch =>
    async (url, init) => {
      seen = { url: String(url), init };
      return new Response('{}', { status, headers });
    };
  let r = await deleteRemote(id, 'cdt_tok000000', { fetchImpl: mk(200) });
  assert.equal(r.outcome, 'deleted');
  assert.match(r.message, /5 minutes/);
  assert.equal(seen?.url, `https://opendx.kusaldarshana.com/api/cardset/creations/${id}`);
  assert.equal(seen?.init?.method, 'DELETE');
  const reqHeaders = seen?.init?.headers as Record<string, string>;
  assert.equal(reqHeaders.authorization, 'Bearer cdt_tok000000');
  assert.match(reqHeaders['user-agent'] ?? '', /^cardset\//);
  assert.equal(seen?.init?.redirect, 'error');
  assert.equal((await deleteRemote(id, 't', { fetchImpl: mk(404) })).outcome, 'gone');
  for (const s of [401, 403]) {
    r = await deleteRemote(id, 't', { fetchImpl: mk(s) });
    assert.equal(r.outcome, 'error');
    assert.match(r.hint ?? '', /kusal@kusaldarshana\.com/);
    assert.ok(r.hint?.includes(`cardset-remove-${id}.txt`));
    assert.ok(r.hint?.includes('.well-known'));
  }
  r = await deleteRemote(id, 't', { fetchImpl: mk(429, { 'retry-after': '90' }) });
  assert.match(r.message, /90 seconds/);
  r = await deleteRemote(id, 't', { fetchImpl: mk(503) });
  assert.match(r.message, /retry/);
  r = await deleteRemote(id, 't', {
    fetchImpl: async () => {
      throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    },
  });
  assert.equal(r.outcome, 'network');
  assert.match(r.message, /ENOTFOUND/);
});

test('delete command: needs --yes without a terminal, deletes, cleans registry and marks cardset.json', async () => {
  const sb = await cloudSandbox();
  const cwd = process.cwd();
  try {
    const id = 'eeeeeeeeeeee';
    const dir = await fs.mkdtemp(path.join(sb.cfg, 'out-'));
    await fs.writeFile(path.join(dir, 'cardset.json'), JSON.stringify({ cloud: { id, url: 'u', deleteToken: 'cdt_secret0000' } }));
    await saveCreation({ id, url: 'u', token: 'cdt_secret0000', createdAt: 'now' });
    process.chdir(dir);
    const lines: string[] = [];
    const io = { tty: false, out: (l: string) => lines.push(l), err: (l: string) => lines.push(l) };
    assert.equal(await runDelete([id], io), 2, 'refuses non-interactively without --yes');
    assert.equal(await runDelete(['not-an-id', '--yes'], io), 2);
    assert.equal(await runDelete([id, '--yes'], { ...io, fetchImpl: async () => new Response('{}', { status: 403 }) }), 1);
    assert.equal((await listCreations()).length, 1, 'a failed delete keeps the registry entry');
    assert.equal(
      await runDelete([id, '--yes', '--json'], { ...io, fetchImpl: async () => new Response('{"deleted":true}', { status: 200 }) }),
      0,
    );
    assert.deepEqual(await listCreations(), []);
    const j = JSON.parse(await fs.readFile(path.join(dir, 'cardset.json'), 'utf8')) as {
      cloud: { deleted?: boolean; deleteToken?: string };
    };
    assert.equal(j.cloud.deleted, true);
    assert.ok(!('deleteToken' in j.cloud));
    assert.ok(!lines.join('\n').includes('cdt_secret'), 'the token is never printed');
  } finally {
    process.chdir(cwd);
    await sb.done();
  }
});

test('upload: direct-upload flow saves the token privately and keeps it out of every shareable file', async () => {
  const sb = await cloudSandbox();
  try {
    const dir = await fs.mkdtemp(path.join(sb.cfg, 'out-'));
    await fs.writeFile(path.join(dir, 'card-1-cover.png'), 'png');
    await fs.writeFile(path.join(dir, 'og.png'), 'og');
    const meta = {
      link: 'https://github.com/o/r',
      source: { repo: 'o/r' },
      brand: { accent: '#111111', bg: '#222222', mode: 'dark' as const },
      font: { family: 'Inter' },
    };
    const calls: Array<[string, string]> = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
      calls.push([init.method || 'GET', String(url)]);
      if (String(url).endsWith('/api/cardset/creations')) {
        return new Response(
          JSON.stringify({
            id: 'ffffffffffff',
            deleteToken: 'cdt_secret0000',
            uploads: {
              'card-1-cover.png': { url: 'https://store.example/up', fields: { a: '1' }, fileField: 'file' },
              'og.png': { url: 'https://store.example/up', fields: {} },
            },
            finalize: {
              method: 'POST',
              url: 'https://opendx.kusaldarshana.com/api/cardset/creations/ffffffffffff/finalize',
              headers: { authorization: 'Bearer cdt_secret0000' },
            },
          }),
          { status: 202 },
        );
      }
      if (String(url).startsWith('https://store.example')) return new Response('{}', { status: 200 });
      return new Response(
        JSON.stringify({
          id: 'ffffffffffff',
          url: 'https://opendx.kusaldarshana.com/cardset/creations/ffffffffffff',
          ogImage: 'https://x/og.png',
          files: {},
          deleteToken: 'cdt_secret0000',
        }),
        { status: 201 },
      );
    }) as typeof fetch;
    let rec;
    try {
      rec = await uploadCreation({ outDir: dir, names: ['card-1-cover.png', 'og.png'], meta, title: 'o/r' });
    } finally {
      globalThis.fetch = real;
    }
    assert.equal(calls.length, 4);
    assert.equal(rec.deleteToken, 'cdt_secret0000');
    assert.ok(
      !JSON.stringify(rec).includes('cdt_secret') && !JSON.stringify({ ...rec }).includes('cdt_secret'),
      'token is non-enumerable',
    );
    const reg = JSON.parse(await fs.readFile(path.join(sb.cfg, 'creations.json'), 'utf8')) as {
      creations: Record<string, { token: string }>;
    };
    assert.equal(reg.creations.ffffffffffff?.token, 'cdt_secret0000');
    const html = buildPage({
      meta: {
        ...meta,
        brand: { ...meta.brand, fg: '#fff', muted: '#999', line: '#333', onAccent: '#fff' },
        generatedAt: '2026-01-01T00:00:00Z',
      },
      name: 'n',
      title: 't',
      desc: 'd',
      cards: [{ file: 'card-1-cover.png', id: 'cover', label: 'c' }],
      og: 'og.png',
      videos: [],
      files: [],
      dest: 'https://example.com',
      ogUrl: rec.ogImage,
      cloud: rec,
    });
    assert.ok(!html.includes('cdt_'), 'index.html never carries the token');
    const indexSrc = await fs.readFile(path.resolve('src/index.ts'), 'utf8');
    assert.ok(!indexSrc.match(/snippet[^\n]*deleteToken/), 'snippet never references the token');
  } finally {
    await sb.done();
  }
});

test('upload: over-limit files are refused before anything is sent', async () => {
  const sb = await cloudSandbox();
  try {
    const dir = await fs.mkdtemp(path.join(sb.cfg, 'out-'));
    await fs.writeFile(path.join(dir, 'card-1-cover.png'), Buffer.alloc(5 * 1_048_576 + 1));
    const meta = {
      link: 'https://github.com/o/r',
      source: { repo: 'o/r' },
      brand: { accent: '#111111', bg: '#222222', mode: 'dark' as const },
      font: { family: 'Inter' },
    };
    await assert.rejects(
      () => buildManifest({ outDir: dir, names: ['card-1-cover.png'], meta, title: 't' }),
      e => e instanceof CloudError && /limit/.test(e.message),
    );
  } finally {
    await sb.done();
  }
});

test('page: shared chrome, text-safe links, fixed video boxes, link-preview keeps its ratio', () => {
  const meta = {
    kind: 'repo' as const,
    link: 'https://github.com/o/r',
    generatedAt: '2026-01-01T00:00:00Z',
    font: { family: 'Inter' },
    brand: {
      mode: 'dark' as const,
      bg: '#000000',
      fg: '#ffffff',
      muted: '#999999',
      line: '#222222',
      accent: '#3178c6',
      onAccent: '#ffffff',
    },
  };
  const html = buildPage({
    meta,
    name: 'r',
    title: 't',
    desc: 'd',
    cards: [{ file: 'card-1.png', id: 'cover', label: 'c' }],
    og: 'og.png',
    videos: [
      { file: 'reel.mp4', label: 'Reel', tall: true },
      { file: 'carousel.mp4', label: 'Carousel' },
    ],
    files: [],
    dest: 'https://github.com/o/r',
    ogUrl: 'og.png',
    links: [
      { label: 'Website', url: 'https://x.dev' },
      { label: '"><script>alert(1)</script>', url: 'https://e.com' },
    ],
  });
  assert.match(html, /class="top"/);
  assert.match(html, /class="foot"/);
  assert.match(html, /products\/cardset/);
  assert.match(html, /class="v916"/);
  assert.match(html, /class="v169"/);
  assert.match(html, /aspect-ratio:1200\/630/);
  assert.ok(!html.includes('<script>alert(1)'), 'link labels are escaped');
});

test('resolvePlaywrightCli: resolves playwright-core CLI safely under package exports', () => {
  const cliPath = resolvePlaywrightCli();
  assert.ok(cliPath.endsWith('cli.js'), cliPath);
  const version = execFileSync(process.execPath, [cliPath, '--version'], { encoding: 'utf8' }).trim();
  assert.match(version, /^Version \d+\.\d+/);
});

test('ensureContrast: serialized hex color strictly satisfies contrast floor after 8-bit quantization', () => {
  const cases: Array<[{ r: number; g: number; b: number }, { r: number; g: number; b: number }, number]> = [
    [{ r: 168, g: 176, b: 192 }, { r: 255, g: 255, b: 255 }, 4.5],
    [{ r: 120, g: 120, b: 125 }, { r: 255, g: 255, b: 255 }, 12],
    [{ r: 80, g: 90, b: 110 }, { r: 11, g: 13, b: 18 }, 4.5],
    [{ r: 255, g: 85, b: 0 }, { r: 255, g: 255, b: 255 }, 3.2],
  ];
  for (const [fg, bg, min] of cases) {
    const fixed = ensureContrast(fg, bg, min);
    const roundTripped = parseColor(toHex(fixed));
    assert.ok(roundTripped);
    assert.ok(
      contrast(roundTripped, bg) >= min,
      `hex ${toHex(fixed)} contrast ${contrast(roundTripped, bg)} < ${min}`,
    );
  }
});

test('defaultWrappedYear: uses the previous year during January only', () => {
  assert.equal(defaultWrappedYear(new Date(2026, 11, 31, 23, 59)), 2026);
  assert.equal(defaultWrappedYear(new Date(2027, 0, 1)), 2026);
  assert.equal(defaultWrappedYear(new Date(2027, 0, 2)), 2026);
  assert.equal(defaultWrappedYear(new Date(2027, 0, 31, 23, 59)), 2026);
  assert.equal(defaultWrappedYear(new Date(2027, 1, 1)), 2027);
  assert.equal(defaultWrappedYear(new Date(2027, 11, 31)), 2027);
});

test('resolveWrappedYear: January defaults to the completed year; explicit --year wins', () => {
  const completedYear = {
    weekly: [4, 3],
    weeklyStarts: [Date.parse('2026-12-20') / 1000, Date.parse('2026-12-27') / 1000],
  };
  const jan1 = new Date(2027, 0, 1);
  assert.equal(wrappedStats(completedYear, 2027), null);
  assert.equal(resolveWrappedYear(undefined, completedYear, jan1), 2026);
  assert.equal(wrappedStats(completedYear, 2026)?.commits, 7);
  assert.equal(resolveWrappedYear(2025, completedYear, jan1), 2025);
  assert.equal(resolveWrappedYear(undefined, completedYear, new Date(2027, 1, 1)), 2027);
});

test('resolveWrappedYear: January falls back to the current year for a brand-new repo', () => {
  const brandNew = {
    weekly: [5],
    weeklyStarts: [Date.parse('2027-01-03') / 1000],
  };
  const jan8 = new Date(2027, 0, 8);
  assert.equal(wrappedStats(brandNew, 2026), null);
  assert.equal(wrappedStats(brandNew, 2027)?.commits, 5);
  assert.equal(resolveWrappedYear(undefined, brandNew, jan8), 2027);
  assert.equal(resolveWrappedYear(2026, brandNew, jan8), 2026);
});

function wrappedRepo(weekly: number[], starts: string[]): RepoData {
  return {
    kind: 'repo',
    owner: 'o',
    name: 'demo',
    fullName: 'o/demo',
    url: 'https://github.com/o/demo',
    description: '',
    homepage: '',
    topics: [],
    stars: 0,
    forks: 0,
    watchers: 0,
    issues: 0,
    private: false,
    createdAt: '2026-01-01T00:00:00Z',
    pushedAt: '2026-12-01T00:00:00Z',
    license: null,
    archived: false,
    primaryLanguage: null,
    languages: [],
    contributors: null,
    commits: null,
    weekly,
    weeklyStarts: starts.map(s => Date.parse(s) / 1000),
    weeklySource: 'commit_activity',
    releases: [],
    avatar: null,
    avatarColor: null,
    avatarError: null,
    release: null,
    recentCommits: [],
  };
}

test('wrapped cards: cover says what the repo shipped, and a 1-week streak is singular', async () => {
  const brand = buildBrand({});
  const font = { stack: 'sans-serif', css: '', family: 'Inter', source: 'test' };
  const one = await wrappedCards({
    repo: wrappedRepo([4], ['2026-06-07']),
    brand,
    font,
    attribution: false,
    year: 2026,
  });
  const cover = one.cards.find(c => c.id === 'cover');
  const commits = one.cards.find(c => c.id === 'commits');
  assert.ok(cover);
  assert.ok(commits);
  assert.match(cover.bodyHtml, /what demo shipped\./);
  assert.doesNotMatch(cover.bodyHtml, /the year it shipped/);
  assert.equal(one.stats.streak, 1);
  assert.match(commits.bodyHtml, /1 week in a row/);
  assert.doesNotMatch(commits.bodyHtml, /1 weeks in a row/);

  const many = await wrappedCards({
    repo: wrappedRepo([2, 3], ['2026-06-07', '2026-06-14']),
    brand,
    font,
    attribution: false,
    year: 2026,
  });
  const manyCommits = many.cards.find(c => c.id === 'commits');
  assert.ok(manyCommits);
  assert.equal(many.stats.streak, 2);
  assert.match(manyCommits.bodyHtml, /2 weeks in a row/);
});

test('renderAll: isolates mixed viewports, preserves item order, and resets reused pages cleanly', async t => {
  if (!browserAvailable()) {
    t.skip('Chromium not available in test environment');
    return;
  }
  const mkHtml = (w: number, h: number, top: string, bot: string, label: string, delayMs = 0): string =>
    `<!doctype html><html><body style="margin:0;width:${w}px;height:${h}px;background:linear-gradient(180deg,${top} 0%,#111827 50%,${bot} 100%);display:flex;flex-direction:column;justify-content:space-between;padding:48px;box-sizing:border-box;color:#fff;font:700 56px sans-serif"><div>TOP-${label}</div><div id="mid">PENDING</div><div>BOT-${label}</div><script>window.__issues=[];setTimeout(()=>{document.getElementById('mid').textContent='READY-${label}';window.__ready=true;},${delayMs});</script></body></html>`;

  const items = [
    { id: 'c1', file: 'card-1.png', w: 1080, h: 1350, html: mkHtml(1080, 1350, '#ef4444', '#22c55e', '1', 80) },
    { id: 'c2', file: 'card-2.png', w: 1080, h: 1350, html: mkHtml(1080, 1350, '#3b82f6', '#eab308', '2', 40) },
    { id: 'og', file: 'og.png', w: 1200, h: 630, html: mkHtml(1200, 630, '#6366f1', '#ec4899', 'OG', 0) },
    { id: 'c3', file: 'card-3.png', w: 1080, h: 1350, html: mkHtml(1080, 1350, '#f97316', '#14b8a6', '3', 60) },
    { id: 'c4', file: 'card-4.png', w: 1080, h: 1350, html: mkHtml(1080, 1350, '#a855f7', '#06b6d4', '4', 90) },
    { id: 'c5', file: 'card-5.png', w: 1080, h: 1350, html: mkHtml(1080, 1350, '#ec4899', '#84cc16', '5', 50) },
  ];

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cs-render-'));
  const browser = await launch();
  try {
    const seqDir = path.join(dir, 'seq');
    const parDir = path.join(dir, 'par');
    const seq = await renderAll(browser, items, seqDir, { concurrency: 1 });
    const par = await renderAll(browser, items, parDir, { concurrency: 4 });

    // Order must match the original interleaved items array exactly.
    assert.deepEqual(
      par.map(r => r.id),
      items.map(i => i.id),
    );

    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      const seqBuf = await fs.readFile(seq[i]!.file);
      const parBuf = await fs.readFile(par[i]!.file);
      // Verify PNG IHDR dimensions match expected w x h.
      assert.equal(parBuf.readUInt32BE(16), it.w, `${it.file} width`);
      assert.equal(parBuf.readUInt32BE(20), it.h, `${it.file} height`);
      assert.equal(
        Buffer.compare(seqBuf, parBuf),
        0,
        `${it.file} rendered differently under concurrent pool (mixed-viewport or stale __ready regression)`,
      );
    }
  } finally {
    await browser.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
