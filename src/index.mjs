import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch } from './browser.mjs';
import { extractSite } from './extract-site.mjs';
import { extractRepo, parseRepoRef } from './extract-repo.mjs';
import { buildBrand, resolveFont } from './brand.mjs';
import { wrappedCards } from './wrapped.mjs';
import { repoCards, siteCards, ogCard, esc } from './templates.mjs';
import { makeReel } from './reel.mjs';
import { renderAll } from './render.mjs';

async function classify(input) {
  const s = String(input).trim();
  try {
    const st = await fs.stat(s);
    if (st.isDirectory()) {
      const remote = execFileSync('git', ['-C', s, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
      const ref = parseRepoRef(remote.replace(/^git@github\.com:/, 'https://github.com/'));
      if (!ref) throw new Error(`Local repo's origin is not on GitHub: ${remote}`);
      return { type: 'repo', value: `${ref.owner}/${ref.name}` };
    }
  } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e; }
  if (/^https?:\/\/(www\.)?github\.com\//i.test(s) || (!/^https?:/i.test(s) && parseRepoRef(s))) {
    const ref = parseRepoRef(s); if (ref) return { type: 'repo', value: `${ref.owner}/${ref.name}` };
  }
  return { type: 'site', value: /^https?:\/\//i.test(s) ? s : `https://${s}` };
}

export async function generate(input, { out, note, brandOverride = {}, allowLocal = false, attribution = true, baseUrl, browser: given, mode = 'pack', reel = false, seed, year = new Date().getFullYear(), share = true, onStep = () => {} } = {}) {
  const t0 = Date.now(); const timings = {}; const lap = k => { timings[k] = Date.now() - t0; };
  // onStep(id, 'start' | 'done', detail): lets a UI show progress without the engine knowing about any UI.
  const step = async (id, fn, detail = r => undefined) => { onStep(id, 'start'); try { const r = await fn(); onStep(id, 'done', detail(r)); return r; } catch (e) { onStep(id, 'fail', e.message); throw e; } };
  const browser = given || await step('browser', () => launch());
  const notes = [];
  try {
    const kind = await classify(input);
    let repo = null, site = null;
    if (kind.type === 'repo') {
      repo = await step('repo', () => extractRepo(browser, kind.value), r => ({ name: r.fullName, stars: r.stars, language: r.primaryLanguage, weeklySource: r.weeklySource })); lap('repo');
      if (repo.homepage && /^https?:\/\//i.test(repo.homepage)) {
        try { site = await step('site', () => extractSite(browser, repo.homepage, { allowLocal }), () => ({ url: repo.homepage })); lap('homepage'); }
        catch (e) { notes.push(`Homepage skipped (${repo.homepage}): ${e.message}`); }
      }
    } else { site = await step('site', () => extractSite(browser, kind.value, { allowLocal }), () => ({ url: kind.value })); lap('site'); }

    if (repo && !repo.avatar) notes.push(`Owner avatar unavailable (${repo.avatarError || 'unknown'}); cards render without it.`);
    if (site?.partial) notes.push('Site was slow to load; extracted from a partially loaded page.');
    const { brand, font } = await step('brand', async () => { const b = buildBrand({ site, repo, override: brandOverride }); return { brand: b, font: await resolveFont(browser, b.families.heading) }; }, r => ({ accent: r.brand.accent, mode: r.brand.mode, font: r.font.family })); lap('brand');
    const pack = mode === 'wrapped' ? (repo ? await wrappedCards({ repo, brand, font, attribution, year }) : (() => { throw new Error('wrapped mode needs a GitHub repo (or a local clone of one) for now.'); })()) : repo ? await repoCards({ repo, site, brand, font, note, attribution }) : await siteCards({ site, brand, font, note, attribution });
    const og0 = mode === 'wrapped' ? note || `${year} in review: ${pack.stats.commits} commits, ${pack.stats.active} active weeks.` : note;
    const items = pack.cards.map(c => ({ id: c.id, file: `card-${c.page}-${c.id}.png`, w: pack.W, h: pack.H, html: pack.shell(c) }));
    if (share) items.push({ id: 'og', file: 'og.png', w: 1200, h: 630, html: ogCard({ kind: pack.kind === 'wrapped' ? 'repo' : pack.kind, repo, site, brand, font, note: og0, attribution }) });
    const rendered = await step('render', () => renderAll(browser, items, out), r => ({ count: r.length })); lap('render');

    let reelInfo = null;
    if (reel) { try { reelInfo = await step('reel', async () => makeReel({ files: rendered.filter(r => r.id !== 'og').map(r => r.file), out: path.join(out, 'reel.mp4'), seed: seed || String(input), bg: brand.bg }), r => ({ transitions: r.transitions })); } catch (e) { notes.push('Reel skipped: ' + e.message); } }
    const issues = rendered.flatMap(r => r.issues.map(i => `${r.id}: ${i}`));
    const meta = {
      input, kind: pack.kind, link: pack.link, generatedAt: new Date().toISOString(),
      brand, font: { family: font.family, source: font.source },
      source: repo ? { repo: repo.fullName, stars: repo.stars, forks: repo.forks, contributors: repo.contributors, commits: repo.commits, homepage: repo.homepage || null, weekly: repo.weekly } : { url: site.finalUrl, status: site.status, h1: site.h1, ogTitle: site.ogTitle },
      cards: rendered.map(r => ({ id: r.id, file: path.basename(r.file), w: r.w, h: r.h })),
      definitions: repo ? {
        commits: 'Total commits on the default branch, merge commits INCLUDED (from the GitHub commits API).',
        weeklyCommits: 'Per-week commits EXCLUDING merge commits, bucketed by author date, weeks start Sunday UTC (GitHub commit_activity; verified against raw git).',
        contributors: 'GitHub contributor count including anonymous (email-only) contributors.',
      } : undefined,
      reel: reelInfo, issues, notes: [...notes, ...brand.notes], timingsMs: timings,
    };
    if (share) {
      const base = baseUrl ? baseUrl.replace(/\/?$/, '/') : null;
      if (!base) meta.notes.push('No --base-url given: share.html uses a relative og:image, which link-preview crawlers will NOT resolve. Re-run with --base-url https://where-you-host-it/');
      const ogUrl = base ? `${base}og.png` : 'og.png';
      await fs.writeFile(path.join(out, 'snippet.html'),
  `<!-- Option A: paste into the <head> of YOUR OWN page (tap on the preview then goes straight to your site, no middleman).
       Upload og.png first. Tapping a link preview opens the URL that was POSTED; the image only decorates it. -->
  <meta property="og:image" content="${esc(ogUrl.startsWith('http') ? ogUrl : 'https://YOUR-SITE/og.png')}">
  <meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:image" content="${esc(ogUrl.startsWith('http') ? ogUrl : 'https://YOUR-SITE/og.png')}">
  `);
      await fs.writeFile(path.join(out, 'share.html'), shareHtml({ meta, rendered, ogUrl, base, repo, site, note }));
    }
    await fs.writeFile(path.join(out, 'pack.html'), galleryHtml(meta, rendered));
    await fs.writeFile(path.join(out, 'cardset.json'), JSON.stringify(meta, null, 2));
    return { ...meta, outDir: out, files: rendered.map(r => r.file) };
  } finally { if (!given) await browser.close(); }
}

function galleryHtml(meta, rendered) {
  const cards = rendered.filter(r => r.id !== 'og');
  return `<!doctype html><meta charset="utf-8"><title>cardset · ${esc(meta.input)}</title><style>
body{font:15px system-ui;background:#0b0b0d;color:#eee;margin:0;padding:32px}h1{font-size:20px;margin:0 0 4px}p{color:#999;margin:4px 0 20px}
.row{display:flex;gap:16px;overflow-x:auto;padding-bottom:16px}.row img{height:560px;border-radius:12px;flex:none}
img.og{width:600px;border-radius:12px;margin:8px 0 18px}code,pre{background:#17171a;padding:12px;border-radius:8px;display:block;color:#bbb;overflow:auto}</style>
<h1>${esc(meta.input)}</h1><p>${esc(meta.kind)} · accent ${esc(meta.brand.accent)} (${esc(meta.brand.provenance.accent)}) · font: ${esc(meta.font.source)} · ${meta.issues.length} layout issues</p>
<div class="row">${cards.map(c => `<img src="${esc(path.basename(c.file))}" alt="${esc(c.id)}">`).join('')}</div>
<h1>Link preview image (og.png)</h1><img class="og" src="og.png"><pre>${esc(`<meta property="og:image" content="https://YOUR-SITE/og.png">\n<meta name="twitter:card" content="summary_large_image">`)}</pre>`;
}

// A static, script-free page: the card pack as a swipeable strip, one big button to the destination, and the
// Open Graph tags so that posting THIS page's URL shows og.png as the preview. The destination is baked in at generation
// time (no server, no redirect parameter), so there is nothing here for a scammer to abuse.
function shareHtml({ meta, rendered, ogUrl, base, repo, site, note }) {
  const name = repo ? repo.name : (site.siteName || new URL(site.finalUrl).host);
  const title = repo ? `${repo.name}${repo.description ? ' — ' + repo.description : ''}` : (site.ogTitle || site.h1 || site.title || name);
  const desc = note || (repo ? (repo.description || `${repo.fullName} on GitHub`) : (site.ogDescription || site.description || ''));
  const b = meta.brand, cards = rendered.filter(r => r.id !== 'og');
  const dest = meta.link;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${esc(title).slice(0, 120)}</title>
<meta name="description" content="${esc(desc).slice(0, 200)}">
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title).slice(0, 120)}"><meta property="og:description" content="${esc(desc).slice(0, 200)}">
<meta property="og:image" content="${esc(ogUrl)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
${base ? `<meta property="og:url" content="${esc(base)}share.html"><link rel="canonical" href="${esc(base)}share.html">` : ''}
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title).slice(0, 70)}"><meta name="twitter:description" content="${esc(desc).slice(0, 200)}"><meta name="twitter:image" content="${esc(ogUrl)}">
<style>
:root{color-scheme:${b.mode}}*{box-sizing:border-box}body{margin:0;background:${b.bg};color:${b.fg};font:16px/1.5 ${meta.font.family ? `"${esc(meta.font.family)}",` : ''}system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;min-height:100vh;padding:32px 0 48px}
h1{font-size:clamp(28px,5vw,44px);margin:0 24px 8px;text-align:center;letter-spacing:-.02em}p{margin:0 24px 28px;color:${b.muted};text-align:center;max-width:620px}
.strip{display:flex;gap:16px;overflow-x:auto;scroll-snap-type:x mandatory;width:100%;padding:8px 24px 20px}.strip img{flex:none;width:min(78vw,380px);aspect-ratio:4/5;border-radius:16px;scroll-snap-align:center;border:1px solid ${b.line}}
.go{margin-top:20px;display:inline-block;background:${b.accent};color:${b.onAccent};font-weight:800;font-size:20px;padding:18px 36px;border-radius:16px;text-decoration:none}
small{margin-top:20px;color:${b.muted}}</style></head><body>
<h1>${esc(name)}</h1><p>${esc(desc).slice(0, 220)}</p>
<div class="strip">${cards.map(c => `<img src="${esc(path.basename(c.file))}" alt="${esc(c.id)} card" loading="lazy">`).join('')}</div>
<a class="go" href="${esc(dest)}" rel="noopener">Open ${esc(name)} →</a><small>${esc(new URL(dest).host)}</small></body></html>`;
}
