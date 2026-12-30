import { esc, fmt, host, qrTile, shell, topRow } from './templates.js';
import type {
  Brand,
  CardDraft,
  CardSpec,
  RepoData,
  RepoReleaseSummary,
  ResolvedFont,
  WrappedCardPack,
  WrappedStats,
  WrappedWeek,
} from './types.js';

export interface WrappedStatsInput {
  readonly weekly?: readonly number[] | null | undefined;
  readonly weeklyStarts?: readonly number[] | null | undefined;
  readonly releases?: readonly Pick<RepoReleaseSummary, 'tag' | 'at'>[] | undefined;
}

/**
 * Year-in-review stats from GitHub's weekly commit_activity (non-merge commits, author date, weeks start Sunday UTC).
 * A week counts toward `year` when its Sunday start falls in that year. Everything here is derived, never invented.
 * Computed in a single O(N) pass without repeated array shifts.
 */
export function wrappedStats(repo: WrappedStatsInput, year: number): WrappedStats | null {
  if (!repo.weekly?.length || !repo.weeklyStarts) return null;

  const weeks: WrappedWeek[] = [];
  let started = false;
  let commits = 0;
  let active = 0;
  let streak = 0;
  let cur = 0;
  let peak: WrappedWeek | null = null;

  const len = Math.min(repo.weekly.length, repo.weeklyStarts.length);
  for (let i = 0; i < len; i++) {
    const startSec = repo.weeklyStarts[i]!;
    const at = new Date(startSec * 1000);
    if (at.getUTCFullYear() !== year) continue;
    const n = repo.weekly[i]!;
    // Weeks before the repo's first commit are not 'inactive weeks', they are before the project existed.
    if (!started) {
      if (n === 0) continue;
      started = true;
    }
    const w: WrappedWeek = { n, at };
    weeks.push(w);
    commits += n;
    if (n > 0) {
      active++;
      cur++;
      if (cur > streak) streak = cur;
    } else {
      cur = 0;
    }
    if (!peak || n > peak.n) peak = w;
  }

  if (!peak || weeks.length === 0) return null;

  let releaseCount = 0;
  let lastRelease: string | null = null;
  if (repo.releases) {
    for (let i = 0; i < repo.releases.length; i++) {
      const r = repo.releases[i]!;
      if (new Date(r.at).getUTCFullYear() === year) {
        if (lastRelease === null) lastRelease = r.tag;
        releaseCount++;
      }
    }
  }

  return { year, weeks, commits, active, streak, peak, releases: releaseCount, lastRelease };
}

export interface WrappedCardsParams {
  readonly repo: RepoData;
  readonly brand: Brand;
  readonly font: ResolvedFont;
  readonly attribution: boolean;
  readonly year: number;
}

export async function wrappedCards({
  repo,
  brand,
  font,
  attribution,
  year,
}: WrappedCardsParams): Promise<WrappedCardPack> {
  const st = wrappedStats(repo, year);
  if (!st) {
    throw new Error(
      `No ${year} commit statistics for ${repo.fullName} (only the last 52 weeks are available, and this repo has no commits in ${year} within them).`,
    );
  }
  const W = 1080;
  const H = 1350;
  const cards: CardDraft[] = [];
  const push = (id: string, bodyHtml: string): void => {
    cards.push({ id, left: repo.fullName, bodyHtml });
  };
  const day = (d: Date): string => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

  push(
    'cover',
    `${topRow(repo.avatar, repo.owner, 'Year in review')}
    <div class="eyebrow" style="margin-top:64px">${esc(repo.name)}</div>
    <div class="xl" style="font-size:380px;margin-top:20px;color:var(--accentText);letter-spacing:-.06em">${year}</div>
    <div class="xl" data-fit data-min=".4" style="font-size:96px;margin-top:10px;max-height:240px;line-height:1.05">what ${esc(repo.name)} shipped.</div>
    <div class="lede" style="margin-top:auto;font-size:36px">Swipe → real numbers from GitHub, nothing invented.</div>`,
  );

  push(
    'commits',
    `${topRow(repo.avatar, repo.fullName, '')}<div class="eyebrow" style="margin-top:96px">Shipped</div>
    <div class="xl" data-fit style="font-size:300px;margin-top:20px;max-height:330px;white-space:nowrap;color:var(--accentText)">${fmt(st.commits)}</div>
    <div class="xl" style="font-size:84px;margin-top:6px">commits in ${year}</div>
    <div style="margin-top:56px;font-size:38px;line-height:1.45;color:var(--muted);font-weight:500">Active in <b style="color:var(--fg)">${st.active} of ${st.weeks.length}</b> weeks.<br>Longest run: <b style="color:var(--fg)">${st.streak} ${st.streak === 1 ? 'week' : 'weeks'} in a row</b>.</div>
    <div style="margin-top:auto;font-size:24px;color:var(--muted);opacity:.85">Merge commits not counted, same as GitHub Insights. Weeks starting in ${year}.</div>`,
  );

  const max = Math.max(st.peak.n, 1);
  const bw = 920 / st.weeks.length;
  const bars = st.weeks
    .map((w, i) => {
      const h = Math.max(6, (w.n / max) * 380);
      const pk = w === st.peak;
      return `<rect x="${(i * bw + 2).toFixed(1)}" y="${(400 - h).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="var(--accent)" opacity="${pk ? 1 : w.n === 0 ? 0.18 : 0.5}"/>`;
    })
    .join('');
  push(
    'rhythm',
    `${topRow(repo.avatar, repo.fullName, '')}<div class="eyebrow" style="margin-top:96px">Your rhythm</div>
    <div class="xl" data-fit style="font-size:120px;margin-top:34px;max-height:260px">Biggest week: ${st.peak.n} commits</div>
    <svg viewBox="0 0 920 400" width="920" height="400" style="margin-top:60px">${bars}</svg>
    <div style="margin-top:22px;display:flex;justify-content:space-between;font-size:26px;color:var(--muted);font-weight:500"><span>${day(st.weeks[0]!.at)}</span><span>${day(st.weeks[st.weeks.length - 1]!.at)}</span></div>
    <div style="margin-top:34px;font-size:36px;color:var(--muted);font-weight:500">The tall bar: week of <b style="color:var(--fg)">${day(st.peak.at)}</b>.</div>`,
  );

  const tiles: Array<[string, string]> = [];
  if (repo.stars >= 10) tiles.push(['Stars', fmt(repo.stars)]);
  if (st.releases) tiles.push([`Releases in ${year}`, String(st.releases)]);
  if ((repo.contributors || 0) >= 2) tiles.push(['Contributors', fmt(repo.contributors)]);
  if (repo.forks >= 3) tiles.push(['Forks', fmt(repo.forks)]);
  if (tiles.length >= 2) {
    const shownTiles = tiles.slice(0, 4);
    push(
      'reach',
      `${topRow(repo.avatar, repo.fullName, '')}<div class="eyebrow" style="margin-top:96px">Where it landed</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:28px;margin-top:48px">${shownTiles.map(([l, v], i) => `<div class="tile" style="${i === 0 ? 'background:var(--accent);border-color:var(--accent);color:var(--onAccent);' : ''}${shownTiles.length % 2 && i === shownTiles.length - 1 ? 'grid-column:span 2;' : ''}"><div class="big" data-fit style="max-height:150px;white-space:nowrap">${esc(v)}</div><div class="lbl" style="${i === 0 ? 'color:var(--onAccent);opacity:.8' : ''}">${esc(l)}</div></div>`).join('')}</div>
    ${st.lastRelease ? `<div style="margin-top:56px;font-size:38px;color:var(--muted);font-weight:500">Latest release <b style="color:var(--fg)">${esc(st.lastRelease)}</b></div>` : ''}
    <div style="margin-top:auto;font-size:24px;color:var(--muted);opacity:.85">Stars, forks and contributors are totals as of today.</div>`,
    );
  }

  if (repo.primaryLanguage) {
    push(
      'stack',
      `${topRow(repo.avatar, repo.fullName, '')}<div class="eyebrow" style="margin-top:96px">Written mostly in</div>
    <div class="xl" data-fit style="font-size:190px;margin-top:34px;max-height:220px;white-space:nowrap;color:var(--accentText)">${esc(repo.primaryLanguage)}</div>
    <div style="margin-top:56px;display:grid;gap:22px">${repo.languages.slice(0, 4).map(l => `<div style="display:flex;font-size:40px;font-weight:600"><span style="flex:1">${esc(l.name)}</span><span style="color:var(--muted)">${l.pct >= 1 ? l.pct.toFixed(l.pct >= 10 ? 0 : 1) : '<1'}%</span></div>`).join('')}</div>`,
    );
  }

  const link = repo.homepage && /^https?:/.test(repo.homepage) ? repo.homepage : repo.url;
  cards.push({
    id: 'cta',
    left: repo.fullName,
    bodyHtml: `${topRow(repo.avatar, repo.fullName, '')}
    <div class="eyebrow" style="margin-top:96px">On to ${year + 1}</div>
    <div class="xl" data-fit style="font-size:140px;margin-top:34px;max-height:330px">${esc(repo.name)}</div>
    <div style="margin-top:auto;display:flex;align-items:flex-end;justify-content:space-between;gap:40px">
      <div style="min-width:0"><div class="btn">Follow along →</div><div style="margin-top:34px;font-size:32px;font-weight:700;word-break:break-all">${esc(host(link))}</div></div>${await qrTile(link)}</div>`,
  });

  const numbered: CardSpec[] = cards.map((c, i) => ({ ...c, page: i + 1, total: cards.length }));
  return {
    W,
    H,
    cards: numbered,
    link,
    kind: 'wrapped',
    stats: st,
    shell: c => shell({ W, H, brand, font, body: c.bodyHtml, page: c.page, total: c.total, left: c.left, attribution }),
  };
}
