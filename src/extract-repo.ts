import { execFileSync } from 'node:child_process';
import type { Browser } from 'playwright-core';
import { toDataUrl } from './net.js';
import type { ListedRepo, RateLimitInfo, RepoData, RepoRef, RgbColor, ViewerInfo } from './types.js';
import { getErrorMessage } from './utils.js';
import { VERSION } from './version.js';

export class RateLimitError extends Error {
  readonly resetAt: string;

  constructor(msg: string, resetAt: string) {
    super(msg);
    this.name = 'RateLimitError';
    this.resetAt = resetAt;
  }
}

// Token lookup order: GITHUB_TOKEN, GH_TOKEN, then the GitHub CLI's own login (`gh auth token`), if installed.
// The token only ever goes to api.github.com, as a Bearer header.
let cachedToken: string | null | undefined;

export function githubToken(): string | null {
  if (cachedToken !== undefined) return cachedToken;
  cachedToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || null;
  if (!cachedToken) {
    try {
      cachedToken =
        execFileSync('gh', ['auth', 'token'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 })
          .toString()
          .trim() || null;
    } catch {
      cachedToken = null;
    }
  }
  return cachedToken;
}

export function resetGithubTokenCache(): void {
  cachedToken = undefined;
}

export function parseRepoRef(input: string): RepoRef | null {
  const m = /^(?:https?:\/\/(?:www\.)?github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#].*)?$/.exec(
    String(input).trim(),
  );
  return m && m[1] && m[2] ? { owner: m[1], name: m[2] } : null;
}

const API = 'https://api.github.com';
let lastRate: RateLimitInfo | null = null;

// What GitHub last told us about our request budget: 60/h anonymous, 5,000/h with a token.
export const rateLimitInfo = (): RateLimitInfo | null => lastRate;

export interface GhOptions {
  readonly allow404?: boolean | undefined;
}

export interface GhResult<T = unknown> {
  readonly res: Response;
  readonly data: T;
}

export async function gh<T = unknown>(apiPath: string, { allow404 = false }: GhOptions = {}): Promise<GhResult<T>> {
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'user-agent': `cardset/${VERSION}`,
    'x-github-api-version': '2022-11-28',
  };
  const token = githubToken();
  if (token) headers.authorization = `Bearer ${token}`;

  // A stalled connection must never freeze a run: every call gets a hard 12s limit.
  const res = await fetch(API + apiPath, { headers, signal: AbortSignal.timeout(12_000) });
  const lim = res.headers.get('x-ratelimit-limit');
  if (lim) {
    lastRate = {
      limit: Number(lim),
      remaining: Number(res.headers.get('x-ratelimit-remaining')),
      authed: Boolean(token),
    };
  }
  if (res.status === 404 && allow404) {
    await res.body?.cancel().catch(() => {});
    return { res, data: null as T };
  }
  if (res.status === 403 || res.status === 429) {
    if (res.headers.get('x-ratelimit-remaining') === '0') {
      await res.body?.cancel().catch(() => {});
      const reset = new Date(Number(res.headers.get('x-ratelimit-reset')) * 1000).toISOString();
      throw new RateLimitError(
        `GitHub rate limit hit (resets ${reset}). Set GITHUB_TOKEN (or run \`gh auth login\`) to raise the limit from 60 to 5,000 requests an hour.`,
        reset,
      );
    }
  }
  if (res.status === 404) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`Repo not found (or private): ${apiPath}`);
  }
  if (!res.ok && res.status !== 202) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`GitHub API ${res.status} for ${apiPath}`);
  }
  if (res.status === 202) {
    await res.body?.cancel().catch(() => {});
    return { res, data: null as T };
  }
  const data = (await res.json().catch(() => null)) as T;
  return { res, data };
}

function lastPage(res: Response): number | null {
  const m = /[?&]page=(\d+)>; rel="last"/.exec(res.headers.get('link') || '');
  return m && m[1] ? Number(m[1]) : null;
}

interface GhCommitItem {
  readonly parents?: readonly unknown[];
  readonly commit?: {
    readonly message?: string;
    readonly author?: { readonly date?: string };
  };
}

interface GhRepoResponse {
  readonly full_name: string;
  readonly html_url: string;
  readonly description: string | null;
  readonly homepage: string | null;
  readonly topics?: string[];
  readonly stargazers_count: number;
  readonly forks_count: number;
  readonly subscribers_count: number;
  readonly open_issues_count: number;
  readonly private: boolean;
  readonly created_at: string;
  readonly pushed_at: string;
  readonly license?: { readonly spdx_id?: string | null } | null;
  readonly archived: boolean;
  readonly language: string | null;
  readonly owner: { readonly avatar_url: string };
}

interface GhReleaseResponse {
  readonly tag_name: string;
  readonly name: string | null;
  readonly body: string | null;
  readonly published_at: string | null;
  readonly draft?: boolean;
  readonly prerelease?: boolean;
}

interface GhCommitActivityWeek {
  readonly total: number;
  readonly week: number;
}

interface GhUserResponse {
  readonly login?: string;
  readonly name?: string | null;
}

interface GhListedRepoResponse {
  readonly full_name: string;
  readonly description: string | null;
  readonly private: boolean;
  readonly fork: boolean;
  readonly archived: boolean;
  readonly stargazers_count: number;
  readonly pushed_at: string | null;
}

export interface WeeklyCommitsResult {
  readonly weekly: number[];
  readonly weeklyStarts: number[];
  readonly seen: number;
}

// Weekly non-merge commit counts for the last 52 weeks from /commits (max 10 pages x 100 = 1000 commits).
export async function weeklyFromCommits(base: string, now: Date = new Date()): Promise<WeeklyCommitsResult> {
  const weekMs = 7 * 86_400_000;
  const startOfUtcDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const last = startOfUtcDay - now.getUTCDay() * 86_400_000;
  const first = last - 51 * weekMs;
  const sinceIso = new Date(first).toISOString();

  const counts = new Array<number>(52).fill(0);
  let seen = 0;

  for (let page = 1; page <= 10; page++) {
    const { data } = await gh<GhCommitItem[]>(`${base}/commits?per_page=100&page=${page}&since=${sinceIso}`);
    if (!Array.isArray(data) || data.length === 0) break;
    for (let j = 0; j < data.length; j++) {
      const c = data[j]!;
      if (c.parents && c.parents.length > 1) continue;
      const at = Date.parse(c.commit?.author?.date || '');
      if (Number.isNaN(at)) continue;
      // Since `first` is Sunday 00:00:00 UTC, integer floor division maps any timestamp directly to its Sunday-UTC week index.
      const idx = Math.floor((at - first) / weekMs);
      if (idx >= 0 && idx < 52) {
        counts[idx]!++;
        seen++;
      }
    }
    if (data.length < 100) break;
  }

  const weeklyStarts = new Array<number>(52);
  for (let i = 0; i < 52; i++) weeklyStarts[i] = (first + i * weekMs) / 1000;
  return { weekly: counts, weeklyStarts, seen };
}

interface AvatarResult {
  readonly avatar: string | null;
  readonly avatarColor: RgbColor | null;
  readonly avatarError: string | null;
}

async function fetchAvatar(browser: Browser, avatarUrl: string): Promise<AvatarResult> {
  let avatarError: string | null = null;
  const url = `${avatarUrl}${avatarUrl.includes('?') ? '&' : '?'}s=240`;
  for (let i = 0; i < 3; i++) {
    try {
      const avatar = await toDataUrl(url);
      const avatarColor = await dominantColor(browser, avatar);
      return { avatar, avatarColor, avatarError: null };
    } catch (e) {
      avatarError = getErrorMessage(e);
      await new Promise<void>(r => setTimeout(r, 700 * (i + 1)));
    }
  }
  return { avatar: null, avatarColor: null, avatarError };
}

async function fetchWeeklyStats(
  base: string,
): Promise<{
  readonly weekly: number[] | null;
  readonly weeklyStarts: number[] | null;
  readonly weeklySource: 'commit_activity' | 'commits-api' | null;
}> {
  // commit_activity is computed lazily by GitHub: 202 first, data later. Rate-limit errors must surface, never be swallowed.
  for (let i = 0; i < 6; i++) {
    const r = await gh<GhCommitActivityWeek[] | null>(`${base}/stats/commit_activity`).catch(e => {
      if (e instanceof RateLimitError) throw e;
      return null;
    });
    if (r?.data && Array.isArray(r.data) && r.data.length > 0) {
      return {
        weekly: r.data.map(w => w.total),
        weeklyStarts: r.data.map(w => w.week),
        weeklySource: 'commit_activity',
      };
    }
    if (i < 5) await new Promise<void>(resolve => setTimeout(resolve, 2000));
  }

  // Fallback: count this year's commits ourselves from the commits API (same definition: no merges, author date, weeks start Sunday UTC).
  const fb = await weeklyFromCommits(base).catch(e => {
    if (e instanceof RateLimitError) throw e;
    return null;
  });
  if (fb) {
    return { weekly: fb.weekly, weeklyStarts: fb.weeklyStarts, weeklySource: 'commits-api' };
  }
  return { weekly: null, weeklyStarts: null, weeklySource: null };
}

export async function extractRepo(browser: Browser, input: string): Promise<RepoData> {
  const ref = parseRepoRef(input);
  if (!ref) throw new Error(`Not a GitHub repo reference: ${input}`);
  const base = `/repos/${ref.owner}/${ref.name}`;
  const { data: repo } = await gh<GhRepoResponse>(base);

  // Run metadata endpoints, weekly stats polling, and avatar colour extraction concurrently.
  const [langs, contribs, commitsHead, release, recent, relList, weeklyRes, avatarRes] = await Promise.all([
    gh<Record<string, number>>(`${base}/languages`).then(r => r.data).catch(() => ({} as Record<string, number>)),
    gh<unknown[]>(`${base}/contributors?per_page=1&anon=1`).catch(() => null),
    gh<unknown[]>(`${base}/commits?per_page=1`).catch(() => null),
    gh<GhReleaseResponse | null>(`${base}/releases/latest`, { allow404: true }).then(r => r.data).catch(() => null),
    gh<GhCommitItem[]>(`${base}/commits?per_page=6`).then(r => r.data).catch(() => [] as GhCommitItem[]),
    gh<GhReleaseResponse[]>(`${base}/releases?per_page=100`).then(r => r.data).catch(() => [] as GhReleaseResponse[]),
    fetchWeeklyStats(base),
    fetchAvatar(browser, repo.owner.avatar_url),
  ]);

  const contributorCount = contribs
    ? (lastPage(contribs.res) ?? (Array.isArray(contribs.data) ? contribs.data.length : null))
    : null;
  const commitCount = commitsHead
    ? (lastPage(commitsHead.res) ?? (Array.isArray(commitsHead.data) ? commitsHead.data.length : null))
    : null;

  const langEntries = Object.entries(langs || {});
  let total = 0;
  for (let i = 0; i < langEntries.length; i++) total += langEntries[i]![1];
  if (total === 0) total = 1;
  const languages = langEntries
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, bytes]) => ({ name, pct: (bytes / total) * 100 }));

  return {
    kind: 'repo',
    owner: ref.owner,
    name: ref.name,
    fullName: repo.full_name,
    url: repo.html_url,
    description: repo.description || '',
    homepage: repo.homepage || '',
    topics: repo.topics || [],
    stars: repo.stargazers_count,
    forks: repo.forks_count,
    watchers: repo.subscribers_count,
    issues: repo.open_issues_count,
    private: Boolean(repo.private),
    createdAt: repo.created_at,
    pushedAt: repo.pushed_at,
    license: repo.license?.spdx_id || null,
    archived: Boolean(repo.archived),
    primaryLanguage: repo.language,
    languages,
    contributors: contributorCount,
    commits: commitCount,
    weekly: weeklyRes.weekly,
    weeklyStarts: weeklyRes.weeklyStarts,
    weeklySource: weeklyRes.weeklySource,
    releases: (Array.isArray(relList) ? relList : [])
      .filter((r): r is GhReleaseResponse & { published_at: string } => !r.draft && Boolean(r.published_at))
      .map(r => ({ tag: r.tag_name, at: r.published_at, pre: Boolean(r.prerelease) })),
    avatar: avatarRes.avatar,
    avatarColor: avatarRes.avatarColor,
    avatarError: avatarRes.avatarError,
    release:
      release && release.published_at
        ? { tag: release.tag_name, name: release.name, body: release.body || '', at: release.published_at }
        : null,
    recentCommits: (Array.isArray(recent) ? recent : []).map(c => ({
      msg: (c.commit?.message || '').split('\n')[0]!.slice(0, 90),
      at: c.commit?.author?.date,
    })),
  };
}

// Dominant *saturated* colour of an image, via a throwaway canvas (bytes were fetched in Node, so no CORS taint).
// Uses fixed-size 4096-bucket TypedArrays (16x16x16 RGB quantization) for zero heap allocations in the pixel loop.
async function dominantColor(browser: Browser, dataUrl: string): Promise<RgbColor | null> {
  const page = await browser.newPage();
  try {
    await page.setContent('<canvas id=c></canvas>');
    return await page.evaluate(async (src: string): Promise<RgbColor | null> => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.getElementById('c') as HTMLCanvasElement;
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, 64, 64);
      const d = ctx.getImageData(0, 0, 64, 64).data;

      const counts = new Uint32Array(4096);
      const sumR = new Uint32Array(4096);
      const sumG = new Uint32Array(4096);
      const sumB = new Uint32Array(4096);

      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3]! < 200) continue;
        const r = d[i]!;
        const g = d[i + 1]!;
        const b = d[i + 2]!;
        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        counts[key] = counts[key]! + 1;
        sumR[key] = sumR[key]! + r;
        sumG[key] = sumG[key]! + g;
        sumB[key] = sumB[key]! + b;
      }

      let best: RgbColor | null = null;
      let bestScore = 0;
      for (let key = 0; key < 4096; key++) {
        const n = counts[key]!;
        if (n === 0) continue;
        const r = sumR[key]! / n;
        const g = sumG[key]! / n;
        const b = sumB[key]! / n;
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        const sat = mx === 0 ? 0 : (mx - mn) / mx;
        const val = mx / 255;
        if (sat < 0.25 || val < 0.25) continue;
        const score = n * (0.4 + sat);
        if (score > bestScore) {
          bestScore = score;
          best = { r, g, b };
        }
      }
      return best;
    }, dataUrl);
  } finally {
    await page.close();
  }
}

// The signed-in user (from GITHUB_TOKEN / GH_TOKEN / `gh auth token`), or null when there is no usable login.
export async function viewer(): Promise<ViewerInfo | null> {
  if (!githubToken()) return null;
  try {
    const { data } = await gh<GhUserResponse | null>('/user');
    return data?.login ? { login: data.login, name: data.name || null } : null;
  } catch (e) {
    if (e instanceof RateLimitError) throw e;
    return null;
  }
}

export interface ListMyReposOptions {
  readonly query?: string | undefined;
  readonly limit?: number | undefined;
}

// Repositories the signed-in user can read: their own, collaborations and organisations (private ones included),
// most recently pushed first. Capped at 5 pages (500 repos); anything beyond that can still be typed by hand.
export async function listMyRepos({ query = '', limit = 500 }: ListMyReposOptions = {}): Promise<ListedRepo[]> {
  if (!githubToken()) return [];
  const q = query.trim().toLowerCase();
  const out: ListedRepo[] = [];
  for (let page = 1; page <= 5 && out.length < limit; page++) {
    const { data } = await gh<GhListedRepoResponse[]>(
      `/user/repos?per_page=100&page=${page}&sort=pushed&affiliation=owner,collaborator,organization_member`,
    );
    if (!Array.isArray(data) || data.length === 0) break;
    for (let i = 0; i < data.length && out.length < limit; i++) {
      const r = data[i]!;
      const desc = r.description || '';
      if (q && !r.full_name.toLowerCase().includes(q) && !desc.toLowerCase().includes(q)) continue;
      out.push({
        fullName: r.full_name,
        description: desc,
        private: Boolean(r.private),
        fork: Boolean(r.fork),
        archived: Boolean(r.archived),
        stars: r.stargazers_count,
        pushedAt: r.pushed_at,
      });
    }
    if (data.length < 100) break;
  }
  return out;
}
