import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Playwright pins a Chromium build; if it is missing, fall back to any Chromium we can find.
function findChrome() {
  if (process.env.CARDSET_CHROME) return process.env.CARDSET_CHROME;
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
  try {
    const dirs = fs.readdirSync(cache).filter(d => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const d of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const p = path.join(cache, d, sub);
        if (fs.existsSync(p)) return p;
      }
    }
  } catch { /* no cache */ }
  for (const p of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) if (fs.existsSync(p)) return p;
  return null;
}

export class NoBrowserError extends Error { constructor() { super('No Chromium found. cardset renders with a headless Chromium.'); this.name = 'NoBrowserError'; } }

export async function launch() {
  try { return await chromium.launch(); }
  catch {
    const exe = findChrome();
    if (!exe) throw new NoBrowserError();
    return chromium.launch({ executablePath: exe });
  }
}

// Cheap check, no launch: is there a Chromium we could start?
export function browserAvailable() {
  try { if (fs.existsSync(chromium.executablePath())) return true; } catch { /* not installed */ }
  return !!findChrome();
}
