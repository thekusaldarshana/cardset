import fs from 'node:fs/promises';
import path from 'node:path';

// The render page contains text scraped from third-party sites, so lock it down:
// it may only load data: URIs. Nothing it contains can phone home or touch a private network.
export async function renderAll(browser, items, outDir) {
  await fs.mkdir(outDir, { recursive: true });
  const ctx = await browser.newContext({ deviceScaleFactor: 1 });
  await ctx.route('**/*', route => {
    const u = route.request().url();
    if (/^(data:|about:)/.test(u)) return route.continue();
    return route.abort('blockedbyclient');
  });
  const out = [];
  try {
    for (const it of items) {
      const page = await ctx.newPage();
      await page.setViewportSize({ width: it.w, height: it.h });
      await page.setContent(it.html, { waitUntil: 'load', timeout: 20_000 });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 15_000 }).catch(() => {});
      const issues = await page.evaluate(() => window.__issues || []);
      const file = path.join(outDir, it.file);
      await page.screenshot({ path: file, type: 'png', clip: { x: 0, y: 0, width: it.w, height: it.h } });
      out.push({ id: it.id, file, w: it.w, h: it.h, issues });
      await page.close();
    }
  } finally { await ctx.close(); }
  return out;
}
