import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';

// Transitions are chosen by a seeded PRNG (seed = SHA-256 of the pack name unless given), so the same pack always
// yields the same reel, byte-for-byte on the same ffmpeg, yet different packs look different. Silent by design (no music licensing).
const TRANSITIONS = ['fade', 'wipeleft', 'wiperight', 'slideup', 'slidedown', 'circleopen', 'circleclose', 'radial', 'smoothleft', 'smoothright', 'zoomin', 'pixelize', 'diagtl', 'diagbr', 'horzopen', 'vertopen', 'dissolve', 'squeezev'];
function rng(seedStr) { // mulberry32
  let a = createHash('sha256').update(seedStr).digest().readUInt32LE(0);
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function planTransitions(n, seed) {
  const r = rng(seed), out = []; let prev = null;
  for (let i = 0; i < n - 1; i++) { let t; do { t = TRANSITIONS[Math.floor(r() * TRANSITIONS.length)]; } while (t === prev); out.push(t); prev = t; }
  return out;
}

export function makeReel({ files, out, seed, bg = '#000000', hold = 2.4, xf = 0.6 }) {
  const n = files.length, plan = planTransitions(n, seed), W = 1080, H = 1920;
  const args = ['-y', '-v', 'error'];
  for (const f of files) args.push('-loop', '1', '-t', String(hold + xf), '-i', f);
  const pad = Array.from({ length: n }, (_, i) => `[${i}:v]scale=${W}:-2,pad=${W}:${H}:0:(${H}-ih)/2:color=${bg.replace('#', '0x')},setsar=1,fps=30,format=yuv420p[v${i}]`);
  let chain = [], last = 'v0';
  for (let i = 1; i < n; i++) {
    const o = i === n - 1 ? 'vout' : `x${i}`;
    chain.push(`[${last}][v${i}]xfade=transition=${plan[i - 1]}:duration=${xf}:offset=${(i * hold).toFixed(2)}[${o}]`); last = o;
  }
  args.push('-filter_complex', [...pad, ...chain].join(';'), '-map', '[vout]', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out);
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('ffmpeg failed: ' + (r.stderr || '').slice(0, 400));
  return { out: path.resolve(out), transitions: plan, seconds: +(n * hold + xf).toFixed(1) };
}
