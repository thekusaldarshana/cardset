import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Browser } from 'playwright-core';
import type { RenderedItem, RenderItem } from './types.js';

declare global {
  interface Window {
    __ready?: boolean;
    __issues?: string[];
    __setT?: (t: number) => void;
  }
}

export interface RenderOptions {
  /** Maximum concurrent Chromium pages in the pool. Defaults to min(4, cpuCount). */
  readonly concurrency?: number | undefined;
}

/**
 * The render page contains text scraped from third-party sites, so lock it down:
 * it may only load data: (and about:) URIs. Nothing it contains can phone home or touch a private network.
 *
 * Uses a bounded pool of reusable pages inside the locked-down BrowserContext so multi-card packs
 * render ~3x faster while keeping peak browser memory strictly bounded and output order deterministic.
 */
export async function renderAll(
  browser: Browser,
  items: readonly RenderItem[],
  outDir: string,
  { concurrency }: RenderOptions = {},
): Promise<RenderedItem[]> {
  await fs.mkdir(outDir, { recursive: true });
  if (items.length === 0) return [];

  const ctx = await browser.newContext({ deviceScaleFactor: 1 });
  await ctx.route('**/*', route => {
    const u = route.request().url();
    if (/^(data:|about:)/.test(u)) return route.continue();
    return route.abort('blockedbyclient');
  });

  const out = new Array<RenderedItem>(items.length);
  const poolSize = Math.min(
    items.length,
    Math.max(1, concurrency ?? Math.min(4, Math.max(2, os.cpus().length))),
  );
  let nextIdx = 0;

  try {
    const worker = async (): Promise<void> => {
      const page = await ctx.newPage();
      let curW = -1;
      let curH = -1;
      try {
        for (;;) {
          const idx = nextIdx++;
          if (idx >= items.length) break;
          const it = items[idx]!;
          if (it.w !== curW || it.h !== curH) {
            await page.setViewportSize({ width: it.w, height: it.h });
            curW = it.w;
            curH = it.h;
          }
          // Reset document realm so previous card DOM/decoded images and __ready state are released cleanly.
          if (idx >= poolSize) {
            await page.goto('about:blank', { waitUntil: 'load' });
          }
          await page.setContent(it.html, { waitUntil: 'load', timeout: 20_000 });
          await page.waitForFunction(() => window.__ready === true, null, { timeout: 15_000 }).catch(() => {});
          const issues = await page.evaluate(() => window.__issues || []);
          const file = path.join(outDir, it.file);
          await page.screenshot({ path: file, type: 'png', clip: { x: 0, y: 0, width: it.w, height: it.h } });
          out[idx] = { id: it.id, file, w: it.w, h: it.h, issues, set: it.set, label: it.label };
        }
      } finally {
        await page.close();
      }
    };

    await Promise.all(Array.from({ length: poolSize }, worker));
  } finally {
    await ctx.close();
  }

  return out;
}
