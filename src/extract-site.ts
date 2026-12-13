import type { Browser } from 'playwright-core';
import { assertPublicUrl, toDataUrl } from './net.js';
import type { ColorCandidate, RgbaColor, SiteData, SiteIcon, SitePageData } from './types.js';
import { getErrorMessage } from './utils.js';

// In-page collector. Runs inside the target site's page; returns plain JSON.
// Note: must remain completely self-contained (no imports/closures) because Playwright serializes it.
function collectInPage(): SitePageData {
  const probe = document.createElement('canvas');
  probe.width = 1;
  probe.height = 1;
  const ctx = probe.getContext('2d', { willReadFrequently: true });

  // Normalise ANY css color (hex, hsl, oklch, lab, color-mix...) to rgb by letting the browser paint it.
  const toRGB = (v: string): RgbaColor | null => {
    if (!ctx) return null;
    try {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#010203';
      ctx.fillStyle = v;
      if (ctx.fillStyle === '#010203' && !/^#010203$/i.test(String(v).trim())) return null;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return { r: d[0]!, g: d[1]!, b: d[2]!, a: d[3]! / 255 };
    } catch {
      return null;
    }
  };

  // Returns { rect, style } if visible, or null — avoids double getBoundingClientRect/getComputedStyle calls.
  const inspectVisible = (el: Element): { rect: DOMRect; style: CSSStyleDeclaration } | null => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.top >= 2500) return null;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) <= 0.1) return null;
    return { rect, style };
  };

  // Memoize ancestor background walks across all edge probes.
  const bgMemo = new WeakMap<Element, RgbaColor>();
  const effBg = (el: Element): RgbaColor => {
    const chain: Element[] = [];
    let resolved: RgbaColor = { r: 255, g: 255, b: 255, a: 1 };
    for (let n: Element | null = el; n; n = n.parentElement) {
      const cached = bgMemo.get(n);
      if (cached) {
        resolved = cached;
        break;
      }
      const c = toRGB(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0.9) {
        resolved = c;
        bgMemo.set(n, c);
        break;
      }
      chain.push(n);
    }
    for (let i = 0; i < chain.length; i++) bgMemo.set(chain[i]!, resolved);
    return resolved;
  };

  const abs = (h: string | null): string | null => {
    if (!h) return null;
    try {
      return new URL(h, location.href).href;
    } catch {
      return null;
    }
  };

  const meta = (k: string): string | null =>
    (document.querySelector(`meta[property="${k}"],meta[name="${k}"]`) as HTMLMetaElement | null)?.content?.trim() ||
    null;

  const clean = (t: string | null | undefined, n = 140): string =>
    (t || '').replace(/\s+/g, ' ').trim().slice(0, n);

  const cands: ColorCandidate[] = [];
  const add = (color: RgbaColor | null, w: number, src: string): void => {
    if (color && color.a > 0.5) cands.push({ c: { r: color.r, g: color.g, b: color.b }, w, src });
  };

  // 1) buttons / CTAs: the strongest signal of "the" brand colour
  const btnSel = 'button,a[class*=btn],a[class*=button],a[class*=cta],[role=button],input[type=submit]';
  let nb = 0;
  for (const el of document.querySelectorAll(btnSel)) {
    if (nb >= 8) break;
    const vis = inspectVisible(el);
    if (!vis || vis.rect.width * vis.rect.height < 1200) continue;
    const bg = toRGB(vis.style.backgroundColor);
    if (bg && bg.a > 0.6) {
      add(bg, 3, 'button');
      nb++;
    }
  }

  // 2) links
  let nl = 0;
  for (const el of document.querySelectorAll('a')) {
    if (nl >= 40) break;
    const vis = inspectVisible(el);
    if (!vis) continue;
    add(toRGB(vis.style.color), 0.5, 'link');
    nl++;
  }

  // 3) headings
  const headingEls = document.querySelectorAll('h1,h2');
  const headingCap = Math.min(headingEls.length, 6);
  for (let i = 0; i < headingCap; i++) {
    const vis = inspectVisible(headingEls[i]!);
    if (vis) add(toRGB(vis.style.color), 0.6, 'heading');
  }

  // 4) CSS custom properties named like brand tokens
  const names = new Set<string>();
  for (const sh of document.styleSheets) {
    let rules: CSSRuleList;
    try {
      rules = sh.cssRules;
    } catch {
      continue;
    }
    for (const rule of rules) {
      const styleRule = rule as CSSStyleRule;
      if (!styleRule.style || !/^(:root|html|body|:host)\b/.test(styleRule.selectorText || '')) continue;
      for (const p of styleRule.style) {
        if (p.startsWith('--')) names.add(p);
      }
    }
  }
  const root = getComputedStyle(document.documentElement);
  const tokens: Record<string, string> = {};
  let tokenCount = 0;
  for (const n of names) {
    if (tokenCount >= 400) break;
    tokenCount++;
    const raw = root.getPropertyValue(n).trim();
    if (!raw) continue;
    let v = raw;
    if (/^\d+(\.\d+)?\s+\d+(\.\d+)?%\s+\d+(\.\d+)?%$/.test(raw)) v = `hsl(${raw})`; // shadcn-style channels
    if (!/^(#|rgb|hsl|oklch|oklab|lab|lch|color\()/i.test(v)) continue;
    const c = toRGB(v);
    if (!c) continue;
    if (/primary|brand|accent/i.test(n)) {
      add(c, 3, 'token:' + n);
      tokens[n] = v;
    } else if (/^--(color-)?(main|theme|highlight)/i.test(n)) {
      add(c, 2, 'token:' + n);
      tokens[n] = v;
    }
  }

  // 4b) full-width bars near the top (e.g. Hacker News' orange header is a table cell, not a button)
  for (const el of document.querySelectorAll(
    'header,nav,td[bgcolor],tr[bgcolor],table[bgcolor],[class*=header],[class*=navbar],[class*=banner]',
  )) {
    const vis = inspectVisible(el);
    if (!vis) continue;
    const { rect: r, style } = vis;
    if (r.top > 140 || r.width < 720 || r.height < 20 || r.height > 160) continue;
    const bg = toRGB(style.backgroundColor);
    if (bg && bg.a > 0.8) add(bg, 2.5, 'bar');
  }

  // 5) declared theme colour
  const tc = meta('theme-color');
  const tcc = tc ? toRGB(tc) : null;
  if (tcc) add(tcc, 4, 'theme-color');

  const h1 = document.querySelector('h1');
  const fam = (el: Element): string =>
    (getComputedStyle(el).fontFamily.split(',')[0] || '').replace(/["']/g, '').trim();

  const loadedSet = new Set<string>();
  for (const f of document.fonts) {
    if (f.status === 'loaded') loadedSet.add(f.family.replace(/["']/g, ''));
  }

  const icons: SiteIcon[] = [];
  for (const el of document.querySelectorAll('link[rel*="icon"]')) {
    const link = el as HTMLLinkElement;
    const href = abs(link.getAttribute('href'));
    if (!href) continue;
    icons.push({
      href,
      rel: link.rel,
      sizes: link.sizes?.value || '',
      type: link.type || '',
    });
  }

  const bodyEl = document.body || document.documentElement;
  // The page's real background is often on a wrapper div, not <body>. Ask the browser what is actually painted at
  // several points along the edges and take the most common answer.
  // 11 points, all below the top ~200px (banners/nav bars lie about the page background).
  const probes: ReadonlyArray<readonly [number, number]> = [
    [8, 260],
    [8, 450],
    [8, 640],
    [8, 880],
    [1432, 260],
    [1432, 450],
    [1432, 640],
    [1432, 880],
    [360, 884],
    [720, 884],
    [1080, 884],
  ];
  const seen = new Map<number, { c: RgbaColor; n: number }>();
  let topBg: { c: RgbaColor; n: number } | null = null;
  for (let i = 0; i < probes.length; i++) {
    const [x, y] = probes[i]!;
    const el = document.elementFromPoint(x, y);
    if (!el) continue;
    const c = effBg(el);
    const k = (c.r << 16) | (c.g << 8) | c.b;
    const prev = seen.get(k);
    const entry = prev ? { c: prev.c, n: prev.n + 1 } : { c, n: 1 };
    seen.set(k, entry);
    if (!topBg || entry.n > topBg.n) topBg = entry;
  }
  const pageBg = topBg?.c || effBg(bodyEl);
  const h1Vis = h1 ? inspectVisible(h1) : null;
  const headFg = h1Vis ? toRGB(h1Vis.style.color) : null;

  const h2s: string[] = [];
  for (const el of document.querySelectorAll('h2,h3')) {
    if (h2s.length >= 10) break;
    if (!inspectVisible(el)) continue;
    const t = clean((el as HTMLElement).innerText, 80);
    if (t.length > 3) h2s.push(t);
  }

  return {
    title: clean(document.title, 120),
    ogTitle: clean(meta('og:title'), 120),
    ogDescription: clean(meta('og:description'), 300),
    description: clean(meta('description'), 300),
    siteName: clean(meta('og:site_name'), 60),
    ogImage: meta('og:image') ? abs(meta('og:image')) : null,
    themeColor: tc,
    lang: document.documentElement.lang || null,
    h1: clean((h1 as HTMLElement | null)?.innerText, 120),
    h2s,
    bodyBg: pageBg,
    bodyFg: headFg || toRGB(getComputedStyle(bodyEl).color),
    candidates: cands,
    tokens,
    headingFont: fam(h1 || bodyEl),
    bodyFont: fam(bodyEl),
    loadedFonts: [...loadedSet],
    icons,
    finalUrl: location.href,
  };
}

function rankIcon(icon: SiteIcon): number {
  let maxSize = 0;
  for (const token of String(icon.sizes).split(/\s+/)) {
    const n = parseInt(token, 10) || 0;
    if (n > maxSize) maxSize = n;
  }
  return (
    (/apple-touch/.test(icon.rel) ? 3 : 0) +
    (/svg/.test(icon.type) || /\.svg/.test(icon.href) ? 2.5 : 0) +
    maxSize / 100
  );
}

// Single-pass O(N) icon selection (avoids O(N log N) sort and repeated rank calculations).
function pickIcon(icons: readonly SiteIcon[]): SiteIcon | null {
  let best: SiteIcon | null = null;
  let bestRank = -Infinity;
  for (let i = 0; i < icons.length; i++) {
    const icon = icons[i]!;
    const r = rankIcon(icon);
    if (r > bestRank) {
      bestRank = r;
      best = icon;
    }
  }
  return best;
}

function sameRgba(a: RgbaColor, b: RgbaColor): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
}

export interface ExtractSiteOptions {
  readonly allowLocal?: boolean | undefined;
  readonly timeout?: number | undefined;
}

export async function extractSite(
  browser: Browser,
  url: string,
  { allowLocal = false, timeout = 30_000 }: ExtractSiteOptions = {},
): Promise<SiteData> {
  const u = await assertPublicUrl(url, { allowLocal });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const blocked: string[] = [];
  // Every sub-request (redirects, scripts, iframes) is checked too, not just the first URL.
  await ctx.route('**/*', async route => {
    const rurl = route.request().url();
    if (!/^https?:/i.test(rurl)) return route.continue();
    try {
      await assertPublicUrl(rurl, { allowLocal });
      return route.continue();
    } catch {
      blocked.push(rurl);
      return route.abort('blockedbyclient');
    }
  });
  const page = await ctx.newPage();
  try {
    let resp = null;
    let partial = false;
    try {
      resp = await page.goto(u.href, { waitUntil: 'domcontentloaded', timeout });
    } catch (e) {
      // Slow site: if navigation committed we still have something to read, so degrade instead of failing.
      if (/Timeout/i.test(getErrorMessage(e)) && page.url() && page.url() !== 'about:blank') partial = true;
      else throw e;
    }
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(700);
    const status = resp?.status() ?? 0;
    // Pages hydrate and animate: re-read until the background answer is stable across two reads.
    let data = await page.evaluate(collectInPage);
    for (let i = 0; i < 3; i++) {
      await page.waitForTimeout(700);
      const again = await page.evaluate(collectInPage);
      const same = sameRgba(again.bodyBg, data.bodyBg);
      data = again;
      if (same) break;
    }
    await page.evaluate(() => window.scrollTo(0, 0));

    // Capture screenshot and download site icon concurrently.
    const icon = pickIcon(data.icons) || { href: new URL('/favicon.ico', data.finalUrl).href };
    const [shot, iconData] = await Promise.all([
      page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: 1440, height: 900 } }),
      toDataUrl(icon.href, { allowLocal }).catch(() => null),
    ]);

    return {
      ...data,
      status,
      requestedUrl: u.href,
      screenshot: `data:image/png;base64,${shot.toString('base64')}`,
      iconData,
      blockedRequests: blocked.length,
      partial,
    };
  } finally {
    await ctx.close();
  }
}
