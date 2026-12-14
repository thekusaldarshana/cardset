import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Writable } from 'node:stream';
import type { Browser } from 'playwright-core';
import { APPLY_JS, CAROUSEL_CSS } from './carousel.js';
import { esc } from './templates.js';
import type { CarouselVideoResult } from './types.js';

export interface TimelineOptions {
  readonly hold: number;
  readonly move: number;
  readonly fps: number;
}

/**
 * One full turn of the coverflow as an MP4. The page is posed frame by frame (t is a plain number), then ffmpeg encodes
 * the frames. Same input, same frames: no clock, no randomness. Silent, like the reel.
 */
export function turnTimeline(n: number, { hold, move, fps }: TimelineOptions): number[] {
  const per = Math.round((hold + move) * fps);
  const mv = Math.max(1, Math.round(move * fps));
  const heldFrames = per - mv;
  const frames = new Array<number>(n * per);
  let idx = 0;
  for (let c = 0; c < n; c++) {
    for (let f = 0; f < per; f++) {
      if (f < heldFrames) {
        frames[idx++] = c;
        continue;
      }
      const p = (f - heldFrames + 1) / mv;
      frames[idx++] = c + (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
    }
  }
  return frames;
}

/**
 * Waits for a writable stream to drain (or close/error) or for the consumer process to exit,
 * always detaching all event listeners on settlement so no listeners leak or reject unhandled.
 */
function waitForDrainOrExit(stream: Writable, exitPromise: Promise<unknown>): Promise<void> {
  return new Promise<void>(resolve => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      stream.off('drain', finish);
      stream.off('close', finish);
      stream.off('error', finish);
      resolve();
    };
    stream.once('drain', finish);
    stream.once('close', finish);
    stream.once('error', finish);
    void exitPromise.then(finish, finish);
  });
}

export interface RenderCarouselVideoOptions {
  readonly cards: readonly string[];
  readonly out: string;
  readonly bg?: string | undefined;
  readonly fg?: string | undefined;
  readonly muted?: string | undefined;
  readonly caption?: string | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly fps?: number | undefined;
  readonly onProgress?: ((fraction: number) => void) | undefined;
}

/**
 * Renders the coverflow video with:
 * 1. Frame deduplication: static held frames reuse the exact JPEG Buffer (>55% fewer Chromium screenshots).
 * 2. Zero-temp-file streaming: JPEG frames are piped directly to ffmpeg stdin with backpressure (O(1) RAM, 0 temp disk I/O),
 *    so encoding overlaps in parallel with browser rendering.
 */
export async function renderCarouselVideo(
  browser: Browser,
  {
    cards,
    out,
    bg = '#000',
    fg = '#fff',
    muted = '#999',
    caption = '',
    width = 1280,
    height = 720,
    fps = 30,
    onProgress = () => {},
  }: RenderCarouselVideoOptions,
): Promise<CarouselVideoResult> {
  const n = cards.length;
  const hold = n > 8 ? 0.5 : 0.9;
  const move = 0.7;
  const timeline = turnTimeline(n, { hold, move, fps });
  const cardW = Math.round(height * 0.56 * 0.8); // centre card (x1.12) fills ~63% of height
  const items = await Promise.all(
    cards.map(async f => `data:image/png;base64,${(await fs.readFile(f)).toString('base64')}`),
  );
  const html = `<!doctype html><meta charset="utf-8"><style>
:root{--line:#ffffff22;--fg:${fg};--accent:${fg};--muted:${muted}}html,body{margin:0;background:${bg};overflow:hidden}
.stage{position:absolute;inset:0 0 56px 0;perspective:${Math.round((1500 * cardW) / 290)}px;--w:${cardW}px}.cc-track{position:absolute;inset:0;transform-style:preserve-3d}
${CAROUSEL_CSS.split('.cc-controls')[0]}
.cap{position:absolute;left:0;right:0;bottom:16px;text-align:center;font:600 20px system-ui,sans-serif;color:${muted};letter-spacing:.02em}</style>
<div class="stage"><div class="cc-track">${items.map(s => `<figure class="cc-card"><img src="${s}" alt=""></figure>`).join('')}</div></div><div class="cap">${esc(caption)}</div>
<script>${APPLY_JS}
const cards=[...document.querySelectorAll('.cc-card')];window.__setT=t=>applyPoses(cards,t,${cardW});window.__setT(0);window.__ready=true;</script>`;

  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  await ctx.route('**/*', r => (/^(data:|about:)/.test(r.request().url()) ? r.continue() : r.abort('blockedbyclient')));

  const ff = spawn(
    'ffmpeg',
    [
      '-y',
      '-v',
      'error',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      '-framerate',
      String(fps),
      '-i',
      'pipe:0',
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
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  );

  let stderr = '';
  ff.stderr.on('data', (chunk: Buffer) => {
    if (stderr.length < 4096) stderr += chunk.toString('utf8');
  });
  ff.stdin.on('error', () => {
    // EPIPE handled via ffExit below
  });

  let ffFinished = false;
  const ffExit = new Promise<{ code: number | null; err?: Error }>(resolve => {
    ff.on('error', err => {
      ffFinished = true;
      resolve({ code: -1, err });
    });
    ff.on('close', code => {
      ffFinished = true;
      resolve({ code });
    });
  });

  try {
    const page = await ctx.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true);

    let prevT = Number.NaN;
    let prevBuf: Buffer | null = null;

    for (let i = 0; i < timeline.length; i++) {
      if (ffFinished) break;
      const t = timeline[i]!;
      if (prevBuf === null || t !== prevT) {
        await page.evaluate(val => window.__setT?.(val), t);
        prevBuf = await page.screenshot({ type: 'jpeg', quality: 92 });
        prevT = t;
      }
      if (!ff.stdin.write(prevBuf)) {
        await waitForDrainOrExit(ff.stdin, ffExit);
      }
      if (i % 15 === 0) onProgress(i / timeline.length);
    }
    ff.stdin.end();
  } catch (err) {
    ff.stdin.destroy();
    if (!ffFinished) ff.kill('SIGKILL');
    throw err;
  } finally {
    await ctx.close();
  }

  const exit = await ffExit;
  if (exit.err) throw new Error(`ffmpeg failed: ${exit.err.message}`);
  if (exit.code !== 0) throw new Error(`ffmpeg failed: ${stderr.slice(0, 400)}`);

  return { out: path.resolve(out), seconds: +(timeline.length / fps).toFixed(1), frames: timeline.length, cards: n };
}
