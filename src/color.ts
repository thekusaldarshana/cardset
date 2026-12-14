import type { HslColor, RgbColor, RgbaColor } from './types.js';

export const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));

// Precomputed sRGB-to-linear LUT for integer channels 0..255 (O(1) lookup, zero pow() calls).
const SRGB_LUT = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_LUT[i] = c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function lin(channel: number): number {
  const rounded = channel | 0;
  if (rounded === channel && rounded >= 0 && rounded <= 255) {
    return SRGB_LUT[rounded]!;
  }
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function hexVal(code: number): number {
  if (code >= 48 && code <= 57) return code - 48; // 0-9
  if (code >= 97 && code <= 102) return code - 87; // a-f
  return -1;
}

export function parseColor(s: string | null | undefined): RgbaColor | null {
  if (!s) return null;
  const trimmed = String(s).trim().toLowerCase();
  if (trimmed.charCodeAt(0) === 35 /* '#' */) {
    const len = trimmed.length - 1;
    if (len === 3 || len === 4) {
      const r = hexVal(trimmed.charCodeAt(1));
      const g = hexVal(trimmed.charCodeAt(2));
      const b = hexVal(trimmed.charCodeAt(3));
      if (r < 0 || g < 0 || b < 0) return null;
      if (len === 3) return { r: r * 17, g: g * 17, b: b * 17, a: 1 };
      const a = hexVal(trimmed.charCodeAt(4));
      return a < 0 ? null : { r: r * 17, g: g * 17, b: b * 17, a: (a * 17) / 255 };
    }
    if (len === 6 || len === 8) {
      const r1 = hexVal(trimmed.charCodeAt(1)), r2 = hexVal(trimmed.charCodeAt(2));
      const g1 = hexVal(trimmed.charCodeAt(3)), g2 = hexVal(trimmed.charCodeAt(4));
      const b1 = hexVal(trimmed.charCodeAt(5)), b2 = hexVal(trimmed.charCodeAt(6));
      if (r1 < 0 || r2 < 0 || g1 < 0 || g2 < 0 || b1 < 0 || b2 < 0) return null;
      const r = (r1 << 4) | r2;
      const g = (g1 << 4) | g2;
      const b = (b1 << 4) | b2;
      if (len === 6) return { r, g, b, a: 1 };
      const a1 = hexVal(trimmed.charCodeAt(7)), a2 = hexVal(trimmed.charCodeAt(8));
      return a1 < 0 || a2 < 0 ? null : { r, g, b, a: ((a1 << 4) | a2) / 255 };
    }
    return null;
  }

  const m = /^rgba?\((.+)\)$/.exec(trimmed);
  if (m) {
    const parts = m[1]!.split(/[\s,/]+/);
    const nums: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;
      nums.push(Number(part));
    }
    if (
      nums.length >= 3 &&
      Number.isFinite(nums[0]) &&
      Number.isFinite(nums[1]) &&
      Number.isFinite(nums[2])
    ) {
      return { r: nums[0]!, g: nums[1]!, b: nums[2]!, a: nums[3] ?? 1 };
    }
  }
  return null;
}

const HEX_CHARS = '0123456789abcdef';
function byteToHex(v: number): string {
  const n = Math.round(clamp(v, 0, 255));
  return HEX_CHARS[n >> 4]! + HEX_CHARS[n & 15]!;
}

export const toHex = ({ r, g, b }: RgbColor): string =>
  `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;

export const luminance = ({ r, g, b }: RgbColor): number =>
  0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

function contrastFromLum(la: number, lb: number): number {
  return la >= lb ? (la + 0.05) / (lb + 0.05) : (lb + 0.05) / (la + 0.05);
}

export function contrast(a: RgbColor, b: RgbColor): number {
  return contrastFromLum(luminance(a), luminance(b));
}

export function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s, l };
}

export function hslToRgb({ h, s, l }: HslColor): RgbColor {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
}

export const mix = (a: RgbColor, b: RgbColor, t: number): RgbColor => ({
  r: a.r + (b.r - a.r) * t,
  g: a.g + (b.g - a.g) * t,
  b: a.b + (b.b - a.b) * t,
});

export const WHITE: RgbColor = Object.freeze({ r: 255, g: 255, b: 255 });
export const BLACK: RgbColor = Object.freeze({ r: 10, g: 10, b: 12 });

const WHITE_LUM = luminance(WHITE);
const BLACK_LUM = luminance(BLACK);

function roundRgb(c: RgbColor): RgbColor {
  return {
    r: Math.round(clamp(c.r, 0, 255)),
    g: Math.round(clamp(c.g, 0, 255)),
    b: Math.round(clamp(c.b, 0, 255)),
  };
}

/**
 * Nudge fg toward white/black (whichever direction increases contrast) until it meets `min`.
 * Binary-searches over 8-bit quantized sRGB channels (10 iterations -> 1/1024 precision) so
 * the final hex-serialized colour is mathematically guaranteed to meet `min` without rounding drift,
 * using O(1) SRGB_LUT lookups while preserving as much of the original hue as possible.
 */
export function ensureContrast(fg: RgbColor, bg: RgbColor, min: number): RgbColor {
  const bgLum = luminance(roundRgb(bg));
  if (contrastFromLum(luminance(roundRgb(fg)), bgLum) >= min) return fg;
  const whiteContrast = contrastFromLum(WHITE_LUM, bgLum);
  const blackContrast = contrastFromLum(BLACK_LUM, bgLum);
  const target = whiteContrast >= blackContrast ? WHITE : BLACK;
  const maxContrast = Math.max(whiteContrast, blackContrast);
  if (maxContrast < min) return target;

  let lo = 0;
  let hi = 1;
  let best: RgbColor = target;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) * 0.5;
    const candidate = roundRgb(mix(fg, target, mid));
    if (contrastFromLum(luminance(candidate), bgLum) >= min) {
      best = candidate;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return best;
}

export const onColor = (bg: RgbColor): RgbColor => {
  const bgLum = luminance(bg);
  return contrastFromLum(bgLum, WHITE_LUM) >= contrastFromLum(bgLum, BLACK_LUM) ? WHITE : BLACK;
};

export const saturationOf = (c: RgbColor): number => rgbToHsl(c).s;
