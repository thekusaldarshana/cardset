import { parseColor, toHex, rgbToHsl, hslToRgb, luminance, contrast, mix, ensureContrast, onColor, WHITE, BLACK } from './color.mjs';

const LANG_COLORS = { JavaScript: '#f1e05a', TypeScript: '#3178c6', Python: '#3572A5', Rust: '#dea584', Go: '#00ADD8', Java: '#b07219', C: '#8a8a8a', 'C++': '#f34b7d', Ruby: '#cc342d', PHP: '#7a86b8', Swift: '#F05138', Kotlin: '#A97BFF', Shell: '#89e051', HTML: '#e34c26', CSS: '#7c5dbf', Svelte: '#ff3e00', Vue: '#41b883', Dart: '#00B4AB', Zig: '#ec915c', Lua: '#4d5fd1', Elixir: '#8a5fb0', Nix: '#7e7eff' };
const DEFAULT_ACCENT = { r: 99, g: 102, b: 241 }; // indigo, used only when nothing better exists

// Score every colour signal. Weight comes from how deliberate the source is (button > link),
// multiplied by saturation so greys never win. Near-white / near-black are ignored.
export function pickAccent(cands) {
  const buckets = new Map();
  for (const { c, w, src } of cands) {
    const hsl = rgbToHsl(c);
    if (hsl.s < 0.28 || hsl.l < 0.12 || hsl.l > 0.9) continue;
    const key = [Math.round(c.r / 12), Math.round(c.g / 12), Math.round(c.b / 12)].join(',');
    const e = buckets.get(key) || { c, score: 0, srcs: new Set() };
    e.score += w * (0.5 + hsl.s); e.srcs.add(src.split(':')[0]); buckets.set(key, e);
  }
  let best = null;
  for (const e of buckets.values()) if (!best || e.score > best.score) best = e;
  return best ? { color: best.c, why: [...best.srcs].join('+') } : null;
}

export function buildBrand({ site, repo, override = {} }) {
  const notes = [];
  const cands = [];
  if (site) cands.push(...site.candidates);
  if (repo?.avatarColor) cands.push({ c: repo.avatarColor, w: 2.5, src: 'avatar' });
  if (repo?.primaryLanguage && LANG_COLORS[repo.primaryLanguage]) cands.push({ c: parseColor(LANG_COLORS[repo.primaryLanguage]), w: 0.8, src: 'language' });

  let accent, accentWhy;
  const ovAccent = parseColor(override.accent);
  if (ovAccent) { accent = ovAccent; accentWhy = 'override'; }
  else {
    const picked = pickAccent(cands);
    if (picked) { accent = picked.color; accentWhy = picked.why; }
    else if (site) { accent = null; accentWhy = 'monochrome'; } // decided below, once we know the text colour
    else { accent = DEFAULT_ACCENT; accentWhy = 'fallback'; notes.push('No usable brand colour found; used default accent.'); }
  }

  // Surface colours: faithful to the site when we have one, derived from the accent otherwise.
  let bg = parseColor(override.bg), bgWhy = 'override';
  if (!bg && site?.bodyBg) { bg = site.bodyBg; bgWhy = 'site'; }
  if (!bg) { const h = rgbToHsl(accent); bg = hslToRgb({ h: h.h, s: 0.3, l: 0.07 }); bgWhy = 'derived'; }
  // Mid-tone backgrounds can't host readable text in either black or white. Push them toward dark and say so.
  if (!override.bg && Math.max(contrast(WHITE, bg), contrast(BLACK, bg)) < 7) {
    bg = mix(bg, BLACK, 0.6); bgWhy += '+darkened'; notes.push('Site background was mid-tone (poor text contrast); darkened it.');
  }
  const dark = override.mode ? override.mode === 'dark' : luminance(bg) < 0.35;
  let fg = parseColor(override.fg) || (bgWhy === 'derived' ? { r: 245, g: 245, b: 247 } : site?.bodyFg) || (dark ? WHITE : BLACK);
  fg = ensureContrast(fg, bg, 12); // headlines should be punchy, not merely legal
  if (!accent) { accent = fg; notes.push('Monochrome brand: no colour found, so accent follows the text colour.'); }
  const accentText = ensureContrast(accent, bg, 3.2);       // accent used as TEXT must stay readable
  const onAcc = onColor(accent);
  const muted = ensureContrast(mix(fg, bg, 0.42), bg, 4.5);
  const surface = mix(bg, fg, dark ? 0.07 : 0.045);
  const line = mix(bg, fg, dark ? 0.14 : 0.1);

  return {
    mode: dark ? 'dark' : 'light',
    accent: toHex(accent), accentText: toHex(accentText), onAccent: toHex(onAcc),
    bg: toHex(bg), fg: toHex(fg), muted: toHex(muted), surface: toHex(surface), line: toHex(line),
    families: { heading: override.font || site?.headingFont || null, body: override.font || site?.bodyFont || null },
    provenance: { accent: accentWhy, bg: bgWhy },
    checks: {
      fgOnBg: +contrast(fg, bg).toFixed(2), mutedOnBg: +contrast(muted, bg).toFixed(2),
      accentTextOnBg: +contrast(accentText, bg).toFixed(2), onAccentOnAccent: +contrast(onAcc, accent).toFixed(2),
    },
    notes,
  };
}

// Fonts are fetched ONCE in Node and embedded in the card as data: URIs. Rendering then needs no network at all
// (faster, deterministic, and the render page can be fully locked down). Only the Latin subset is embedded in v0.
const CHROME_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const fontCache = new Map();
async function timedFetch(url, opts = {}, ms = 9000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); } finally { clearTimeout(t); }
}
async function embedGoogleFont(family) {
  if (fontCache.has(family)) return fontCache.get(family);
  let css = null;
  for (const spec of ['wght@400..800', 'wght@400;600;800', 'wght@400..800']) { // 3rd attempt = one network retry
    try {
      const r = await timedFetch(`https://fonts.googleapis.com/css2?family=${family.replace(/ /g, '+')}:${spec}&display=swap`, { headers: { 'user-agent': CHROME_UA } });
      if (r.ok) { css = await r.text(); break; }
    } catch { /* try next */ }
  }
  let out = null;
  if (css) {
    const faces = [...css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g)].filter(m => m[1] === 'latin');
    const parts = [];
    for (const [, , body] of faces) {
      const url = body.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/)?.[1]; if (!url) continue;
      try {
        const r = await timedFetch(url); if (!r.ok) continue;
        const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 1_500_000) continue;
        parts.push(`@font-face{${body.replace(url, `data:font/woff2;base64,${buf.toString('base64')}`).replace(/\s+/g, ' ')}}`);
      } catch { /* skip face */ }
    }
    if (parts.length) out = parts.join('\n');
  }
  if (out) fontCache.set(family, out); // never cache a failure
  return out;
}

const GENERIC = /^(system-ui|-apple-system|blinkmacsystemfont|segoe ui|sans-serif|serif|monospace|ui-sans-serif|ui-serif|ui-monospace|arial|helvetica|helvetica neue|times|times new roman|georgia|verdana|roboto flex)$/i;
export async function resolveFont(_browser, wanted) {
  const local = `"Inter", "Fira Sans", "DejaVu Sans", sans-serif`;
  const inter = async source => { const css = await embedGoogleFont('Inter'); return { stack: local, css: css || '', family: 'Inter', source: css ? source : `${source} (Inter embed failed; using local fonts)` }; };
  const fam = (wanted || '').replace(/["']/g, '').trim();
  if (!fam || GENERIC.test(fam)) return inter(fam ? `generic "${fam}" → Inter` : 'none → Inter');
  const css = await embedGoogleFont(fam);
  if (css) return { stack: `"${fam}", ${local}`, css: fam === 'Inter' ? css : css + '\n' + (await embedGoogleFont('Inter') || ''), family: fam, source: `site font "${fam}" (embedded from Google Fonts)` };
  return inter(`"${fam}" not on Google Fonts → Inter`);
}
