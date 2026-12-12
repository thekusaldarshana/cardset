import { assertPublicUrl, toDataUrl } from './net.mjs';

// In-page collector. Runs inside the target site's page; returns plain JSON.
function collectInPage() {
  const probe = document.createElement('canvas'); probe.width = probe.height = 1;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  // Normalise ANY css color (hex, hsl, oklch, lab, color-mix...) to rgb by letting the browser paint it.
  const toRGB = v => {
    try {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#010203'; ctx.fillStyle = v;
      if (ctx.fillStyle === '#010203' && !/^#010203$/i.test(String(v).trim())) return null;
      ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data;
      return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
    } catch { return null; }
  };
  const visible = el => {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && r.top < 2500 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.1;
  };
  const effBg = el => {
    for (let n = el; n; n = n.parentElement) {
      const c = toRGB(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0.9) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  const abs = h => { try { return new URL(h, location.href).href; } catch { return null; } };
  const meta = (k) => document.querySelector(`meta[property="${k}"],meta[name="${k}"]`)?.content?.trim() || null;
  const clean = (t, n = 140) => (t || '').replace(/\s+/g, ' ').trim().slice(0, n);

  const cands = [];
  const add = (color, w, src) => { if (color && color.a > 0.5) cands.push({ c: { r: color.r, g: color.g, b: color.b }, w, src }); };

  // 1) buttons / CTAs: the strongest signal of "the" brand colour
  const btnSel = 'button,a[class*=btn],a[class*=button],a[class*=cta],[role=button],input[type=submit]';
  let nb = 0;
  for (const el of document.querySelectorAll(btnSel)) {
    if (nb >= 8 || !visible(el)) continue;
    const r = el.getBoundingClientRect(); if (r.width * r.height < 1200) continue;
    const bg = toRGB(getComputedStyle(el).backgroundColor); if (bg && bg.a > 0.6) { add(bg, 3, 'button'); nb++; }
  }
  // 2) links
  let nl = 0;
  for (const el of document.querySelectorAll('a')) {
    if (nl >= 40 || !visible(el)) continue;
    add(toRGB(getComputedStyle(el).color), 0.5, 'link'); nl++;
  }
  // 3) headings
  for (const el of [...document.querySelectorAll('h1,h2')].slice(0, 6)) if (visible(el)) add(toRGB(getComputedStyle(el).color), 0.6, 'heading');
  // 4) CSS custom properties named like brand tokens
  const names = new Set();
  for (const sh of document.styleSheets) {
    let rules; try { rules = sh.cssRules; } catch { continue; }
    for (const rule of rules || []) {
      if (!rule.style || !/^(:root|html|body|:host)\b/.test(rule.selectorText || '')) continue;
      for (const p of rule.style) if (p.startsWith('--')) names.add(p);
    }
  }
  const root = getComputedStyle(document.documentElement);
  const tokens = {};
  for (const n of [...names].slice(0, 400)) {
    const raw = root.getPropertyValue(n).trim(); if (!raw) continue;
    let v = raw; if (/^\d+(\.\d+)?\s+\d+(\.\d+)?%\s+\d+(\.\d+)?%$/.test(raw)) v = `hsl(${raw})`; // shadcn-style channels
    if (!/^(#|rgb|hsl|oklch|oklab|lab|lch|color\()/i.test(v)) continue;
    const c = toRGB(v); if (!c) continue;
    if (/primary|brand|accent/i.test(n)) { add(c, 3, 'token:' + n); tokens[n] = v; }
    else if (/(^--(color-)?(main|theme|highlight))/i.test(n)) { add(c, 2, 'token:' + n); tokens[n] = v; }
  }
  // 4b) full-width bars near the top (e.g. Hacker News' orange header is a table cell, not a button)
  for (const el of document.querySelectorAll('header,nav,td[bgcolor],tr[bgcolor],table[bgcolor],[class*=header],[class*=navbar],[class*=banner]')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect(); if (r.top > 140 || r.width < 720 || r.height < 20 || r.height > 160) continue;
    const bg = toRGB(getComputedStyle(el).backgroundColor); if (bg && bg.a > 0.8) add(bg, 2.5, 'bar');
  }
  // 5) declared theme colour
  const tc = meta('theme-color'); const tcc = tc && toRGB(tc); if (tcc) add(tcc, 4, 'theme-color');

  const h1 = document.querySelector('h1');
  const fam = el => (getComputedStyle(el).fontFamily.split(',')[0] || '').replace(/["']/g, '').trim();
  const loaded = [...new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/["']/g, '')))];

  const icons = [...document.querySelectorAll('link[rel*="icon"]')].map(l => ({
    href: abs(l.getAttribute('href')), rel: l.rel, sizes: l.sizes?.value || '', type: l.type || ''
  })).filter(i => i.href);

  const bodyEl = document.body || document.documentElement;
  // The page's real background is often on a wrapper div, not <body>. Ask the browser what is actually painted at
  // several points along the edges and take the most common answer.
  // 11 points, all below the top ~200px (banners/nav bars lie about the page background).
  const probes = [[8, 260], [8, 450], [8, 640], [8, 880], [1432, 260], [1432, 450], [1432, 640], [1432, 880], [360, 884], [720, 884], [1080, 884]];
  const seen = new Map();
  for (const [x, y] of probes) { const el = document.elementFromPoint(x, y); if (!el) continue; const c = effBg(el); const k = `${c.r},${c.g},${c.b}`; seen.set(k, { c, n: (seen.get(k)?.n || 0) + 1 }); }
  const pageBg = [...seen.values()].sort((a, b) => b.n - a.n)[0]?.c || effBg(bodyEl);
  const headFg = h1 && visible(h1) ? toRGB(getComputedStyle(h1).color) : null;
  return {
    title: clean(document.title, 120),
    ogTitle: clean(meta('og:title'), 120), ogDescription: clean(meta('og:description'), 300),
    description: clean(meta('description'), 300), siteName: clean(meta('og:site_name'), 60),
    ogImage: meta('og:image') ? abs(meta('og:image')) : null, themeColor: tc,
    lang: document.documentElement.lang || null,
    h1: clean(h1?.innerText, 120),
    h2s: [...document.querySelectorAll('h2,h3')].filter(visible).map(e => clean(e.innerText, 80)).filter(t => t.length > 3).slice(0, 10),
    bodyBg: pageBg, bodyFg: headFg || toRGB(getComputedStyle(bodyEl).color),
    candidates: cands, tokens,
    headingFont: fam(h1 || bodyEl), bodyFont: fam(bodyEl), loadedFonts: loaded,
    icons, finalUrl: location.href,
  };
}

function pickIcon(icons) {
  const rank = i => (/apple-touch/.test(i.rel) ? 3 : 0) + (/svg/.test(i.type) || /\.svg/.test(i.href) ? 2.5 : 0) +
    (Math.max(0, ...String(i.sizes).split(/\s+/).map(s => parseInt(s) || 0)) / 100);
  return [...icons].sort((a, b) => rank(b) - rank(a))[0] || null;
}

export async function extractSite(browser, url, { allowLocal = false, timeout = 30_000 } = {}) {
  const u = await assertPublicUrl(url, { allowLocal });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const blocked = [];
  // Every sub-request (redirects, scripts, iframes) is checked too, not just the first URL.
  await ctx.route('**/*', async route => {
    const rurl = route.request().url();
    if (!/^https?:/i.test(rurl)) return route.continue();
    try { await assertPublicUrl(rurl, { allowLocal }); return route.continue(); }
    catch (e) { blocked.push(rurl); return route.abort('blockedbyclient'); }
  });
  const page = await ctx.newPage();
  try {
    let resp = null, partial = false;
    try { resp = await page.goto(u.href, { waitUntil: 'domcontentloaded', timeout }); }
    catch (e) {
      // Slow site: if navigation committed we still have something to read, so degrade instead of failing.
      if (/Timeout/i.test(e.message) && page.url() && page.url() !== 'about:blank') partial = true; else throw e;
    }
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(700);
    const status = resp?.status() ?? 0;
    // Pages hydrate and animate: re-read until the background answer is stable across two reads.
    let data = await page.evaluate(collectInPage);
    for (let i = 0; i < 3; i++) {
      await page.waitForTimeout(700);
      const again = await page.evaluate(collectInPage);
      const same = JSON.stringify(again.bodyBg) === JSON.stringify(data.bodyBg);
      data = again; if (same) break;
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    const shot = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: 1440, height: 900 } });
    let iconData = null;
    const icon = pickIcon(data.icons) || { href: new URL('/favicon.ico', data.finalUrl).href };
    try { iconData = await toDataUrl(icon.href, { allowLocal }); } catch { /* icon is optional */ }
    return { ...data, status, requestedUrl: u.href, screenshot: `data:image/png;base64,${shot.toString('base64')}`, iconData, blockedRequests: blocked.length, partial };
  } finally { await ctx.close(); }
}
