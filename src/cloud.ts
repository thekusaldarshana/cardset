import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  BrandMode,
  CloudFileKind,
  CloudManifest,
  CloudManifestFile,
  CloudRecord,
  ProjectLink,
} from './types.js';
import { getErrorCode, getErrorMessage, getErrorName } from './utils.js';
import { VERSION } from './version.js';

export const CLOUD_URL = process.env.CARDSET_CLOUD_URL || 'https://opendx.kusaldarshana.com';
export const LIMITS = {
  png: 5 * 1_048_576,
  mp4: 30 * 1_048_576,
  total: 60 * 1_048_576,
  files: 24,
} as const;

const mb = (n: number): string => `${(n / 1_048_576).toFixed(1)} MB`;

export class CloudError extends Error {
  readonly status: number | undefined;

  constructor(m: string, status?: number) {
    super(m);
    this.name = 'CloudError';
    this.status = status;
  }
}

const kindOf = (name: string): CloudFileKind =>
  name === 'og.png' ? 'og' : /^reel\.mp4$/.test(name) ? 'reel' : name === 'carousel.mp4' ? 'carousel' : 'card';

/**
 * Computes SHA-256 in O(1) memory (64 KB stream chunks) so large video packs never hold 60 MB in RAM at once.
 */
async function hashFileStream(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export interface ManifestMetaInput {
  readonly link: string;
  readonly source?: { readonly repo?: string | undefined; readonly url?: string | undefined } | undefined;
  readonly brand: {
    readonly accent: string;
    readonly bg: string;
    readonly mode: BrandMode;
    readonly fg?: string | undefined;
    readonly muted?: string | undefined;
    readonly line?: string | undefined;
    readonly onAccent?: string | undefined;
  };
  readonly font: { readonly family: string };
  readonly note?: string | undefined;
}

export interface BuildManifestParams {
  readonly outDir: string;
  readonly names: readonly string[];
  readonly meta: ManifestMetaInput;
  readonly title: string;
  readonly description?: string | undefined;
  readonly links?: readonly ProjectLink[] | undefined;
}

export interface StagedCloudFile extends CloudManifestFile {
  readonly filePath: string;
}

export interface BuiltManifest {
  readonly manifest: CloudManifest;
  readonly files: StagedCloudFile[];
}

// What goes to the server is exactly the generated media. No HTML: the server renders its own page from the manifest.
export async function buildManifest({
  outDir,
  names,
  meta,
  title,
  description,
  links = [],
}: BuildManifestParams): Promise<BuiltManifest> {
  if (names.length > LIMITS.files) {
    throw new CloudError(`${names.length} files is over the online limit of ${LIMITS.files}. Nothing was uploaded.`);
  }

  const files: StagedCloudFile[] = [];
  let total = 0;

  for (let i = 0; i < names.length; i++) {
    const name = names[i]!;
    const filePath = path.join(outDir, name);
    const stat = await fs.stat(filePath);
    const isVideo = name.endsWith('.mp4');
    const cap = isVideo ? LIMITS.mp4 : LIMITS.png;
    if (stat.size > cap) {
      throw new CloudError(
        `${name} is ${mb(stat.size)}; the online limit is ${mb(cap)} per ${isVideo ? 'video' : 'image'}. Nothing was uploaded.`,
      );
    }
    total += stat.size;
    if (total > LIMITS.total) {
      throw new CloudError(
        `The pack is ${mb(total)}; the online limit is ${mb(LIMITS.total)} in total. Nothing was uploaded.`,
      );
    }
    const sha256 = await hashFileStream(filePath);
    files.push({ name, kind: kindOf(name), bytes: stat.size, sha256, filePath });
  }

  const manifest: CloudManifest = {
    schema: 1,
    cliVersion: VERSION,
    title,
    description: description || '',
    source: meta.source?.repo
      ? { kind: 'repo', name: meta.source.repo, url: meta.link }
      : { kind: 'site', name: new URL(meta.link).host, url: meta.link },
    brand: {
      accent: meta.brand.accent,
      bg: meta.brand.bg,
      mode: meta.brand.mode,
      font: meta.font.family,
      fg: meta.brand.fg ?? '',
      muted: meta.brand.muted ?? '',
      line: meta.brand.line ?? '',
      onAccent: meta.brand.onAccent ?? '',
    },
    links: links.slice(0, 6).map(l => ({ label: l.label, url: l.url })),
    note: meta.note || undefined,
    files: files.map(({ filePath: _fp, ...f }) => f),
  };
  return { manifest, files };
}

interface UploadTicketTarget {
  readonly url: string;
  readonly method?: string | undefined;
  readonly fields?: Record<string, string> | undefined;
  readonly fileField?: string | undefined;
}

interface CreateTicketResponse {
  readonly id?: string;
  readonly deleteToken?: string;
  readonly uploads?: Record<string, UploadTicketTarget>;
  readonly finalize?: {
    readonly url: string;
    readonly method?: string | undefined;
    readonly headers?: Record<string, string> | undefined;
  };
}

interface FinalizeResponse {
  readonly id?: string;
  readonly url?: string;
  readonly ogImage?: string;
  readonly files?: Record<string, unknown>;
  readonly deleteToken?: string;
}

export interface UploadCreationParams extends BuildManifestParams {
  readonly url?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((done: number, total: number) => void) | undefined;
}

const RETRY_CODES = new Set(['UND_ERR_CONNECT_TIMEOUT', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'ETIMEDOUT']);

// Direct upload (contract v1): 1) POST the manifest, get one signed ticket per file; 2) send each file straight to storage
// (Vercel functions cap request bodies at 4.5 MB, a pack with video is bigger); 3) finalize, the server validates every
// file (size, sha256, magic bytes, dimensions) before anything is published.
export async function uploadCreation({
  outDir,
  names,
  meta,
  title,
  description,
  links,
  url = CLOUD_URL,
  signal,
  onProgress = () => {},
}: UploadCreationParams): Promise<CloudRecord> {
  const { manifest, files } = await buildManifest({ outDir, names, meta, title, description, links });
  const ua = { 'user-agent': `cardset/${VERSION}` };

  const api = async (u: string, init: RequestInit): Promise<Response> => {
    // A host with several addresses can have one that is unreachable from here (seen: a CDN IP that times out on connect).
    // A connect failure means no request was sent, so trying again is safe and usually lands on a working address.
    for (let attempt = 1; ; attempt++) {
      try {
        return await fetch(u, {
          ...init,
          signal: signal || AbortSignal.timeout(120_000),
          headers: { ...ua, ...(init.headers as Record<string, string> | undefined) },
        });
      } catch (e) {
        const code = getErrorCode(e);
        if (attempt < 8 && code && RETRY_CODES.has(code) && !signal?.aborted) continue;
        throw new CloudError(
          `Cardset Cloud is not reachable right now (${getErrorName(e) === 'TimeoutError' ? 'the connection timed out' : code || 'network error'}). Check your connection and try again.`,
        );
      }
    }
  };

  const fail = async (res: Response, what: string): Promise<never> => {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (res.status === 429) {
      throw new CloudError(
        `Cardset Cloud upload limit reached. Try again in ${res.headers.get('retry-after') || 'a while'} seconds.`,
        429,
      );
    }
    throw new CloudError(
      body?.error?.message || `${what}: Cardset Cloud returned an error (${res.status}). Try again in a moment.`,
      res.status,
    );
  };

  const create = await api(`${url}/api/cardset/creations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(manifest),
  });
  if (create.status !== 202) return fail(create, 'Could not start the upload');
  const ticket = (await create.json().catch(() => null)) as CreateTicketResponse | null;
  if (!ticket?.id || !ticket.uploads || !ticket.finalize) {
    throw new CloudError('Cardset Cloud sent an unexpected reply. Try again in a moment.');
  }

  const cleanup = (): Promise<unknown> =>
    api(`${url}/api/cardset/creations/${ticket.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${ticket.deleteToken ?? ''}` },
    }).catch(() => {});

  try {
    let done = 0;
    let nextIdx = 0;
    const uploads = ticket.uploads;
    const worker = async (): Promise<void> => {
      for (;;) {
        const idx = nextIdx++;
        if (idx >= files.length) break;
        const f = files[idx]!;
        const t = uploads[f.name];
        if (!t) throw new CloudError(`Cardset Cloud did not accept ${f.name}. Try again in a moment.`);
        // Read file lazily right before upload so memory is released immediately once this file finishes.
        const buf = await fs.readFile(f.filePath);
        const form = new FormData();
        for (const [k, v] of Object.entries(t.fields || {})) form.append(k, String(v));
        form.append(
          t.fileField || 'file',
          new Blob([new Uint8Array(buf)], { type: f.name.endsWith('.mp4') ? 'video/mp4' : 'image/png' }),
          f.name,
        );
        const r = await api(t.url, { method: t.method || 'POST', body: form });
        await r.body?.cancel().catch(() => {});
        if (!r.ok) {
          throw new CloudError(
            `Cardset Cloud could not accept ${f.name} (error ${r.status}). Try again in a moment.`,
            r.status,
          );
        }
        onProgress(++done, files.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, files.length) }, worker));

    const fin = await api(ticket.finalize.url, {
      method: ticket.finalize.method || 'POST',
      headers: ticket.finalize.headers || {},
    });
    if (fin.status !== 201 && fin.status !== 200) return await fail(fin, 'Could not finish the upload');
    const body = (await fin.json().catch(() => null)) as FinalizeResponse | null;
    if (!body?.url || !body?.id) {
      throw new CloudError('Cardset Cloud sent an unexpected reply. Try again in a moment.');
    }

    const record: CloudRecord = {
      id: body.id,
      url: body.url,
      ogImage: body.ogImage ?? '',
      files: body.files || {},
      api: url,
      createdAt: new Date().toISOString(),
    };
    const token = body.deleteToken || ticket.deleteToken || '';
    // The token is shown once and the server keeps only its hash: persist it before anything else can fail.
    const registryError = await saveCreation({
      id: record.id,
      url: record.url,
      token,
      createdAt: record.createdAt,
      source: manifest.source.name,
      api: record.api,
    });
    if (registryError) record.notes = [registryError];
    // Non-enumerable: spreading or JSON.stringify of the record can never leak it into a page, a log or a tool result.
    Object.defineProperty(record, 'deleteToken', { value: token, enumerable: false });
    return record;
  } catch (e) {
    await cleanup();
    throw e;
  }
}

// ---------------------------------------------------------------- local registry (per user, owner-only)
export interface RegistryEntry {
  readonly url: string;
  readonly token: string;
  readonly createdAt: string;
  readonly source?: string | undefined;
  readonly api?: string | undefined;
}

export interface CreationRegistry {
  readonly version: number;
  readonly creations: Record<string, RegistryEntry>;
}

export interface ListedCreation {
  readonly id: string;
  readonly url: string;
  readonly createdAt: string;
  readonly source?: string | undefined;
}

export function registryPath(): string {
  const dir =
    process.env.CARDSET_CONFIG_DIR ||
    path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'cardset');
  return path.join(dir, 'creations.json');
}

export async function readRegistry(): Promise<CreationRegistry> {
  try {
    const j = JSON.parse(await fs.readFile(registryPath(), 'utf8')) as Partial<CreationRegistry> | null;
    return j && typeof j.creations === 'object' && j.creations
      ? { version: typeof j.version === 'number' ? j.version : 1, creations: j.creations }
      : { version: 1, creations: {} };
  } catch {
    return { version: 1, creations: {} };
  }
}

async function writeRegistry(reg: CreationRegistry): Promise<void> {
  const file = registryPath();
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(reg, null, 2), { mode: 0o600 });
  await fs.chmod(tmp, 0o600);
  await fs.rename(tmp, file);
}

export interface SaveCreationInput {
  readonly id: string;
  readonly url: string;
  readonly token: string;
  readonly createdAt: string;
  readonly source?: string | undefined;
  readonly api?: string | undefined;
}

export async function saveCreation({
  id,
  url,
  token,
  createdAt,
  source,
  api,
}: SaveCreationInput): Promise<string | undefined> {
  try {
    const reg = await readRegistry();
    reg.creations[id] = { url, token, createdAt, source, api };
    await writeRegistry(reg);
    return undefined;
  } catch (e) {
    return `Could not save the delete token to ${registryPath()} (${getErrorMessage(e)}). It is still in this folder's cardset.json: keep that file.`;
  }
}

export async function removeCreation(id: string): Promise<boolean> {
  const reg = await readRegistry();
  if (!(id in reg.creations)) return false;
  delete reg.creations[id];
  await writeRegistry(reg);
  return true;
}

export async function listCreations(): Promise<ListedCreation[]> {
  const reg = await readRegistry();
  return Object.entries(reg.creations)
    .map(([id, c]) => ({ id, url: c.url, createdAt: c.createdAt, source: c.source }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

// ---------------------------------------------------------------- delete
const ID_RE = /^[a-z0-9]{12}$/;

// A bare id, or a creation URL on our own host. Anything else is refused; the request is always built from the id alone.
export function parseTarget(input: unknown, base: string = CLOUD_URL): string {
  const s = String(input ?? '').trim();
  if (ID_RE.test(s)) return s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new CloudError('Give the creation link or its 12-character id.');
  }
  const m = /^\/cardset\/creations\/([a-z0-9]{12})(?:\/[A-Za-z0-9._-]{1,64})?\/?$/.exec(u.pathname);
  const baseOrigin = new URL(base).origin;
  if (u.origin !== baseOrigin || u.username || u.password || !m || !m[1]) {
    throw new CloudError(`Not a cardset creation link (expected ${baseOrigin}/cardset/creations/<id>).`);
  }
  return m[1];
}

const TOKEN_RE = /^[A-Za-z0-9_.~-]{8,256}$/;

export interface FindTokenOptions {
  readonly token?: string | null | undefined;
  readonly env?: NodeJS.ProcessEnv | Record<string, string | undefined> | undefined;
  readonly dirs?: readonly string[] | undefined;
}

export interface FoundToken {
  readonly token: string;
  readonly source: string;
}

// Token lookup order: --token, CARDSET_DELETE_TOKEN, the per-user registry, then a cardset.json whose cloud.id matches.
export async function findToken(
  id: string,
  { token, env = process.env, dirs = [] }: FindTokenOptions = {},
): Promise<FoundToken | null> {
  const ok = (t: string | null | undefined): string | null => (t && TOKEN_RE.test(t) ? t : null);
  if (token !== undefined && token !== null) {
    const t = ok(token);
    if (!t) throw new CloudError('That --token does not look like a delete token.');
    return { token: t, source: '--token' };
  }
  if (env.CARDSET_DELETE_TOKEN) {
    const t = ok(env.CARDSET_DELETE_TOKEN);
    if (!t) throw new CloudError('CARDSET_DELETE_TOKEN does not look like a delete token.');
    return { token: t, source: 'CARDSET_DELETE_TOKEN' };
  }
  const reg = (await readRegistry()).creations[id];
  const regTok = ok(reg?.token);
  if (regTok) return { token: regTok, source: 'registry' };
  for (let i = 0; i < dirs.length; i++) {
    const file = path.join(dirs[i]!, 'cardset.json');
    try {
      const j = JSON.parse(await fs.readFile(file, 'utf8')) as { cloud?: { id?: string; deleteToken?: string } };
      const fileTok = j.cloud?.id === id ? ok(j.cloud.deleteToken) : null;
      if (fileTok) return { token: fileTok, source: file };
    } catch {
      // next
    }
  }
  return null;
}

export const LOST_TOKEN_HELP = (id: string): string =>
  `Lost the token? Email kusal@kusaldarshana.com with the link and prove you control the source: a file cardset-remove-${id}.txt in the repo's default branch, or at /.well-known/cardset-remove-${id}.txt on the site.`;

export interface DeleteRemoteOptions {
  readonly base?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export interface DeleteRemoteResult {
  readonly outcome: 'deleted' | 'gone' | 'network' | 'error';
  readonly status: number;
  readonly message: string;
  readonly hint?: string | undefined;
}

// One DELETE call, mapped to a plain outcome. fetchImpl is injectable for tests.
export async function deleteRemote(
  id: string,
  token: string,
  { base = CLOUD_URL, fetchImpl = fetch }: DeleteRemoteOptions = {},
): Promise<DeleteRemoteResult> {
  let res: Response;
  try {
    res = await fetchImpl(`${base}/api/cardset/creations/${id}`, {
      method: 'DELETE',
      redirect: 'error',
      headers: { authorization: `Bearer ${token}`, 'user-agent': `cardset/${VERSION}` },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    const code = getErrorCode(e);
    return {
      outcome: 'network',
      status: 0,
      message: `Cardset Cloud is not reachable right now (${getErrorName(e) === 'TimeoutError' ? 'the connection timed out' : code || 'network error'}). Nothing was changed; check your connection and run the command again.`,
    };
  }
  await res.body?.cancel().catch(() => {});
  const s = res.status;
  if (s === 200) {
    return {
      outcome: 'deleted',
      status: s,
      message:
        'Deleted. Cached copies of the page and files can linger for up to 5 minutes, and previews other sites already fetched are out of our hands.',
    };
  }
  if (s === 404) return { outcome: 'gone', status: s, message: 'Already deleted, or it never existed. Nothing to do.' };
  if (s === 401) {
    return {
      outcome: 'error',
      status: s,
      message: 'Cardset Cloud did not receive a delete token.',
      hint: LOST_TOKEN_HELP(id),
    };
  }
  if (s === 403) {
    return {
      outcome: 'error',
      status: s,
      message: 'That token is not the delete token for this creation.',
      hint: LOST_TOKEN_HELP(id),
    };
  }
  if (s === 429) {
    const ra = res.headers.get('retry-after');
    return {
      outcome: 'error',
      status: s,
      message: `Rate limited. Try again ${ra ? `in ${ra} seconds` : 'in a little while'}.`,
    };
  }
  if (s >= 500) {
    return {
      outcome: 'error',
      status: s,
      message: `Cardset Cloud had a problem (${s}). Nothing was deleted; it is safe to retry in a minute.`,
    };
  }
  return { outcome: 'error', status: s, message: `Unexpected answer from Cardset Cloud (${s}).` };
}

// After a delete (or a 404): drop the registry entry and mark any local cardset.json for this id.
export async function markDeletedLocally(id: string, dirs: readonly string[] = []): Promise<void> {
  await removeCreation(id).catch(() => {});
  for (let i = 0; i < dirs.length; i++) {
    const file = path.join(dirs[i]!, 'cardset.json');
    try {
      const j = JSON.parse(await fs.readFile(file, 'utf8')) as {
        cloud?: { id?: string; deleteToken?: string; [k: string]: unknown };
      };
      if (j.cloud?.id !== id) continue;
      const { deleteToken: _dt, ...rest } = j.cloud;
      j.cloud = { ...rest, deleted: true, deletedAt: new Date().toISOString() };
      await fs.writeFile(file, JSON.stringify(j, null, 2));
    } catch {
      // not ours
    }
  }
}
