// Uploads to Nextcloud. Small files go up in one PUT. Bigger ones use
// Nextcloud's chunked upload v2: MKCOL an upload folder, PUT numbered
// chunks, then MOVE the virtual ".file" to the destination. The upload
// folder is remembered per file, so a cancelled or failed upload resumes
// with the chunks the server already has.

import { createClient, ncRequest } from './client.js';
import { NcError } from './errors.js';
import { davFilesUrl, davUploadsUrl } from './paths.js';
import { parseMultistatus, decodeXml } from './webdav.js';

export const CHUNK_SIZE = 10 * 1024 * 1024;
export const UPLOADS_KEY = 'uploads';
const RETRYABLE = new Set(['unreachable', 'timeout', 'server', 'maintenance', 'rate_limited']);

/** Identifies "the same file to the same place" across attempts. */
export function resumeKey(destPath, file) {
  return `${destPath}|${file.size}|${file.lastModified ?? 0}|${file.name ?? ''}`;
}

function newUploadId() {
  return `bulwark-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

/**
 * The bytes of `blob` as a Blob with no file behind it. The webmail page
 * sends the request, but the file was picked in the plugin's frame, so
 * Chrome and Edge kill the tab when the page uploads the picked File
 * itself (#57).
 */
export async function inMemory(blob) {
  return new Blob([await blob.arrayBuffer()], { type: blob.type });
}

export function chunkName(index) {
  return String(index + 1).padStart(5, '0');
}

/** The chunks already on the server: name -> size. Null when the upload folder is gone. */
export async function listChunks(api, conn, uploadId) {
  let res;
  try {
    res = await ncRequest(api, davUploadsUrl(conn.origin, conn.userId, uploadId), {
      method: 'PROPFIND',
      headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
      body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>',
      responseType: 'text',
    });
  } catch (err) {
    if (err instanceof NcError && err.code === 'not_found') return null;
    throw err;
  }
  const chunks = new Map();
  for (const { href, props } of parseMultistatus(res.body)) {
    const name = decodeURIComponent(href.replace(/\/+$/, '').split('/').pop() ?? '');
    if (!/^\d{1,5}$/.test(name)) continue;
    chunks.set(name.padStart(5, '0'), Number(decodeXml(props.getcontentlength ?? '0')) || 0);
  }
  return chunks;
}

async function withRetry(fn, { retries, signal, wait }) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (signal?.aborted) throw new NcError('cancelled');
      if (!(err instanceof NcError) || !RETRYABLE.has(err.code) || attempt >= retries) throw err;
      await wait(1000 * (attempt + 1));
    }
  }
}

/** Whether a file of this size is at `path`. */
async function isThere(api, conn, path, size) {
  const entry = await createClient(api, conn).stat(path);
  return !!entry && !entry.isFolder && entry.size === size;
}

/**
 * Send the request that creates `destPath`, which never replaces a file: a
 * taken name ends in "exists". When the answer to an earlier attempt got
 * lost, a file of this size at the destination is the one just sent.
 */
async function createFile(api, conn, destPath, size, send, opts) {
  let attempts = 0;
  try {
    await withRetry(() => { attempts++; return send(); }, opts);
  } catch (err) {
    if (attempts < 2 || !(err instanceof NcError) || !['exists', 'not_found'].includes(err.code)) throw err;
    if (!(await isThere(api, conn, destPath, size))) throw err;
  }
}

async function forgetUpload(api, key) {
  const { [key]: _done, ...others } = (await api.storage.get(UPLOADS_KEY)) ?? {};
  await api.storage.set(UPLOADS_KEY, others);
}

const MAX_NAMES = 5;

/** Run `create(path)`; while the name is taken, go on with the next one from `nextPath`. */
async function underFreeName(destPath, nextPath, create) {
  let path = destPath;
  for (let i = 1; ; i++) {
    try {
      await create(path);
      return path;
    } catch (err) {
      if (!nextPath || i >= MAX_NAMES || !(err instanceof NcError) || err.code !== 'exists') throw err;
      const next = await nextPath(path);
      if (!next || next === path) throw err;
      path = next;
    }
  }
}

/**
 * Upload `file` (a Blob/File) to `destPath`. onProgress(loaded, total).
 * A file already there stays: `nextPath(taken)` names another place for this
 * one, without it the upload fails with "exists".
 * Resolves to { path, chunked, resumed }.
 */
export async function uploadFile(api, conn, file, destPath, {
  onProgress, signal, nextPath, chunkSize = CHUNK_SIZE, retries = 2, wait = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const size = file.size;
  if (size <= chunkSize) {
    const body = await inMemory(file);
    const path = await underFreeName(destPath, nextPath, (to) => createFile(api, conn, to, size, () => ncRequest(api, davFilesUrl(conn.origin, conn.userId, to), {
      method: 'PUT',
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'If-None-Match': '*' },
      body,
      onProgress,
      signal,
    }), { retries, signal, wait }));
    onProgress?.(size, size);
    return { path, chunked: false, resumed: false };
  }

  const destUrl = davFilesUrl(conn.origin, conn.userId, destPath);
  let key = resumeKey(destPath, file);
  const saved = (await api.storage.get(UPLOADS_KEY)) ?? {};
  let record = saved[key] ?? null;
  let have = new Map();
  if (record) {
    const listed = await listChunks(api, conn, record.id);
    if (listed) have = listed;
    else if (record.finishing && await isThere(api, conn, destPath, size)) {
      // Nextcloud put it together, only its answer never came.
      await forgetUpload(api, key);
      onProgress?.(size, size);
      return { path: destPath, chunked: true, resumed: true };
    } else record = null;
  }
  const resumed = !!record;
  if (!record) {
    record = { id: newUploadId(), startedAt: Date.now() };
    await ncRequest(api, davUploadsUrl(conn.origin, conn.userId, record.id), {
      method: 'MKCOL',
      headers: { Destination: destUrl },
      signal,
    });
    await api.storage.set(UPLOADS_KEY, { ...saved, [key]: record });
  }

  const count = Math.ceil(size / chunkSize);
  let sent = 0;
  for (let i = 0; i < count; i++) {
    const start = i * chunkSize;
    const end = Math.min(size, start + chunkSize);
    if (have.get(chunkName(i)) === end - start) sent += end - start;
  }
  onProgress?.(sent, size);

  for (let i = 0; i < count; i++) {
    if (signal?.aborted) throw new NcError('cancelled');
    const start = i * chunkSize;
    const end = Math.min(size, start + chunkSize);
    const name = chunkName(i);
    if (have.get(name) === end - start) continue;
    const base = sent;
    const body = await inMemory(file.slice(start, end));
    await withRetry(() => ncRequest(api, davUploadsUrl(conn.origin, conn.userId, record.id, name), {
      method: 'PUT',
      headers: { Destination: destUrl, 'OC-Total-Length': String(size), 'Content-Type': 'application/octet-stream' },
      body,
      onProgress: (loaded) => onProgress?.(base + loaded, size),
      signal,
    }), { retries, signal, wait });
    sent += end - start;
    onProgress?.(sent, size);
  }

  const path = await underFreeName(destPath, nextPath, async (to) => {
    // The chunks stay, so the record follows the file to its new name.
    const { [key]: _moved, ...others } = (await api.storage.get(UPLOADS_KEY)) ?? {};
    key = resumeKey(to, file);
    await api.storage.set(UPLOADS_KEY, { ...others, [key]: { ...record, finishing: true } });
    await createFile(api, conn, to, size, () => ncRequest(api, davUploadsUrl(conn.origin, conn.userId, record.id, '.file'), {
      method: 'MOVE',
      headers: { Destination: davFilesUrl(conn.origin, conn.userId, to), Overwrite: 'F', 'OC-Total-Length': String(size) },
      signal,
    }), { retries, signal, wait });
  });

  await forgetUpload(api, key);
  return { path, chunked: true, resumed };
}

/** Give up on an unfinished upload: delete its chunks on the server and forget it. */
export async function discardUpload(api, conn, file, destPath) {
  const key = resumeKey(destPath, file);
  const saved = (await api.storage.get(UPLOADS_KEY)) ?? {};
  const record = saved[key];
  if (!record) return false;
  await ncRequest(api, davUploadsUrl(conn.origin, conn.userId, record.id), { method: 'DELETE' }, { accept: [404] }).catch(() => {});
  delete saved[key];
  await api.storage.set(UPLOADS_KEY, saved);
  return true;
}
