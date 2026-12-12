import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { APPLY_JS, CAROUSEL_CSS } from './carousel.mjs';
import { esc } from './templates.mjs';

// One full turn of the coverflow as an MP4. The page is posed frame by frame (t is a plain number), then ffmpeg encodes
// the frames. Same input, same frames: no clock, no randomness. Silent, like the reel.
export function turnTimeline(n, { hold, move, fps }) {
  const frames = [], per = Math.round((hold + move) * fps), mv = Math.max(1, Math.round(move * fps));
  for (let c = 0; c < n; c++) {
    for (let f = 0; f < per; f++) {
      const heldFrames = per - mv;
      if (f < heldFrames) { frames.push(c); continue; }
      const p = (f - heldFrames + 1) / mv;
      frames.push(c + (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2));
    }
  }
  return frames;
}

export async function renderCarouselVideo(browser, { cards, out, bg = '#000', fg = '#fff', muted = '#999', caption = '', width = 1280, height = 720, fps = 30, onProgress = () => {} }) {
  const n = cards.length;
  const hold = n > 8 ? 0.5 : 0.9, move = 0.7;
  const timeline = turnTimeline(n, { hold, move, fps });
  const cardW = Math.round(height * 0.56 * 0.8); // card width so that the centre card (x1.12) fills ~63% of the height
  const items = await Promise.all(cards.map(async f => `data:image/png;base64,${(await fs.readFile(f)).toString('base64')}`));
  const html = `<!doctype html><meta charset="utf-8"><style>
:root{--line:#ffffff22;--fg:${fg};--accent:${fg};--muted:${muted}}html,body{margin:0;background:${bg};overflow:hidden}
.stage{position:absolute;inset:0 0 56px 0;perspective:${Math.round(1500 * cardW / 290)}px;--w:${cardW}px}.cc-track{position:absolute;inset:0;transform-style:preserve-3d}
${CAROUSEL_CSS.split('.cc-controls')[0]}
.cap{position:absolute;left:0;right:0;bottom:16px;text-align:center;font:600 20px system-ui,sans-serif;color:${muted};letter-spacing:.02em}</style>
<div class="stage"><div class="cc-track">${items.map(s => `<figure class="cc-card"><img src="${s}" alt=""></figure>`).join('')}</div></div><div class="cap">${esc(caption)}</div>
<script>${APPLY_JS}
const cards=[...document.querySelectorAll('.cc-card')];window.__setT=t=>applyPoses(cards,t,${cardW});window.__setT(0);window.__ready=true;</script>`;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  await ctx.route('**/*', r => (/^(data:|about:)/.test(r.request().url()) ? r.continue() : r.abort('blockedbyclient')));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cardset-turn-'));
  try {
    const page = await ctx.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true);
    for (let i = 0; i < timeline.length; i++) {
      await page.evaluate(t => window.__setT(t), timeline[i]);
      await page.screenshot({ path: path.join(dir, `f${String(i).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92 });
      if (i % 15 === 0) onProgress(i / timeline.length);
    }
  } finally { await ctx.close(); }
  try {
    const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(fps), '-i', path.join(dir, 'f%05d.jpg'), '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('ffmpeg failed: ' + (r.stderr || '').slice(0, 400));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
  return { out: path.resolve(out), seconds: +(timeline.length / fps).toFixed(1), frames: timeline.length, cards: n };
}
