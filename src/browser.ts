import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser } from 'playwright-core';

// Playwright pins a Chromium build; if it is missing, fall back to any Chromium we can find.
function findChrome(): string | null {
  if (process.env.CARDSET_CHROME) return process.env.CARDSET_CHROME;
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
  try {
    const dirs = fs
      .readdirSync(cache)
      .filter(d => /^chromium-\d+$/.test(d))
      .sort()
      .reverse();
    for (const d of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const p = path.join(cache, d, sub);
        if (fs.existsSync(p)) return p;
      }
    }
  } catch {
    // no cache
  }
  for (const p of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export class NoBrowserError extends Error {
  constructor() {
    super('No Chromium found. cardset renders with a headless Chromium.');
    this.name = 'NoBrowserError';
  }
}

function isWritableDir(dir: string): boolean {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function launchEnv(): NodeJS.ProcessEnv | undefined {
  // POSIX Unix domain sockets have a 108-byte sun_path limit; long TMPDIR values crash Chromium's SingletonSocket.
  if (process.platform !== 'win32' && (process.env.TMPDIR?.length ?? 0) > 50 && isWritableDir('/tmp')) {
    return { ...process.env, TMPDIR: '/tmp' };
  }
  return undefined;
}

export async function launch(): Promise<Browser> {
  const env = launchEnv();
  try {
    return await chromium.launch(env ? { env } : undefined);
  } catch {
    const exe = findChrome();
    if (!exe) throw new NoBrowserError();
    return chromium.launch({ executablePath: exe, ...(env ? { env } : {}) });
  }
}

// Cheap check, no launch: is there a Chromium we could start?
export function browserAvailable(): boolean {
  try {
    if (fs.existsSync(chromium.executablePath())) return true;
  } catch {
    // not installed
  }
  return findChrome() !== null;
}

/**
 * Resolves the bundled playwright-core CLI entrypoint safely under Node's package "exports" map.
 * playwright-core@^1.66 exports "./package.json" (not "./cli.js"), so we read its "bin" field.
 */
export function resolvePlaywrightCli(): string {
  const req = createRequire(import.meta.url);
  const pkgPath = req.resolve('playwright-core/package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
    bin?: string | Record<string, string>;
  };
  const binRel =
    typeof pkg.bin === 'string'
      ? pkg.bin
      : pkg.bin?.['playwright-core'] ?? Object.values(pkg.bin ?? {})[0] ?? 'cli.js';
  const cliPath = path.resolve(path.dirname(pkgPath), binRel);
  if (!fs.existsSync(cliPath)) {
    throw new Error(`playwright-core CLI not found at ${cliPath}`);
  }
  return cliPath;
}
