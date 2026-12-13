import type { Browser } from 'playwright-core';
import {
  BLACK,
  WHITE,
  contrast,
  ensureContrast,
  hslToRgb,
  luminance,
  mix,
  onColor,
  parseColor,
  rgbToHsl,
  toHex,
} from './color.js';
import type { Brand, BrandOverride, ColorCandidate, ResolvedFont, RgbColor } from './types.js';
import { TtlLruCache } from './utils.js';

const LANG_COLORS: Readonly<Record<string, string>> = {
  JavaScript: '#f1e05a',
  TypeScript: '#3178c6',
  Python: '#3572A5',
  Rust: '#dea584',
  Go: '#00ADD8',
  Java: '#b07219',
  C: '#8a8a8a',
  'C++': '#f34b7d',
  Ruby: '#cc342d',
  PHP: '#7a86b8',
  Swift: '#F05138',
  Kotlin: '#A97BFF',
  Shell: '#89e051',
  HTML: '#e34c26',
  CSS: '#7c5dbf',
  Svelte: '#ff3e00',
  Vue: '#41b883',
  Dart: '#00B4AB',
  Zig: '#ec915c',
  Lua: '#4d5fd1',
  Elixir: '#8a5fb0',
  Nix: '#7e7eff',
};

const DEFAULT_ACCENT: RgbColor = Object.freeze({ r: 99, g: 102, b: 241 }); // indigo fallback

export interface PickedAccent {
  readonly color: RgbColor;
  readonly why: string;
}

interface AccentBucket {
  readonly c: RgbColor;
  score: number;
  readonly srcs: Set<string>;
}

/**
 * Score every colour signal. Weight comes from how deliberate the source is (button > link),
 * multiplied by saturation so greys never win. Near-white / near-black are ignored.
 * Uses integer bit-packed bucket keys (0..21 per channel) to avoid per-candidate string allocations.
 */
export function pickAccent(cands: readonly ColorCandidate[]): PickedAccent | null {
  const buckets = new Map<number, AccentBucket>();
  let best: AccentBucket | null = null;

  for (let i = 0; i < cands.length; i++) {
    const { c, w, src } = cands[i]!;
    const hsl = rgbToHsl(c);
    if (hsl.s < 0.28 || hsl.l < 0.12 || hsl.l > 0.9) continue;
    const key =
      (Math.round(c.r / 12) << 10) |
      (Math.round(c.g / 12) << 5) |
      Math.round(c.b / 12);
    let e = buckets.get(key);
    if (!e) {
      e = { c, score: 0, srcs: new Set<string>() };
      buckets.set(key, e);
    }
    e.score += w * (0.5 + hsl.s);
    const colonIdx = src.indexOf(':');
    e.srcs.add(colonIdx === -1 ? src : src.slice(0, colonIdx));
    if (!best || e.score > best.score) best = e;
  }

  return best ? { color: best.c, why: [...best.srcs].join('+') } : null;
}

export interface BrandSiteInput {
  readonly bodyBg?: RgbColor | null | undefined;
  readonly bodyFg?: RgbColor | null | undefined;
  readonly candidates: readonly ColorCandidate[];
  readonly headingFont?: string | null | undefined;
  readonly bodyFont?: string | null | undefined;
}

export interface BrandRepoInput {
  readonly avatarColor?: RgbColor | null | undefined;
  readonly primaryLanguage?: string | null | undefined;
}

export interface BuildBrandInput {
  readonly site?: BrandSiteInput | null | undefined;
  readonly repo?: BrandRepoInput | null | undefined;
  readonly override?: BrandOverride | undefined;
}

export function buildBrand({ site, repo, override = {} }: BuildBrandInput): Brand {
  const notes: string[] = [];
  const cands: ColorCandidate[] = [];
  if (site) {
    for (let i = 0; i < site.candidates.length; i++) cands.push(site.candidates[i]!);
  }
  if (repo?.avatarColor) cands.push({ c: repo.avatarColor, w: 2.5, src: 'avatar' });
  const langHex = repo?.primaryLanguage ? LANG_COLORS[repo.primaryLanguage] : undefined;
  if (langHex) {
    const langColor = parseColor(langHex);
    if (langColor) cands.push({ c: langColor, w: 0.8, src: 'language' });
  }

  let accent: RgbColor | null;
  let accentWhy: string;
  const ovAccent = parseColor(override.accent);
  if (ovAccent) {
    accent = ovAccent;
    accentWhy = 'override';
  } else {
    const picked = pickAccent(cands);
    if (picked) {
      accent = picked.color;
      accentWhy = picked.why;
    } else if (site) {
      accent = null;
      accentWhy = 'monochrome'; // decided below, once we know the text colour
    } else {
      accent = DEFAULT_ACCENT;
      accentWhy = 'fallback';
      notes.push('No usable brand colour found; used default accent.');
    }
  }

  // Surface colours: faithful to the site when we have one, derived from the accent otherwise.
  let bg: RgbColor | null = parseColor(override.bg);
  let bgWhy = 'override';
  if (!bg && site?.bodyBg) {
    bg = site.bodyBg;
    bgWhy = 'site';
  }
  if (!bg) {
    const h = rgbToHsl(accent ?? DEFAULT_ACCENT);
    bg = hslToRgb({ h: h.h, s: 0.3, l: 0.07 });
    bgWhy = 'derived';
  }
  // Mid-tone backgrounds can't host readable text in either black or white. Push them toward dark and say so.
  if (!override.bg && Math.max(contrast(WHITE, bg), contrast(BLACK, bg)) < 7) {
    bg = mix(bg, BLACK, 0.6);
    bgWhy += '+darkened';
    notes.push('Site background was mid-tone (poor text contrast); darkened it.');
  }
  const dark = override.mode ? override.mode === 'dark' : luminance(bg) < 0.35;
  let fg: RgbColor =
    parseColor(override.fg) ||
    (bgWhy === 'derived' ? { r: 245, g: 245, b: 247 } : site?.bodyFg ?? null) ||
    (dark ? WHITE : BLACK);
  fg = ensureContrast(fg, bg, 12); // headlines should be punchy, not merely legal
  if (!accent) {
    accent = fg;
    notes.push('Monochrome brand: no colour found, so accent follows the text colour.');
  }
  const accentText = ensureContrast(accent, bg, 3.2); // accent used as TEXT must stay readable
  const onAcc = onColor(accent);
  const muted = ensureContrast(mix(fg, bg, 0.42), bg, 4.5);
  const surface = mix(bg, fg, dark ? 0.07 : 0.045);
  const line = mix(bg, fg, dark ? 0.14 : 0.1);

  return {
    mode: dark ? 'dark' : 'light',
    accent: toHex(accent),
    accentText: toHex(accentText),
    onAccent: toHex(onAcc),
    bg: toHex(bg),
    fg: toHex(fg),
    muted: toHex(muted),
    surface: toHex(surface),
    line: toHex(line),
    families: {
      heading: override.font || site?.headingFont || null,
      body: override.font || site?.bodyFont || null,
    },
    provenance: { accent: accentWhy, bg: bgWhy },
    checks: {
      fgOnBg: +contrast(fg, bg).toFixed(2),
      mutedOnBg: +contrast(muted, bg).toFixed(2),
      accentTextOnBg: +contrast(accentText, bg).toFixed(2),
      onAccentOnAccent: +contrast(onAcc, accent).toFixed(2),
    },
    notes,
  };
}

// Fonts are fetched ONCE in Node and embedded in the card as data: URIs. Rendering then needs no network at all
// (faster, deterministic, and the render page can be fully locked down). Only the Latin subset is embedded.
const CHROME_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
// Bounded LRU (32 families) caps memory in long-lived MCP processes; in-flight map deduplicates concurrent fetches.
const fontCache = new TtlLruCache<string, string>(32);
const pendingFonts = new Map<string, Promise<string | null>>();

async function timedFetch(url: string, opts: RequestInit = {}, ms = 9000): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

async function fetchGoogleFont(family: string): Promise<string | null> {
  let css: string | null = null;
  const encoded = encodeURIComponent(family).replace(/%20/g, '+');
  for (const spec of ['wght@400..800', 'wght@400;600;800', 'wght@400..800']) {
    // 3rd attempt = one network retry
    try {
      const r = await timedFetch(
        `https://fonts.googleapis.com/css2?family=${encoded}:${spec}&display=swap`,
        { headers: { 'user-agent': CHROME_UA } },
      );
      if (r.ok) {
        css = await r.text();
        break;
      }
      await r.body?.cancel().catch(() => {});
    } catch {
      // try next
    }
  }
  if (!css) return null;

  const faces = [...css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g)].filter(
    m => m[1] === 'latin',
  );
  // Fetch all Latin @font-face woff2 files concurrently instead of sequentially.
  const embedded = await Promise.all(
    faces.map(async ([, , body]) => {
      if (!body) return null;
      const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/.exec(body)?.[1];
      if (!url) return null;
      try {
        const r = await timedFetch(url);
        if (!r.ok) {
          await r.body?.cancel().catch(() => {});
          return null;
        }
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 1_500_000) return null;
        return `@font-face{${body.replace(url, `data:font/woff2;base64,${buf.toString('base64')}`).replace(/\s+/g, ' ')}}`;
      } catch {
        return null;
      }
    }),
  );
  const parts = embedded.filter((x): x is string => x !== null);
  return parts.length ? parts.join('\n') : null;
}

async function embedGoogleFont(family: string): Promise<string | null> {
  const cached = fontCache.get(family);
  if (cached !== undefined) return cached;
  const inflight = pendingFonts.get(family);
  if (inflight) return inflight;

  const task = fetchGoogleFont(family)
    .then(out => {
      if (out) fontCache.set(family, out); // never cache a failure
      return out;
    })
    .finally(() => {
      pendingFonts.delete(family);
    });
  pendingFonts.set(family, task);
  return task;
}

const GENERIC =
  /^(system-ui|-apple-system|blinkmacsystemfont|segoe ui|sans-serif|serif|monospace|ui-sans-serif|ui-serif|ui-monospace|arial|helvetica|helvetica neue|times|times new roman|georgia|verdana|roboto flex)$/i;

export async function resolveFont(_browser: Browser | null, wanted: string | null | undefined): Promise<ResolvedFont> {
  const local = `"Inter", "Fira Sans", "DejaVu Sans", sans-serif`;
  const inter = async (source: string): Promise<ResolvedFont> => {
    const css = await embedGoogleFont('Inter');
    return {
      stack: local,
      css: css || '',
      family: 'Inter',
      source: css ? source : `${source} (Inter embed failed; using local fonts)`,
    };
  };
  const fam = (wanted || '').replace(/["']/g, '').trim();
  if (!fam || GENERIC.test(fam)) {
    return inter(fam ? `generic "${fam}" → Inter` : 'none → Inter');
  }
  if (fam === 'Inter') {
    const css = await embedGoogleFont('Inter');
    return css
      ? { stack: `"Inter", ${local}`, css, family: 'Inter', source: `site font "Inter" (embedded from Google Fonts)` }
      : inter(`"Inter" not on Google Fonts → Inter`);
  }
  // Fetch the requested site font and Inter fallback concurrently to cut network latency in half.
  const [css, interCss] = await Promise.all([embedGoogleFont(fam), embedGoogleFont('Inter')]);
  if (css) {
    return {
      stack: `"${fam}", ${local}`,
      css: interCss ? `${css}\n${interCss}` : css,
      family: fam,
      source: `site font "${fam}" (embedded from Google Fonts)`,
    };
  }
  return {
    stack: local,
    css: interCss || '',
    family: 'Inter',
    source: interCss
      ? `"${fam}" not on Google Fonts → Inter`
      : `"${fam}" not on Google Fonts → Inter (Inter embed failed; using local fonts)`,
  };
}
