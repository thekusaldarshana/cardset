import { shell, qrTile, topRow, esc, fmt, host } from './templates.mjs';

// Year-in-review stats from GitHub's weekly commit_activity (non-merge commits, author date, weeks start Sunday UTC).
// A week counts toward `year` when its Sunday start falls in that year. Everything here is derived, never invented.
export function wrappedStats(repo, year) {
  if (!repo.weekly?.length || !repo.weeklyStarts) return null;
  const weeks = repo.weekly.map((n, i) => ({ n, at: new Date(repo.weeklyStarts[i] * 1000) })).filter(w => w.at.getUTCFullYear() === year);
  // Weeks before the repo's first commit are not 'inactive weeks', they are before the project existed.
  while (weeks.length && weeks[0].n === 0) weeks.shift();
  if (!weeks.length) return null;
  const commits = weeks.reduce((a, w) => a + w.n, 0);
  const active = weeks.filter(w => w.n > 0).length;
  let streak = 0, cur = 0;
  for (const w of weeks) { cur = w.n > 0 ? cur + 1 : 0; streak = Math.max(streak, cur); }
  const peak = weeks.reduce((b, w) => (w.n > b.n ? w : b), weeks[0]);
  const rel = (repo.releases || []).filter(r => new Date(r.at).getUTCFullYear() === year);
  return { year, weeks, commits, active, streak, peak, releases: rel.length, lastRelease: rel[0]?.tag || null };
}

export async function wrappedCards({ repo, brand, font, attribution, year }) {
  const st = wrappedStats(repo, year);
  if (!st) throw new Error(`No ${year} commit statistics for ${repo.fullName} (only the last 52 weeks are available, and this repo has no commits in ${year} within them).`);
  const W = 1080, H = 1350, cards = [];
  const push = (id, bodyHtml) => cards.push({ id, left: repo.fullName, bodyHtml });
  const day = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

  push('cover', `${topRow(repo.avatar, repo.owner, 'Year in review')}
    <div class="eyebrow" style="margin-top:64px">${esc(repo.name)}</div>
    <div class="xl" style="font-size:380px;margin-top:20px;color:var(--accentText);letter-spacing:-.06em">${year}</div>
    <div class="xl" data-fit data-min=".4" style="font-size:96px;margin-top:10px;max-height:240px;line-height:1.05">${esc(repo.name)}, the year it shipped.</div>
    <div class="lede" style="margin-top:auto;font-size:36px">Swipe → real numbers from GitHub, nothing invented.</div>`);

  push('commits', `${topRow(repo.avatar, repo.fullName, '')}<div class="eyebrow" style="margin-top:96px">Shipped</div>
    <div class="xl" data-fit style="font-size:300px;margin-top:20px;max-height:330px;white-space:nowrap;color:var(--accentText)">${fmt(st.commits)}</div>
    <div class="xl" style="font-size:84px;margin-top:6px">commits in ${year}</div>
    <div style="margin-top:56px;font-size:38px;line-height:1.45;color:var(--muted);font-weight:500">Active in <b style="color:var(--fg)">${st.active} of ${st.weeks.length}</b> weeks.<br>Longest run: <b style="color:var(--fg)">${st.streak} weeks in a row</b>.</div>
    <div style="margin-top:auto;font-size:24px;color:var(--muted);opacity:.85">Merge commits not counted, same as GitHub Insights. Weeks starting in ${year}.</div>`);

  const max = Math.max(...st.weeks.map(w => w.n), 1), bw = 920 / st.weeks.length;
  const bars = st.weeks.map((w, i) => { const h = Math.max(6, w.n / max * 380); const pk = w === st.peak; return `<rect x="${(i * bw + 2).toFixed(1)}" y="${(400 - h).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="var(--accent)" opacity="${pk ? 1 : w.n === 0 ? .18 : .5}"/>`; }).join('');
  push('rhythm', `${topRow(repo.avatar, repo.fullName, '')}<div class="eyebrow" style="margin-top:96px">Your rhythm</div>
    <div class="xl" data-fit style="font-size:120px;margin-top:34px;max-height:260px">Biggest week: ${st.peak.n} commits</div>
    <svg viewBox="0 0 920 400" width="920" height="400" style="margin-top:60px">${bars}</svg>
    <div style="margin-top:22px;display:flex;justify-content:space-between;font-size:26px;color:var(--muted);font-weight:500"><span>${day(st.weeks[0].at)}</span><span>${day(st.weeks[st.weeks.length - 1].at)}</span></div>
    <div style="margin-top:34px;font-size:36px;color:var(--muted);font-weight:500">The tall bar: week of <b style="color:var(--fg)">${day(st.peak.at)}</b>.</div>`);

  const tiles = [];
  if (repo.stars >= 10) tiles.push(['Stars', fmt(repo.stars)]);
  if (st.releases) tiles.push(['Releases in ' + year, String(st.releases)]);
  if ((repo.contributors || 0) >= 2) tiles.push(['Contributors', fmt(repo.contributors)]);
  if (repo.forks >= 3) tiles.push(['Forks', fmt(repo.forks)]);
  if (tiles.length >= 2) push('reach', `${topRow(repo.avatar, repo.fullName, '')}<div class="eyebrow" style="margin-top:96px">Where it landed</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:28px;margin-top:48px">${tiles.slice(0, 4).map(([l, v], i) => `<div class="tile" style="${i === 0 ? 'background:var(--accent);border-color:var(--accent);color:var(--onAccent);' : ''}${tiles.length % 2 && i === tiles.length - 1 ? 'grid-column:span 2;' : ''}"><div class="big" data-fit style="max-height:150px;white-space:nowrap">${esc(v)}</div><div class="lbl" style="${i === 0 ? 'color:var(--onAccent);opacity:.8' : ''}">${esc(l)}</div></div>`).join('')}</div>
    ${st.lastRelease ? `<div style="margin-top:56px;font-size:38px;color:var(--muted);font-weight:500">Latest release <b style="color:var(--fg)">${esc(st.lastRelease)}</b></div>` : ''}
    <div style="margin-top:auto;font-size:24px;color:var(--muted);opacity:.85">Stars, forks and contributors are totals as of today.</div>`);

  if (repo.primaryLanguage) push('stack', `${topRow(repo.avatar, repo.fullName, '')}<div class="eyebrow" style="margin-top:96px">Written mostly in</div>
    <div class="xl" data-fit style="font-size:190px;margin-top:34px;max-height:220px;white-space:nowrap;color:var(--accentText)">${esc(repo.primaryLanguage)}</div>
    <div style="margin-top:56px;display:grid;gap:22px">${repo.languages.slice(0, 4).map(l => `<div style="display:flex;font-size:40px;font-weight:600"><span style="flex:1">${esc(l.name)}</span><span style="color:var(--muted)">${l.pct >= 1 ? l.pct.toFixed(l.pct >= 10 ? 0 : 1) : '<1'}%</span></div>`).join('')}</div>`);

  const link = repo.homepage && /^https?:/.test(repo.homepage) ? repo.homepage : repo.url;
  cards.push({ id: 'cta', left: repo.fullName, bodyHtml: `${topRow(repo.avatar, repo.fullName, '')}
    <div class="eyebrow" style="margin-top:96px">On to ${year + 1}</div>
    <div class="xl" data-fit style="font-size:140px;margin-top:34px;max-height:330px">${esc(repo.name)}</div>
    <div style="margin-top:auto;display:flex;align-items:flex-end;justify-content:space-between;gap:40px">
      <div style="min-width:0"><div class="btn">Follow along →</div><div style="margin-top:34px;font-size:32px;font-weight:700;word-break:break-all">${esc(host(link))}</div></div>${await qrTile(link)}</div>` });
  return { W, H, cards: cards.map((c, i) => ({ ...c, page: i + 1, total: cards.length })), link, kind: 'wrapped', stats: st, shell: c => shell({ W, H, brand, font, body: c.bodyHtml, page: c.page, total: c.total, left: c.left, attribution }) };
}
