import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { VERSION } from './cli/help.mjs';

export const CLOUD_URL = process.env.CARDSET_CLOUD_URL || 'https://opendx.kusaldarshana.com';
const TOKEN_FILE = '.cardset-cloud.json';

export class CloudError extends Error { constructor(m, status) { super(m); this.name = 'CloudError'; this.status = status; } }

const kindOf = name => (name === 'og.png' ? 'og' : /^(year-)?reel\.mp4$/.test(name) ? 'reel' : name === 'carousel.mp4' ? 'carousel' : 'card');

// What goes to the server is exactly the generated media. No HTML: the server renders its own page from the manifest.
export async function buildManifest({ outDir, names, meta, title, description }) {
  const files = [];
  for (const name of names) {
    const buf = await fs.readFile(path.join(outDir, name));
    files.push({ name, kind: kindOf(name), bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), buf });
  }
  const manifest = {
    schema: 1, cliVersion: VERSION, title, description: description || '',
    source: meta.source?.repo ? { kind: 'repo', name: meta.source.repo, url: meta.link } : { kind: 'site', name: new URL(meta.link).host, url: meta.link },
    brand: { accent: meta.brand.accent, bg: meta.brand.bg, mode: meta.brand.mode, font: meta.font.family },
    note: meta.note || undefined,
    files: files.map(({ buf, ...f }) => f),
  };
  return { manifest, files };
}

export async function uploadCreation({ outDir, names, meta, title, description, url = CLOUD_URL, signal }) {
  const { manifest, files } = await buildManifest({ outDir, names, meta, title, description });
  const form = new FormData();
  form.append('manifest', new Blob([JSON.stringify(manifest)], { type: 'application/json' }), 'manifest.json');
  for (const f of files) form.append(f.name, new Blob([f.buf], { type: f.name.endsWith('.mp4') ? 'video/mp4' : 'image/png' }), f.name);
  let res;
  try { res = await fetch(`${url}/api/cardset/creations`, { method: 'POST', body: form, signal: signal || AbortSignal.timeout(120_000), headers: { 'user-agent': `cardset/${VERSION}` } }); }
  catch (e) { throw new CloudError(`Could not reach ${new URL(url).host} (${e.name === 'TimeoutError' ? 'timed out' : e.cause?.code || e.message})`); }
  const body = await res.json().catch(() => null);
  if (res.status === 429) throw new CloudError(`Upload limit reached, try again in ${res.headers.get('retry-after') || 'a while'} seconds`, 429);
  if (!res.ok) throw new CloudError(body?.error?.message || `The server answered ${res.status}`, res.status);
  if (!body?.url || !body?.id) throw new CloudError('Unexpected reply from the server');
  const record = { id: body.id, url: body.url, ogImage: body.ogImage, files: body.files || {}, api: url, createdAt: new Date().toISOString() };
  // The delete token is a secret: keep it next to the output with owner-only permissions, never inside any page or JSON we share.
  await fs.writeFile(path.join(outDir, TOKEN_FILE), JSON.stringify({ ...record, deleteToken: body.deleteToken }, null, 2), { mode: 0o600 });
  return record;
}

export async function deleteCreation(target) {
  const dir = (await fs.stat(target).then(s => s.isDirectory()).catch(() => false)) ? target : path.dirname(target);
  let rec;
  try { rec = JSON.parse(await fs.readFile(path.join(dir, TOKEN_FILE), 'utf8')); }
  catch { throw new CloudError(`No ${TOKEN_FILE} in ${dir}. Run this from, or point it at, the folder cardset created.`); }
  const res = await fetch(`${rec.api}/api/cardset/creations/${rec.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${rec.deleteToken}`, 'user-agent': `cardset/${VERSION}` }, signal: AbortSignal.timeout(30_000) }).catch(e => { throw new CloudError(`Could not reach the server (${e.message})`); });
  if (res.status !== 204 && res.status !== 200 && res.status !== 404) throw new CloudError(`The server answered ${res.status}`, res.status);
  await fs.rm(path.join(dir, TOKEN_FILE), { force: true });
  return rec;
}

export async function readCloudRecord(outDir) {
  try { const { deleteToken, ...rest } = JSON.parse(await fs.readFile(path.join(outDir, TOKEN_FILE), 'utf8')); return rest; } catch { return null; }
}
