import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { ReelResult } from './types.js';

// Transitions are chosen by a seeded PRNG (seed = SHA-256 of the pack name unless given), so the same pack always
// yields the same reel, byte-for-byte on the same ffmpeg, yet different packs look different. Silent by design (no music licensing).
const TRANSITIONS = [
  'fade',
  'wipeleft',
  'wiperight',
  'slideup',
  'slidedown',
  'circleopen',
  'circleclose',
  'radial',
  'smoothleft',
  'smoothright',
  'zoomin',
  'pixelize',
  'diagtl',
  'diagbr',
  'horzopen',
  'vertopen',
  'dissolve',
  'squeezev',
] as const;

function rng(seedStr: string): () => number {
  // mulberry32
  let a = createHash('sha256').update(seedStr).digest().readUInt32LE(0);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function planTransitions(n: number, seed: string): string[] {
  const r = rng(seed);
  const out: string[] = [];
  let prev: string | null = null;
  for (let i = 0; i < n - 1; i++) {
    let t: string;
    do {
      t = TRANSITIONS[Math.floor(r() * TRANSITIONS.length)]!;
    } while (t === prev);
    out.push(t);
    prev = t;
  }
  return out;
}

export interface MakeReelOptions {
  readonly files: readonly string[];
  readonly out: string;
  readonly seed: string;
  readonly bg?: string | undefined;
  readonly hold?: number | undefined;
  readonly xf?: number | undefined;
}

export async function makeReel({
  files,
  out,
  seed,
  bg = '#000000',
  hold = 2.4,
  xf = 0.6,
}: MakeReelOptions): Promise<ReelResult> {
  const n = files.length;
  const plan = planTransitions(n, seed);
  const W = 1080;
  const H = 1920;
  const args: string[] = ['-y', '-v', 'error'];
  for (let i = 0; i < n; i++) {
    args.push('-loop', '1', '-t', String(hold + xf), '-i', files[i]!);
  }
  const padColor = bg.replace('#', '0x');
  const pad = Array.from(
    { length: n },
    (_, i) => `[${i}:v]scale=${W}:-2,pad=${W}:${H}:0:(${H}-ih)/2:color=${padColor},setsar=1,fps=30,format=yuv420p[v${i}]`,
  );
  const chain: string[] = [];
  let last = 'v0';
  for (let i = 1; i < n; i++) {
    const o = i === n - 1 ? 'vout' : `x${i}`;
    chain.push(`[${last}][v${i}]xfade=transition=${plan[i - 1]}:duration=${xf}:offset=${(i * hold).toFixed(2)}[${o}]`);
    last = o;
  }
  args.push(
    '-filter_complex',
    [...pad, ...chain].join(';'),
    '-map',
    n > 1 ? '[vout]' : '[v0]',
    '-c:v',
    'libx264',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-an',
    out,
  );

  // Non-blocking spawn keeps the event loop responsive and caps stderr memory at 4 KB.
  await new Promise<void>((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString('utf8');
    });
    child.on('error', err => reject(new Error(`ffmpeg failed: ${err.message}`)));
    child.on('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg failed: ${stderr.slice(0, 400)}`));
    });
  });

  return { out: path.resolve(out), transitions: plan, seconds: +(n * hold + xf).toFixed(1) };
}
