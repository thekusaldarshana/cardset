// Network safety. Rule: never let a user-supplied URL reach a private network.
// Known gap (documented): DNS rebinding between our check and the browser's own lookup.
import type { LookupAddress } from 'node:dns';
import dns from 'node:dns/promises';
import net from 'node:net';
import { TtlLruCache } from './utils.js';
import { VERSION } from './version.js';

export class BlockedUrlError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'BlockedUrlError';
  }
}

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.');
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) || // link-local + cloud metadata (169.254.169.254)
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224 // multicast + reserved
    );
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l === '::' || l === '::1') return true;
    if (l.startsWith('::ffff:')) {
      const v4 = l.slice(7);
      return net.isIPv4(v4) ? isPrivateIp(v4) : true; // hex-form mapped addr: be conservative
    }
    return /^f[cd]/.test(l) || /^fe[89ab]/.test(l) || l.startsWith('ff');
  }
  return true; // not an IP at all: treat as unsafe
}

// Bounded TTL-LRU cache prevents unbounded growth in long-lived processes (MCP server)
// and limits stale DNS entries to 60s.
const hostCache = new TtlLruCache<string, boolean>(256, 60_000);

export function clearHostCache(): void {
  hostCache.clear();
}

export interface AssertUrlOptions {
  readonly allowLocal?: boolean | undefined;
}

export async function assertPublicUrl(raw: string, { allowLocal = false }: AssertUrlOptions = {}): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new BlockedUrlError(`Not a valid URL: ${raw}`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new BlockedUrlError(`Only http(s) URLs are allowed (got ${u.protocol})`);
  }
  if (allowLocal) return u;
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host.endsWith('.local')
  ) {
    throw new BlockedUrlError(`Blocked local hostname: ${host}`);
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new BlockedUrlError(`Blocked private address: ${host}`);
    return u;
  }
  let ok = hostCache.get(host);
  if (ok === undefined) {
    let addrs: LookupAddress[];
    try {
      addrs = await dns.lookup(host, { all: true });
    } catch {
      throw new BlockedUrlError(`Could not resolve host: ${host}`);
    }
    ok = addrs.length > 0 && addrs.every(a => !isPrivateIp(a.address));
    hostCache.set(host, ok);
  }
  if (!ok) throw new BlockedUrlError(`Host resolves to a private address: ${host}`);
  return u;
}

export interface SafeFetchOptions extends AssertUrlOptions {
  readonly maxBytes?: number | undefined;
  readonly timeout?: number | undefined;
  readonly headers?: Record<string, string> | undefined;
}

export interface SafeFetchResult {
  readonly status: number;
  readonly headers: Headers;
  readonly body: Buffer;
  readonly url: string;
}

/**
 * fetch() with: validation on every redirect hop, a pre-checked & streamed size cap,
 * leak-free redirect body cancellation, and a single bounded total timeout.
 */
export async function safeFetch(
  url: string,
  { allowLocal = false, maxBytes = 3_000_000, timeout = 12_000, headers = {} }: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  let cur = url;
  const deadline = Date.now() + timeout;
  for (let hop = 0; hop < 5; hop++) {
    await assertPublicUrl(cur, { allowLocal });
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error(`Request timed out after ${timeout}ms`);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), remaining);
    try {
      const res = await fetch(cur, {
        redirect: 'manual',
        signal: ctl.signal,
        headers: { 'user-agent': `cardset/${VERSION}`, ...headers },
      });
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) {
        await res.body?.cancel().catch(() => {});
        cur = new URL(loc, cur).href;
        continue;
      }
      const clHeader = res.headers.get('content-length');
      if (clHeader !== null) {
        const declared = Number(clHeader);
        if (Number.isFinite(declared) && declared > maxBytes) {
          await res.body?.cancel().catch(() => {});
          throw new Error(`Response too large (> ${maxBytes} bytes)`);
        }
      }
      if (!res.body) {
        return { status: res.status, headers: res.headers, body: Buffer.alloc(0), url: cur };
      }
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Response too large (> ${maxBytes} bytes)`);
        }
        chunks.push(value);
      }
      return { status: res.status, headers: res.headers, body: Buffer.concat(chunks, total), url: cur };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Too many redirects');
}

export async function toDataUrl(url: string, opts: SafeFetchOptions = {}): Promise<string> {
  const r = await safeFetch(url, { maxBytes: 2_500_000, ...opts });
  if (r.status !== 200) throw new Error(`HTTP ${r.status} for ${url}`);
  let type = (r.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '';
  if (!type.startsWith('image/')) {
    if (/\.svg(\?|$)/i.test(url)) type = 'image/svg+xml';
    else if (/\.ico(\?|$)/i.test(url)) type = 'image/x-icon';
    else throw new Error(`Not an image: ${type}`);
  }
  return `data:${type};base64,${r.body.toString('base64')}`;
}
