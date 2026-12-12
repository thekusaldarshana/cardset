import { execFileSync } from 'node:child_process';
import { toDataUrl } from './net.mjs';

export class RateLimitError extends Error {
  constructor(msg, resetAt) { super(msg); this.name = 'RateLimitError'; this.resetAt = resetAt; }
}

// Token lookup order: GITHUB_TOKEN, GH_TOKEN, then the GitHub CLI's own login (`gh auth token`), if installed.
// The token only ever goes to api.github.com, as a Bearer header.
let cachedToken;
export function githubToken() {
  if (cachedToken !== undefined) return cachedToken;
  cachedToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || null;
  if (!cachedToken) {
    try { cachedToken = execFileSync('gh', ['auth', 'token'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).toString().trim() || null; } catch { cachedToken = null; }
  }
  return cachedToken;
}

export function parseRepoRef(input) {
  const m = String(input).trim().match(/^(?:https?:\/\/(?:www\.)?github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[\/?#].*)?$/);
  return m ? { owner: m[1], name: m[2] } : null;
}

const API = 'https://api.github.com';
let lastRate = null;
// What GitHub last told us about our request budget: 60/h anonymous, 5,000/h with a token.
export const rateLimitInfo = () => lastRate;
export async function gh(path, { allow404 = false } = {}) {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'cardset/0.1', 'x-github-api-version': '2022-11-28' };
  const token = githubToken(); if (token) headers.authorization = `Bearer ${token}`;
  // A stalled connection must never freeze a run: every call gets a hard 12s limit.
  const res = await fetch(API + path, { headers, signal: AbortSignal.timeout(12_000) });
  const lim = res.headers.get('x-ratelimit-limit'); if (lim) lastRate = { limit: +lim, remaining: +res.headers.get('x-ratelimit-remaining'), authed: !!token };
  if (res.status === 404 && allow404) return { res, data: null };
  if (res.status === 403 || res.status === 429) {
    if (res.headers.get('x-ratelimit-remaining') === '0') {
      const reset = new Date(+res.headers.get('x-ratelimit-reset') * 1000).toISOString();
      throw new RateLimitError(`GitHub rate limit hit (resets ${reset}). Set GITHUB_TOKEN (or run \`gh auth login\`) to raise the limit from 60 to 5,000 requests an hour.`, reset);
    }
  }
  if (res.status === 404) throw new Error(`Repo not found (or private): ${path}`);
  if (!res.ok && res.status !== 202) throw new Error(`GitHub API ${res.status} for ${path}`);
  const data = res.status === 202 ? null : await res.json().catch(() => null);
  return { res, data };
}
const lastPage = res => {
  const m = (res.headers.get('link') || '').match(/[?&]page=(\d+)>; rel="last"/);
  return m ? +m[1] : null;
};

// Weekly non-merge commit counts for the last 52 weeks from /commits (max 10 pages x 100 = 1000 commits).
export async function weeklyFromCommits(base, now = new Date()) {
  const weekMs = 7 * 864e5;
  const startOfWeek = d => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - x.getUTCDay()); return x.getTime(); };
  const last = startOfWeek(now), first = last - 51 * weekMs;
  const counts = new Array(52).fill(0);
  let seen = 0;
  for (let page = 1; page <= 10; page++) {
    const { data } = await gh(`${base}/commits?per_page=100&page=${page}&since=${new Date(first).toISOString()}`);
    if (!Array.isArray(data) || !data.length) break;
    for (const c of data) {
      if ((c.parents || []).length > 1) continue;
      const at = Date.parse(c.commit?.author?.date || '');
      if (Number.isNaN(at)) continue;
      const i = Math.floor((startOfWeek(new Date(at)) - first) / weekMs);
      if (i >= 0 && i < 52) { counts[i]++; seen++; }
    }
    if (data.length < 100) break;
  }
  return { weekly: counts, weeklyStarts: counts.map((_, i) => (first + i * weekMs) / 1000), seen };
}

export async function extractRepo(browser, input) {
  const ref = parseRepoRef(input);
  if (!ref) throw new Error(`Not a GitHub repo reference: ${input}`);
  const base = `/repos/${ref.owner}/${ref.name}`;
  const { data: repo } = await gh(base);
  const [langs, contribs, commitsHead, release, recent, relList] = await Promise.all([
    gh(`${base}/languages`).then(r => r.data).catch(() => ({})),
    gh(`${base}/contributors?per_page=1&anon=1`).catch(() => null),
    gh(`${base}/commits?per_page=1`).catch(() => null),
    gh(`${base}/releases/latest`, { allow404: true }).then(r => r.data).catch(() => null),
    gh(`${base}/commits?per_page=6`).then(r => r.data).catch(() => []),
    gh(`${base}/releases?per_page=100`).then(r => r.data).catch(() => []),
  ]);
  // commit_activity is computed lazily by GitHub: 202 first, data later. Rate-limit errors must surface, never be swallowed.
  let weekly = null, weeklyStarts = null, weeklySource = null;
  for (let i = 0; i < 6 && !weekly; i++) {
    const r = await gh(`${base}/stats/commit_activity`).catch(e => { if (e instanceof RateLimitError) throw e; return null; });
    if (r?.data && Array.isArray(r.data) && r.data.length) { weekly = r.data.map(w => w.total); weeklyStarts = r.data.map(w => w.week); weeklySource = 'commit_activity'; }
    else if (i < 5) await new Promise(r => setTimeout(r, 2000));
  }
  // Fallback: count this year's commits ourselves from the commits API (same definition: no merges, author date, weeks start Sunday UTC).
  if (!weekly) {
    const fb = await weeklyFromCommits(base).catch(e => { if (e instanceof RateLimitError) throw e; return null; });
    if (fb) { weekly = fb.weekly; weeklyStarts = fb.weeklyStarts; weeklySource = 'commits-api'; }
  }
  const contributorCount = contribs ? (lastPage(contribs.res) ?? (Array.isArray(contribs.data) ? contribs.data.length : null)) : null;
  const commitCount = commitsHead ? (lastPage(commitsHead.res) ?? (Array.isArray(commitsHead.data) ? commitsHead.data.length : null)) : null;

  let avatar = null, avatarColor = null, avatarError = null;
  for (let i = 0; i < 3 && !avatar; i++) {
    try {
      avatar = await toDataUrl(`${repo.owner.avatar_url}${repo.owner.avatar_url.includes('?') ? '&' : '?'}s=240`);
      avatarColor = await dominantColor(browser, avatar);
    } catch (e) { avatar = null; avatarError = e.message; await new Promise(r => setTimeout(r, 700 * (i + 1))); }
  }

  const total = Object.values(langs || {}).reduce((a, b) => a + b, 0) || 1;
  const languages = Object.entries(langs || {}).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, bytes]) => ({ name, pct: bytes / total * 100 }));
  return {
    kind: 'repo', owner: ref.owner, name: ref.name, fullName: repo.full_name, url: repo.html_url,
    description: repo.description || '', homepage: repo.homepage || '', topics: repo.topics || [],
    stars: repo.stargazers_count, forks: repo.forks_count, watchers: repo.subscribers_count, issues: repo.open_issues_count,
    private: !!repo.private, createdAt: repo.created_at, pushedAt: repo.pushed_at, license: repo.license?.spdx_id || null, archived: repo.archived,
    primaryLanguage: repo.language, languages, contributors: contributorCount, commits: commitCount,
    weekly, weeklyStarts, weeklySource, releases: (Array.isArray(relList) ? relList : []).filter(r => !r.draft && r.published_at).map(r => ({ tag: r.tag_name, at: r.published_at, pre: r.prerelease })), avatar, avatarColor, avatarError,
    release: release ? { tag: release.tag_name, name: release.name, body: release.body || '', at: release.published_at } : null,
    recentCommits: (recent || []).map(c => ({ msg: (c.commit?.message || '').split('\n')[0].slice(0, 90), at: c.commit?.author?.date })),
  };
}

// Dominant *saturated* colour of an image, via a throwaway canvas (bytes were fetched in Node, so no CORS taint).
async function dominantColor(browser, dataUrl) {
  const page = await browser.newPage();
  try {
    await page.setContent('<canvas id=c></canvas>');
    return await page.evaluate(async src => {
      const img = new Image(); img.src = src; await img.decode();
      const c = document.getElementById('c'); c.width = c.height = 64;
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 64, 64);
      const d = x.getImageData(0, 0, 64, 64).data; const buckets = new Map();
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 200) continue;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b); const sat = mx === 0 ? 0 : (mx - mn) / mx;
        const key = [r >> 4, g >> 4, b >> 4].join(',');
        const e = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0, sat };
        e.n++; e.r += r; e.g += g; e.b += b; buckets.set(key, e);
      }
      let best = null, bestScore = 0;
      for (const e of buckets.values()) {
        const r = e.r / e.n, g = e.g / e.n, b = e.b / e.n; const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const sat = mx === 0 ? 0 : (mx - mn) / mx; const val = mx / 255;
        if (sat < 0.25 || val < 0.25) continue;
        const score = e.n * (0.4 + sat);
        if (score > bestScore) { bestScore = score; best = { r, g, b }; }
      }
      return best;
    }, dataUrl);
  } finally { await page.close(); }
}

// The signed-in user (from GITHUB_TOKEN / GH_TOKEN / `gh auth token`), or null when there is no usable login.
export async function viewer() {
  if (!githubToken()) return null;
  try { const { data } = await gh('/user'); return data?.login ? { login: data.login, name: data.name || null } : null; }
  catch (e) { if (e instanceof RateLimitError) throw e; return null; }
}

// Repositories the signed-in user can read: their own, collaborations and organisations (private ones included),
// most recently pushed first. Capped at 5 pages (500 repos); anything beyond that can still be typed by hand.
export async function listMyRepos({ query = '', limit = 500 } = {}) {
  if (!githubToken()) return [];
  const out = [];
  for (let page = 1; page <= 5 && out.length < limit; page++) {
    const { data } = await gh(`/user/repos?per_page=100&page=${page}&sort=pushed&affiliation=owner,collaborator,organization_member`);
    if (!Array.isArray(data) || !data.length) break;
    for (const r of data) out.push({ fullName: r.full_name, description: r.description || '', private: !!r.private, fork: !!r.fork, archived: !!r.archived, stars: r.stargazers_count, pushedAt: r.pushed_at });
    if (data.length < 100) break;
  }
  const q = query.trim().toLowerCase();
  return (q ? out.filter(r => r.fullName.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)) : out).slice(0, limit);
}
