// Network safety for v0. Rule: never let a user-supplied URL reach a private network.
// Known gap (documented): DNS rebinding between our check and the browser's own lookup.
import dns from 'node:dns/promises';
import net from 'node:net';

export class BlockedUrlError extends Error {
  constructor(msg) { super(msg); this.name = 'BlockedUrlError'; }
}

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 169 && b === 254) ||            // link-local + cloud metadata (169.254.169.254)
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||  // carrier-grade NAT
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224                               // multicast + reserved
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

const hostCache = new Map();

export async function assertPublicUrl(raw, { allowLocal = false } = {}) {
  let u;
  try { u = new URL(raw); } catch { throw new BlockedUrlError(`Not a valid URL: ${raw}`); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new BlockedUrlError(`Only http(s) URLs are allowed (got ${u.protocol})`);
  }
  if (allowLocal) return u;
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new BlockedUrlError(`Blocked local hostname: ${host}`);
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new BlockedUrlError(`Blocked private address: ${host}`);
    return u;
  }
  let ok = hostCache.get(host);
  if (ok === undefined) {
    let addrs;
    try { addrs = await dns.lookup(host, { all: true }); }
    catch { throw new BlockedUrlError(`Could not resolve host: ${host}`); }
    ok = addrs.length > 0 && addrs.every(a => !isPrivateIp(a.address));
    hostCache.set(host, ok);
  }
  if (!ok) throw new BlockedUrlError(`Host resolves to a private address: ${host}`);
  return u;
}

// fetch() with: validation on every redirect hop, a size cap, and a total timeout.
export async function safeFetch(url, { allowLocal = false, maxBytes = 3_000_000, timeout = 12_000, headers = {} } = {}) {
  let cur = url;
  for (let hop = 0; hop < 5; hop++) {
    await assertPublicUrl(cur, { allowLocal });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeout);
    try {
      const res = await fetch(cur, { redirect: 'manual', signal: ctl.signal, headers: { 'user-agent': 'cardset/0.1', ...headers } });
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) { cur = new URL(loc, cur).href; continue; }
      const reader = res.body.getReader();
      const chunks = []; let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > maxBytes) { reader.cancel(); throw new Error(`Response too large (> ${maxBytes} bytes)`); }
        chunks.push(value);
      }
      return { status: res.status, headers: res.headers, body: Buffer.concat(chunks), url: cur };
    } finally { clearTimeout(timer); }
  }
  throw new Error('Too many redirects');
}

export async function toDataUrl(url, opts = {}) {
  const r = await safeFetch(url, { maxBytes: 2_500_000, ...opts });
  if (r.status !== 200) throw new Error(`HTTP ${r.status} for ${url}`);
  let type = (r.headers.get('content-type') || '').split(';')[0].trim();
  if (!type.startsWith('image/')) {
    if (/\.svg(\?|$)/i.test(url)) type = 'image/svg+xml'; else if (/\.ico(\?|$)/i.test(url)) type = 'image/x-icon'; else throw new Error(`Not an image: ${type}`);
  }
  return `data:${type};base64,${r.body.toString('base64')}`;
}
