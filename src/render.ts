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
 * Groups items by viewport dimensions (e.g. 1080×1350 cards vs 1200×630 OG preview) and renders each
 * dimension group in its own dedicated locked-down BrowserContext with a fixed viewport. This prevents
 * Chromium's headless compositor from corrupting/tiling surfaces when mixed viewports screenshot concurrently,
 * while preserving full bounded-concurrency parallelism across cards of the same size and deterministic output order.
 */
export async function renderAll(
  browser: Browser,
  items: readonly RenderItem[],
  outDir: string,
  { concurrency }: RenderOptions = {},
): Promise<RenderedItem[]> {
  await fs.mkdir(outDir, { recursive: true });
  if (items.length === 0) return [];

  const maxConcurrency = Math.max(1, concurrency ?? Math.min(4, Math.max(2, os.cpus().length)));
  const out = new Array<RenderedItem>(items.length);

  interface IndexedItem {
    readonly idx: number;
    readonly item: RenderItem;
  }

  // Group by WxH while preserving original insertion order of both groups and items.
  const groups = new Map<string, { w: number; h: number; entries: IndexedItem[] }>();
  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx]!;
    const key = `${item.w}x${item.h}`;
    let group = groups.get(key);
    if (!group) {
      group = { w: item.w, h: item.h, entries: [] };
      groups.set(key, group);
    }
    group.entries.push({ idx, item });
  }

  for (const group of groups.values()) {
    const ctx = await browser.newContext({
      viewport: { width: group.w, height: group.h },
      deviceScaleFactor: 1,
    });
    await ctx.route('**/*', route => {
      const u = route.request().url();
      if (/^(data:|about:)/.test(u)) return route.continue();
      return route.abort('blockedbyclient');
    });

    const poolSize = Math.min(group.entries.length, maxConcurrency);
    let cursor = 0;

    try {
      const worker = async (): Promise<void> => {
        const page = await ctx.newPage();
        let needsReset = false;
        try {
          for (;;) {
            const pos = cursor++;
            if (pos >= group.entries.length) break;
            const { idx, item: it } = group.entries[pos]!;
            // Reset document realm on every reuse so prior DOM, decoded images, and window.__ready are cleared.
            if (needsReset) {
              await page.goto('about:blank', { waitUntil: 'load' });
            }
            needsReset = true;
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
  }

  return out;
}
