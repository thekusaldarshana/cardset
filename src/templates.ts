import QRCode from 'qrcode';
import { hslToRgb, parseColor, rgbToHsl, toHex } from './color.js';
import type { Brand, CardDraft, CardPack, CardSpec, ResolvedFont, RepoData, SiteData } from './types.js';

const ESC_MAP: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, c => ESC_MAP[c] ?? c);

export const fmt = (n: number | null | undefined): string => {
  if (n == null) return '–';
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '')}k`;
  return String(n);
};

export const monthYear = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });

const ago = (iso: string, nowMs: number): string => {
  const d = (nowMs - Date.parse(iso)) / 86_400_000;
  if (d < 1) return 'today';
  if (d < 2) return 'yesterday';
  if (d < 30) return `${Math.floor(d)} days ago`;
  if (d < 365) return `${Math.floor(d / 30)} mo ago`;
  return `${(d / 365).toFixed(1).replace(/\.0$/, '')} yr ago`;
};

const ageDays = (iso: string, nowMs: number): number => (nowMs - Date.parse(iso)) / 86_400_000;
const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;
const humanAge = (iso: string, nowMs: number): string => {
  const d = ageDays(iso, nowMs);
  return d < 60
    ? plural(Math.max(1, Math.floor(d)), 'day')
    : d < 730
      ? plural(Math.floor(d / 30), 'month')
      : plural(Math.floor(d / 365), 'year');
};
const shortAge = (iso: string, nowMs: number): string => {
  const d = ageDays(iso, nowMs);
  return d < 2 ? 'today' : d < 60 ? `${Math.floor(d)}d` : d < 730 ? `${Math.floor(d / 30)}mo` : `${Math.floor(d / 365)}y`;
};

export const host = (u: string): string => {
  try {
    return new URL(u).host.replace(/^www\./, '');
  } catch {
    return u;
  }
};

function mdToLines(md: string | null | undefined, max = 5): string[] {
  const lines = String(md || '').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length && out.length < max; i++) {
    const cleaned = lines[i]!
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[*_`>]/g, '')
      .replace(/^#+\s*/, '')
      .replace(/^[-+•]\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (
      cleaned.length <= 6 ||
      /^(what'?s changed|full changelog|new contributors|release notes|changelog)/i.test(cleaned)
    ) {
      continue;
    }
    out.push(cleaned.length > 96 ? `${cleaned.slice(0, 93)}…` : cleaned);
  }
  return out;
}

const CSS = (b: Brand, font: string, W: number, H: number): string => `
:root{--bg:${b.bg};--fg:${b.fg};--muted:${b.muted};--accent:${b.accent};--accentText:${b.accentText};--onAccent:${b.onAccent};--surface:${b.surface};--line:${b.line};--font:${font}}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${W}px;height:${H}px;overflow:hidden}
body{background:var(--bg);color:var(--fg);font-family:var(--font);-webkit-font-smoothing:antialiased;position:relative}
.glow{position:absolute;inset:0;background:radial-gradient(900px 720px at 88% -8%,color-mix(in srgb,var(--accent) ${b.mode === 'dark' ? 40 : 30}%,transparent),transparent 62%),radial-gradient(760px 560px at -12% 112%,color-mix(in srgb,var(--accent) ${b.mode === 'dark' ? 24 : 18}%,transparent),transparent 62%)}
.grid{position:absolute;inset:0;background-image:linear-gradient(var(--line) 1px,transparent 1px),linear-gradient(90deg,var(--line) 1px,transparent 1px);background-size:64px 64px;-webkit-mask-image:radial-gradient(circle at 78% 18%,#000,transparent 68%);mask-image:radial-gradient(circle at 78% 18%,#000,transparent 68%);opacity:.55}
.card>*{flex:none}
.card{position:relative;z-index:2;width:${W}px;height:${H}px;padding:80px 80px 64px;display:flex;flex-direction:column}
.top{display:flex;align-items:center;justify-content:space-between;gap:24px;font-size:28px;color:var(--muted);font-weight:500}
.who{display:flex;align-items:center;gap:20px;min-width:0}
.who img{width:64px;height:64px;border-radius:16px;object-fit:cover;flex:none;background:var(--surface)}
.who span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.foot{margin-top:auto;padding-top:28px;display:flex;justify-content:space-between;align-items:center;font-size:24px;color:var(--muted);font-weight:500}
.foot b{color:var(--fg);font-weight:600}
.eyebrow{font-size:28px;letter-spacing:.16em;text-transform:uppercase;color:var(--accentText);font-weight:700}
.xl{font-weight:800;letter-spacing:-.035em;line-height:.98;overflow:hidden;word-break:break-word;padding-bottom:.16em}
.lede{font-size:42px;line-height:1.28;color:var(--muted);font-weight:500;display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden}
.pill{display:inline-flex;align-items:center;gap:10px;padding:12px 22px;border-radius:999px;background:var(--surface);border:2px solid var(--line);font-size:26px;font-weight:600;color:var(--fg)}
.pill i{width:14px;height:14px;border-radius:50%;background:var(--accent);display:block}
.pills{display:flex;flex-wrap:wrap;gap:14px}
.tile{background:var(--surface);border:2px solid var(--line);border-radius:36px;padding:40px 44px}
.big{font-size:132px;font-weight:800;letter-spacing:-.04em;line-height:1}
.lbl{font-size:28px;color:var(--muted);font-weight:600;margin-top:10px}
.frame{border-radius:22px;overflow:hidden;border:2px solid var(--line);background:var(--surface);box-shadow:0 40px 90px -30px color-mix(in srgb,var(--accent) 55%,transparent),0 20px 50px -20px rgba(0,0,0,.5)}
.frame .bar{height:46px;display:flex;align-items:center;gap:9px;padding:0 20px;background:var(--surface);border-bottom:2px solid var(--line)}
.frame .bar i{width:13px;height:13px;border-radius:50%;background:var(--line);display:block}
.frame .bar u{margin-left:18px;flex:1;height:26px;border-radius:13px;background:var(--bg);color:var(--muted);font-size:17px;line-height:26px;padding:0 16px;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.frame img{display:block;width:100%}
.btn{display:inline-block;background:var(--accent);color:var(--onAccent);font-weight:800;font-size:40px;padding:26px 48px;border-radius:24px}
.li{display:flex;gap:26px;align-items:flex-start;padding:26px 0;border-top:2px solid var(--line)}
.li:first-child{border-top:0}
.li .n{flex:none;width:58px;height:58px;border-radius:18px;background:var(--accent);color:var(--onAccent);font-weight:800;font-size:30px;display:grid;place-items:center;margin-top:2px}
.li .t{font-size:40px;line-height:1.22;font-weight:600;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3}
`;

const FIT_JS = `
window.__issues=[];
function fit(){document.querySelectorAll('[data-fit]').forEach(el=>{let fs=parseFloat(getComputedStyle(el).fontSize);const min=fs*(parseFloat(el.dataset.min)||.45);
 const mh=parseFloat(el.style.maxHeight)||0;
 const over=()=>{ if(el.scrollWidth>el.clientWidth+2)return true; if(!mh)return false;
   const keep=el.style.maxHeight; el.style.maxHeight='none'; const h=el.getBoundingClientRect().height; el.style.maxHeight=keep; return h>mh+1; };
 while(over()&&fs>min){fs-=2;el.style.fontSize=fs+'px'}
 if(over())window.__issues.push('text overflow: '+(el.textContent||'').slice(0,40));});}
(document.fonts?document.fonts.ready:Promise.resolve()).then(fit).then(()=>{window.__ready=true});
`;

export interface ShellParams {
  readonly W: number;
  readonly H: number;
  readonly brand: Brand;
  readonly font: ResolvedFont;
  readonly body: string;
  readonly page: number;
  readonly total: number;
  readonly left: string;
  readonly attribution: boolean;
}

export function shell({ W, H, brand, font, body, page, total, left, attribution }: ShellParams): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${font.css}</style><style>${CSS(brand, font.stack, W, H)}</style></head><body>
<div class="glow"></div><div class="grid"></div>
<div class="card">${body}
<div class="foot"><span>${left ? `<b>${esc(left)}</b>` : ''}</span><span>${attribution ? 'made with cardset · ' : ''}${page} / ${total}</span></div></div>
<script>${FIT_JS}</script></body></html>`;
}

export async function qrTile(url: string, size = 330): Promise<string> {
  const svg = await QRCode.toString(url, {
    type: 'svg',
    margin: 0,
    errorCorrectionLevel: 'M',
    color: { dark: '#0a0a0c', light: '#ffffff' },
  });
  const inner = svg.replace('<svg', `<svg width="${size}" height="${size}" style="display:block"`);
  return `<div style="background:#fff;padding:26px;border-radius:30px;display:inline-block;box-shadow:0 30px 70px -30px color-mix(in srgb,var(--accent) 60%,transparent)">${inner}</div>`;
}

const frame = (img: string, url: string, w = 920): string =>
  `<div class="frame" style="width:${w}px"><div class="bar"><i></i><i></i><i></i><u>${esc(host(url))}</u></div><img src="${img}" alt=""></div>`;

export const topRow = (avatar: string | null | undefined, label: string, right: string): string =>
  `<div class="top"><div class="who">${avatar ? `<img src="${avatar}" alt="">` : ''}<span>${esc(label)}</span></div><div>${esc(right || '')}</div></div>`;

// ---------- REPO PACK ----------
export interface RepoCardsParams {
  readonly repo: RepoData;
  readonly site: SiteData | null;
  readonly brand: Brand;
  readonly font: ResolvedFont;
  readonly note?: string | undefined;
  readonly attribution: boolean;
}

export async function repoCards({ repo, site, brand, font, note, attribution }: RepoCardsParams): Promise<CardPack> {
  const W = 1080;
  const H = 1350;
  const nowMs = Date.now();
  const cards: CardDraft[] = [];
  const topics = (repo.topics || []).slice(0, 5);
  const push = (id: string, bodyHtml: string, left?: string): void => {
    cards.push({ id, left: left ?? repo.fullName, bodyHtml });
  };

  // Rule: lead with the strongest TRUE number. Never headline a zero or a placeholder.
  const hasDesc = Boolean((repo.description || '').trim());
  const lede = hasDesc
    ? repo.description
    : `${repo.primaryLanguage ? `${repo.primaryLanguage} project` : 'Open source project'} by ${repo.owner}`;
  const hero =
    repo.stars >= 10
      ? { v: `★ ${fmt(repo.stars)}`, l: 'stars' }
      : repo.commits
        ? { v: fmt(repo.commits), l: 'commits' }
        : { v: shortAge(repo.createdAt, nowMs), l: 'old' };
  const shownTopics = topics.filter(t => t.length <= 20);
  push(
    'cover',
    `
    ${topRow(repo.avatar, repo.owner, repo.primaryLanguage || 'Open source')}
    <div class="eyebrow" style="margin-top:64px">${repo.archived ? 'Archived project' : 'Open source'}</div>
    <div class="xl" data-fit data-min=".4" style="font-size:168px;margin-top:28px;max-height:340px">${esc(repo.name)}</div>
    <div class="lede" data-fit style="margin-top:34px;-webkit-line-clamp:3;max-height:172px;font-size:44px">${esc(lede)}</div>
    ${shownTopics.length ? `<div class="pills" style="margin-top:40px;max-height:62px;overflow:hidden">${shownTopics.map(t => `<span class="pill">${esc(t)}</span>`).join('')}</div>` : ''}
    <div style="margin-top:auto;padding-top:20px;display:flex;align-items:baseline;gap:20px"><span class="big" style="color:var(--accentText);font-size:120px">${hero.v}</span><span style="font-size:34px;color:var(--muted);font-weight:600">${hero.l}</span></div>`,
  );

  const stats: Array<[string, string]> = [];
  if (repo.stars >= 10) stats.push(['Stars', fmt(repo.stars)]);
  if (repo.forks >= 3) stats.push(['Forks', fmt(repo.forks)]);
  if ((repo.contributors || 0) >= 2) stats.push(['Contributors', fmt(repo.contributors)]);
  if (repo.commits) stats.push(['Commits', fmt(repo.commits)]);
  if (repo.createdAt) stats.push(['Project age', shortAge(repo.createdAt, nowMs)]);
  if (stats.length < 4 && repo.pushedAt) stats.push(['Last push', shortAge(repo.pushedAt, nowMs)]);
  const shown = stats.slice(0, 4);
  push(
    'numbers',
    `
    ${topRow(repo.avatar, repo.fullName, '')}
    <div class="eyebrow" style="margin-top:96px">By the numbers</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:28px;margin-top:48px">${shown.map(([l, v], i) => `<div class="tile" style="${i === 0 ? 'background:var(--accent);border-color:var(--accent);color:var(--onAccent);' : ''}${shown.length % 2 && i === shown.length - 1 ? 'grid-column:span 2;' : ''}"><div class="big" data-fit style="max-height:150px;white-space:nowrap">${esc(v)}</div><div class="lbl" style="${i === 0 ? 'color:var(--onAccent);opacity:.8' : ''}">${l}</div></div>`).join('')}</div>
    <div style="margin-top:56px;font-size:38px;line-height:1.4;color:var(--muted);font-weight:500">${repo.createdAt ? `Started <b style="color:var(--fg)">${monthYear(repo.createdAt)}</b> · ${humanAge(repo.createdAt, nowMs)} in.<br>` : ''}${repo.pushedAt ? `Last push <b style="color:var(--fg)">${ago(repo.pushedAt, nowMs)}</b>.` : ''}</div>`,
  );

  if (repo.weekly && repo.weekly.length > 0) {
    const w = repo.weekly;
    let last12 = 0;
    let maxVal = 0;
    let peak = 0;
    const last12Start = Math.max(0, w.length - 12);
    for (let i = 0; i < w.length; i++) {
      const v = w[i]!;
      if (i >= last12Start) last12 += v;
      if (v > maxVal) {
        maxVal = v;
        peak = i;
      }
    }
    const max = Math.max(maxVal, 1);
    const bw = 920 / w.length;
    const bars = w
      .map((v, i) => {
        const h = Math.max(6, (v / max) * 380);
        return `<rect x="${(i * bw + 2).toFixed(1)}" y="${(400 - h).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="var(--accent)" opacity="${i === peak ? 1 : v === 0 ? 0.18 : 0.5}"/>`;
      })
      .join('');
    push(
      'momentum',
      `
      ${topRow(repo.avatar, repo.fullName, '')}
      <div class="eyebrow" style="margin-top:96px">Momentum</div>
      <div class="xl" data-fit style="font-size:128px;margin-top:34px;max-height:330px">${fmt(last12)} commits in the last 12 weeks</div>
      <svg viewBox="0 0 920 400" width="920" height="400" style="margin-top:70px">${bars}</svg>
      <div style="margin-top:22px;display:flex;justify-content:space-between;font-size:26px;color:var(--muted);font-weight:500"><span>52 weeks ago</span><span>this week</span></div>
      <div style="margin-top:34px;font-size:36px;color:var(--muted);font-weight:500">Busiest week: <b style="color:var(--fg)">${w[peak]} commits</b>, ${52 - peak - 1 === 0 ? 'this week' : `${52 - peak - 1} weeks ago`}.</div>
      <div style="margin-top:14px;font-size:24px;color:var(--muted);font-weight:500;opacity:.85">Merge commits not counted, same as GitHub Insights.</div>`,
    );
  }

  if (repo.languages && repo.languages.length > 0) {
    const parsedAccent = parseColor(brand.accent) ?? { r: 99, g: 102, b: 241 };
    const base = rgbToHsl(parsedAccent);
    const colors = repo.languages.map((_, i) =>
      toHex(
        hslToRgb({
          h: (base.h + i * 52) % 360,
          s: Math.min(0.8, Math.max(0.45, base.s)),
          l: brand.mode === 'dark' ? 0.6 : 0.48,
        }),
      ),
    );
    push(
      'stack',
      `
      ${topRow(repo.avatar, repo.fullName, '')}
      <div class="eyebrow" style="margin-top:96px">Built with</div>
      <div class="xl" data-fit style="font-size:150px;margin-top:34px;max-height:170px;white-space:nowrap">${esc(repo.languages[0]!.name)}</div>
      <div style="display:flex;height:56px;border-radius:28px;overflow:hidden;margin-top:64px;gap:4px">${repo.languages.map((l, i) => `<div style="width:${l.pct}%;min-width:10px;background:${colors[i]}"></div>`).join('')}</div>
      <div style="margin-top:50px;display:grid;gap:26px">${repo.languages.slice(0, 5).map((l, i) => `<div style="display:flex;align-items:center;gap:22px;font-size:40px;font-weight:600"><i style="width:26px;height:26px;border-radius:9px;background:${colors[i]};display:block"></i><span style="flex:1">${esc(l.name)}</span><span style="color:var(--muted)">${l.pct >= 1 ? l.pct.toFixed(l.pct >= 10 ? 0 : 1) : '<1'}%</span></div>`).join('')}</div>
      <div class="pills" style="margin-top:56px">${repo.license ? `<span class="pill">${esc(repo.license)} license</span>` : ''}</div>`,
    );
  }

  const lines = note ? [] : repo.release ? mdToLines(repo.release.body, 4) : [];
  if (note) {
    push(
      'whatsnew',
      `${topRow(repo.avatar, repo.fullName, '')}<div class="eyebrow" style="margin-top:96px">What's new</div>
      <div class="xl" data-fit data-min=".35" style="font-size:96px;line-height:1.08;letter-spacing:-.025em;margin-top:44px;max-height:760px">${esc(note)}</div>
      ${repo.release ? `<div class="pills" style="margin-top:auto"><span class="pill"><i></i>${esc(repo.release.tag)}</span></div>` : ''}`,
    );
  } else if (repo.release) {
    push(
      'whatsnew',
      `${topRow(repo.avatar, repo.fullName, '')}<div class="eyebrow" style="margin-top:96px">Latest release</div>
      <div class="xl" data-fit style="font-size:176px;margin-top:34px;max-height:190px;white-space:nowrap;color:var(--accentText)">${esc(repo.release.tag)}</div>
      <div style="font-size:34px;color:var(--muted);font-weight:600;margin-top:18px">${esc(ago(repo.release.at, nowMs))}</div>
      <div style="margin-top:44px">${lines.map((l, i) => `<div class="li"><div class="n">${i + 1}</div><div class="t">${esc(l)}</div></div>`).join('')}</div>`,
    );
  } else if (repo.recentCommits && repo.recentCommits.length > 0) {
    push(
      'whatsnew',
      `${topRow(repo.avatar, repo.fullName, '')}<div class="eyebrow" style="margin-top:96px">Latest commits</div>
      <div style="margin-top:36px">${repo.recentCommits.slice(0, 5).map((c, i) => `<div class="li"><div class="n">${i + 1}</div><div><div class="t">${esc(c.msg)}</div><div style="font-size:26px;color:var(--muted);margin-top:8px">${c.at ? ago(c.at, nowMs) : ''}</div></div></div>`).join('')}</div>`,
    );
  }

  if (site?.screenshot) {
    push(
      'live',
      `${topRow(repo.avatar, repo.fullName, '')}<div class="eyebrow" style="margin-top:96px">See it live</div>
      <div class="xl" data-fit style="font-size:104px;margin-top:34px;max-height:240px">${esc(site.siteName || host(site.finalUrl))}</div>
      <div style="margin-top:64px">${frame(site.screenshot, site.finalUrl)}</div>`,
    );
  }

  const hasProduct = Boolean(repo.homepage && /^https?:/.test(repo.homepage));
  const link = hasProduct ? repo.homepage : repo.url;
  cards.push({
    id: 'cta',
    left: repo.fullName,
    bodyHtml: `${topRow(repo.avatar, repo.fullName, '')}
    <div class="eyebrow" style="margin-top:96px">${hasProduct ? 'Go try it' : 'Go take a look'}</div>
    <div class="xl" data-fit style="font-size:150px;margin-top:34px;max-height:330px">${esc(repo.name)} ${hasProduct ? 'is live.' : 'is open.'}</div>
    <div style="margin-top:auto;display:flex;align-items:flex-end;justify-content:space-between;gap:40px">
      <div style="min-width:0"><div class="btn">${hasProduct ? 'Try it →' : '★ Star it'}</div>
        <div style="margin-top:34px;font-size:32px;color:var(--fg);font-weight:700;word-break:break-all">${esc(host(link))}${hasProduct ? '' : esc(new URL(link).pathname.replace(/\/$/, ''))}</div>
        ${hasProduct ? `<div style="margin-top:10px;font-size:28px;color:var(--muted);font-weight:500">or ★ ${esc(repo.fullName)} on GitHub</div>` : ''}</div>
      ${await qrTile(link)}
    </div>`,
  });

  const numbered: CardSpec[] = cards.map((c, i) => ({ ...c, page: i + 1, total: cards.length }));
  return {
    W,
    H,
    cards: numbered,
    link,
    kind: 'repo',
    shell: c => shell({ W, H, brand, font, body: c.bodyHtml, page: c.page, total: c.total, left: c.left, attribution }),
  };
}

// ---------- SITE PACK ----------
export interface SiteCardsParams {
  readonly site: SiteData;
  readonly brand: Brand;
  readonly font: ResolvedFont;
  readonly note?: string | undefined;
  readonly attribution: boolean;
}

export async function siteCards({ site, brand, font, note, attribution }: SiteCardsParams): Promise<CardPack> {
  const W = 1080;
  const H = 1350;
  const cards: CardDraft[] = [];
  const url = site.finalUrl;
  const name = site.siteName || host(url);
  const title = site.ogTitle || site.h1 || site.title || name;
  const desc = site.ogDescription || site.description || '';
  const icon = site.iconData;
  const push = (id: string, bodyHtml: string): void => {
    cards.push({ id, left: host(url), bodyHtml });
  };

  push(
    'cover',
    `${topRow(icon, name, name === host(url) ? '' : host(url))}
    <div class="xl" data-fit data-min=".38" style="font-size:116px;margin-top:56px;max-height:300px">${esc(title)}</div>
    ${desc ? `<div class="lede" data-fit style="margin-top:26px;-webkit-line-clamp:2;max-height:112px;font-size:36px">${esc(desc)}</div>` : ''}
    <div style="margin-top:auto;margin-bottom:12px;align-self:center">${frame(site.screenshot, url, 800)}</div>`,
  );

  if (desc || site.h1) {
    push(
      'pitch',
      `${topRow(icon, name, '')}<div class="eyebrow" style="margin-top:96px">The pitch</div>
    <div class="xl" data-fit data-min=".4" style="font-size:112px;margin-top:44px;line-height:1.05;max-height:620px">${esc(site.h1 && site.h1 !== title ? site.h1 : title)}</div>
    ${desc ? `<div class="lede" data-fit style="margin-top:56px;-webkit-line-clamp:6;max-height:420px;font-size:44px">${esc(desc)}</div>` : ''}`,
    );
  }

  const pts = [...new Set(site.h2s.filter(t => t.toLowerCase() !== title.toLowerCase()))].slice(0, 4);
  if (pts.length >= 2) {
    push(
      'points',
      `${topRow(icon, name, '')}<div class="eyebrow" style="margin-top:96px">What you get</div>
    <div style="margin-top:44px">${pts.map((t, i) => `<div class="li"><div class="n">${i + 1}</div><div class="t">${esc(t)}</div></div>`).join('')}</div>`,
    );
  }

  if (note) {
    push(
      'whatsnew',
      `${topRow(icon, name, '')}<div class="eyebrow" style="margin-top:96px">What's new</div>
    <div class="xl" data-fit data-min=".35" style="font-size:96px;line-height:1.08;letter-spacing:-.025em;margin-top:44px;max-height:780px">${esc(note)}</div>`,
    );
  } else {
    push(
      'look',
      `${topRow(icon, name, '')}<div class="eyebrow" style="margin-top:96px">The look</div>
    <div class="xl" data-fit style="font-size:104px;margin-top:34px;max-height:240px">Built in ${esc(brand.families.heading || 'their own')} type.</div>
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:20px;margin-top:70px">${(
      [
        ['Accent', brand.accent],
        ['Background', brand.bg],
        ['Text', brand.fg],
        ['Muted', brand.muted],
      ] as const
    )
      .map(
        ([l, c]) =>
          `<div><div style="height:190px;border-radius:28px;background:${c};border:2px solid var(--line)"></div><div style="margin-top:16px;font-size:27px;font-weight:700">${l}</div><div style="font-size:24px;color:var(--muted);font-weight:500;font-family:monospace">${c}</div></div>`,
      )
      .join('')}</div>
    <div style="margin-top:60px;font-size:34px;color:var(--muted);font-weight:500;line-height:1.4">Colours read straight from the live site: accent from its <b style="color:var(--fg)">${esc(brand.provenance.accent)}</b>.</div>`,
    );
  }

  cards.push({
    id: 'cta',
    left: host(url),
    bodyHtml: `${topRow(icon, name, '')}<div class="eyebrow" style="margin-top:96px">Check it out</div>
    <div class="xl" data-fit style="font-size:140px;margin-top:34px;max-height:330px">${esc(name)}</div>
    <div style="margin-top:auto;display:flex;align-items:flex-end;justify-content:space-between;gap:40px">
      <div style="min-width:0"><div class="btn">Visit →</div><div style="margin-top:34px;font-size:32px;color:var(--muted);font-weight:600;word-break:break-all">${esc(host(url))}</div></div>
      ${await qrTile(url)}</div>`,
  });

  const numbered: CardSpec[] = cards.map((c, i) => ({ ...c, page: i + 1, total: cards.length }));
  return {
    W,
    H,
    cards: numbered,
    link: url,
    kind: 'site',
    shell: c => shell({ W, H, brand, font, body: c.bodyHtml, page: c.page, total: c.total, left: c.left, attribution }),
  };
}

// ---------- OG CARD (1200x630, the one a link preview shows) ----------
export interface OgCardParams {
  readonly kind: 'repo' | 'site';
  readonly repo: RepoData | null;
  readonly site: SiteData | null;
  readonly brand: Brand;
  readonly font: ResolvedFont;
  readonly note?: string | undefined;
  readonly attribution: boolean;
}

export function ogCard({ kind, repo, site, brand, font, note, attribution }: OgCardParams): string {
  const W = 1200;
  const H = 630;
  const isRepo = kind === 'repo';
  const name = isRepo ? repo!.name : site!.siteName || host(site!.finalUrl);
  const sub = isRepo
    ? repo!.description || `${repo!.primaryLanguage || 'Open source'} project by ${repo!.owner}`
    : site!.ogDescription || site!.description || site!.h1 || '';
  const icon = isRepo ? repo!.avatar : site!.iconData;
  const chips = isRepo
    ? [
        repo!.stars >= 10 ? `★ ${fmt(repo!.stars)}` : repo!.commits ? `${fmt(repo!.commits)} commits` : null,
        repo!.primaryLanguage,
        repo!.release?.tag ?? null,
      ].filter((x): x is string => Boolean(x))
    : [host(site!.finalUrl)];
  const right =
    !isRepo && site?.screenshot
      ? `<div style="position:absolute;right:-90px;top:120px;width:640px;transform:rotate(-3deg)">${frame(site.screenshot, site.finalUrl, 640)}</div>`
      : '';
  const body = `<div style="padding:64px 70px;height:100%;position:relative;z-index:2;display:flex;flex-direction:column">
    <div class="who" style="font-size:28px;color:var(--muted);font-weight:600">${icon ? `<img src="${icon}" alt="">` : ''}<span>${esc(isRepo ? repo!.owner : host(site!.finalUrl))}</span></div>
    <div class="xl" data-fit data-min=".4" style="font-size:108px;margin-top:48px;max-height:130px;white-space:nowrap;max-width:${right ? 560 : 1000}px">${esc(name)}</div>
    <div class="lede" data-fit style="font-size:34px;margin-top:26px;-webkit-line-clamp:${right ? 4 : 3};max-height:${right ? 190 : 140}px;max-width:${right ? 520 : 900}px">${esc(note || sub)}</div>
    <div class="pills" style="margin-top:auto">${chips.map(c => `<span class="pill">${esc(c)}</span>`).join('')}</div>${right}</div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${font.css}</style><style>${CSS(brand, font.stack, W, H)}.who img{width:56px;height:56px;border-radius:14px}</style></head><body><div class="glow"></div><div class="grid"></div>${body}<div style="position:absolute;right:46px;bottom:34px;z-index:3;font-size:20px;color:var(--muted);font-weight:600">${attribution ? 'made with cardset' : ''}</div><script>${FIT_JS}</script></body></html>`;
}
