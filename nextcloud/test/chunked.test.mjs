import { describe, it, expect } from 'vitest';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import { uploadFile, discardUpload, resumeKey, chunkName, UPLOADS_KEY } from '../src/lib/chunked.js';

const conn = { origin: 'https://c.example', userId: 'alice' };
const DEST = 'https://c.example/remote.php/dav/files/alice/Up/big.bin';
const UP = 'https://c.example/remote.php/dav/uploads/alice/';

function file(size, name = 'big.bin') {
  const blob = new Blob([new Uint8Array(size)]);
  return Object.assign(blob, { name, lastModified: 1 });
}

/** A Nextcloud that keeps chunks in memory. `failOn(method, url)` can make one request fail. */
function server({ failOn } = {}) {
  const uploads = new Map(); // id -> Map(name -> size)
  const files = new Map();
  const log = [];
  const handler = async (cred, url, init) => {
    const method = init.method;
    log.push(`${method} ${url.replace(UP, 'UP/').replace('https://c.example/remote.php/dav/files/alice', 'F')}`);
    if (failOn) {
      const fail = failOn(method, url);
      if (fail) return fail;
    }
    if (url.startsWith(UP)) {
      const [id, part] = url.slice(UP.length).split('/');
      if (method === 'MKCOL') { expect(init.headers?.Destination).toBe(DEST); uploads.set(id, new Map()); return proxyResponse('', { status: 201 }); }
      if (method === 'PUT') {
        expect(init.headers.Destination).toBe(DEST);
        uploads.get(id).set(part, init.body.size);
        init.onProgress?.(init.body.size, init.body.size);
        return proxyResponse('', { status: 201 });
      }
      if (method === 'PROPFIND') {
        if (!uploads.has(id)) return proxyResponse('', { status: 404 });
        const rows = [...uploads.get(id)].map(([n, s]) => `<d:response><d:href>/remote.php/dav/uploads/alice/${id}/${n}</d:href><d:propstat><d:prop><d:getcontentlength>${s}</d:getcontentlength><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join('');
        return proxyResponse(`<d:multistatus xmlns:d="DAV:"><d:response><d:href>/remote.php/dav/uploads/alice/${id}/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>${rows}</d:multistatus>`, { status: 207 });
      }
      if (method === 'MOVE') {
        expect(part).toBe('.file');
        const total = [...uploads.get(id).values()].reduce((a, b) => a + b, 0);
        expect(String(total)).toBe(init.headers['OC-Total-Length']);
        if (init.headers.Overwrite === 'F' && files.has(init.headers.Destination)) return proxyResponse('', { status: 412 });
        files.set(init.headers.Destination, total);
        uploads.delete(id);
        return proxyResponse('', { status: 201 });
      }
      if (method === 'DELETE') { uploads.delete(id); return proxyResponse('', { status: 204 }); }
    }
    if (method === 'PUT' && init.headers['If-None-Match'] === '*' && files.has(url)) return proxyResponse('', { status: 412 });
    if (method === 'PROPFIND' && files.has(url)) {
      return proxyResponse(`<d:multistatus xmlns:d="DAV:"><d:response><d:href>${new URL(url).pathname}</d:href><d:propstat><d:prop><d:getcontentlength>${files.get(url)}</d:getcontentlength><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`, { status: 207 });
    }
    if (method === 'PUT') { files.set(url, init.body.size); return proxyResponse('', { status: 201 }); }
    return proxyResponse('', { status: 500 });
  };
  return { handler, uploads, files, log };
}

describe('uploading to Nextcloud', () => {
  it('sends a small file in one PUT', async () => {
    const s = server();
    const api = fakeApi({ handlers: { 'proxy.fetch': s.handler } });
    const res = await uploadFile(api, conn, file(5), '/Up/big.bin', { chunkSize: 10 });
    expect(res).toEqual({ path: '/Up/big.bin', chunked: false, resumed: false });
    expect(s.log).toEqual(['PUT F/Up/big.bin']);
  });

  it('sends a copy of a picked file, not the File itself (#57)', async () => {
    const bodies = [];
    const api = fakeApi({ handlers: { 'proxy.fetch': async (cred, url, init) => { bodies.push(init.body); return proxyResponse('', { status: 201 }); } } });
    const picked = new File([new Uint8Array([1, 2, 3, 4, 5])], 'shot.png', { type: 'image/png', lastModified: 1 });
    await uploadFile(api, conn, picked, '/Up/shot.png', { chunkSize: 10 });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toBeInstanceOf(Blob);
    expect(bodies[0]).not.toBeInstanceOf(File);
    expect(bodies[0].type).toBe('image/png');
    expect([...new Uint8Array(await bodies[0].arrayBuffer())]).toEqual([1, 2, 3, 4, 5]);
  });

  it('sends a large file in numbered chunks and assembles it with MOVE', async () => {
    const s = server();
    const api = fakeApi({ handlers: { 'proxy.fetch': s.handler } });
    const progress = [];
    const res = await uploadFile(api, conn, file(25), '/Up/big.bin', { chunkSize: 10, onProgress: (l, t) => progress.push(`${l}/${t}`) });
    expect(res.chunked).toBe(true);
    expect(s.log.map((l) => l.replace(/bulwark-\w+/, 'ID'))).toEqual([
      'MKCOL UP/ID', 'PUT UP/ID/00001', 'PUT UP/ID/00002', 'PUT UP/ID/00003', 'MOVE UP/ID/.file',
    ]);
    expect(s.files.get(DEST)).toBe(25);
    expect(progress.at(-1)).toBe('25/25');
    expect(progress).toContain('20/25');
    const loaded = progress.map((p) => Number(p.split('/')[0]));
    expect(loaded).toEqual([...loaded].sort((a, b) => a - b));
    expect(await api.storage.get(UPLOADS_KEY)).toEqual({});
  });

  it('resumes after a failure with the chunks the server already has', async () => {
    let failing = true;
    const s = server({ failOn: (method, url) => (failing && method === 'PUT' && url.endsWith('/00002') ? proxyResponse('', { status: 507 }) : null) });
    const api = fakeApi({ handlers: { 'proxy.fetch': s.handler } });
    const f = file(25);
    await expect(uploadFile(api, conn, f, '/Up/big.bin', { chunkSize: 10 })).rejects.toMatchObject({ code: 'quota' });
    expect(Object.keys(await api.storage.get(UPLOADS_KEY))).toEqual([resumeKey('/Up/big.bin', f)]);

    failing = false;
    s.log.length = 0;
    const res = await uploadFile(api, conn, f, '/Up/big.bin', { chunkSize: 10 });
    expect(res.resumed).toBe(true);
    expect(s.log.map((l) => l.replace(/bulwark-\w+/, 'ID'))).toEqual([
      'PROPFIND UP/ID', 'PUT UP/ID/00002', 'PUT UP/ID/00003', 'MOVE UP/ID/.file',
    ]);
    expect(s.files.get(DEST)).toBe(25);
  });

  it('starts over when the server already threw the chunks away', async () => {
    const s = server();
    const api = fakeApi({ handlers: { 'proxy.fetch': s.handler } });
    const f = file(25);
    await api.storage.set(UPLOADS_KEY, { [resumeKey('/Up/big.bin', f)]: { id: 'bulwark-gone' } });
    const res = await uploadFile(api, conn, f, '/Up/big.bin', { chunkSize: 10 });
    expect(res.resumed).toBe(false);
    expect(s.log[0]).toBe('PROPFIND UP/bulwark-gone');
    expect(s.log[1]).toMatch(/^MKCOL UP\/bulwark-/);
  });

  it('retries a chunk after a network hiccup, but not after a full quota', async () => {
    let fails = 1;
    const s = server({ failOn: (method, url) => (method === 'PUT' && url.endsWith('/00001') && fails-- > 0 ? proxyResponse('', { status: 502, proxyError: 'unreachable' }) : null) });
    const api = fakeApi({ handlers: { 'proxy.fetch': s.handler } });
    await uploadFile(api, conn, file(15), '/Up/big.bin', { chunkSize: 10, wait: async () => {} });
    expect(s.log.filter((l) => l.endsWith('/00001'))).toHaveLength(2);
  });

  it('stops between chunks when cancelled and keeps what was sent', async () => {
    const ctrl = new AbortController();
    const s = server();
    const api = fakeApi({ handlers: { 'proxy.fetch': s.handler } });
    // Cancel right after chunk 1 finished (its own progress, then the total).
    let seen = 0;
    const onProgress = (loaded) => { if (loaded >= 10 && ++seen === 2) ctrl.abort(); };
    await expect(uploadFile(api, conn, file(25), '/Up/big.bin', { chunkSize: 10, signal: ctrl.signal, onProgress })).rejects.toMatchObject({ code: 'cancelled' });
    expect(s.log.some((l) => l.includes('/00002'))).toBe(false);
    expect([...s.uploads.values()][0].get('00001')).toBe(10);
  });

  it('keeps a file that took the name meanwhile and saves under the next one', async () => {
    const other = DEST.replace('big.bin', 'big%20(2).bin');
    for (const size of [5, 25]) {
      const s = server();
      s.files.set(DEST, 3);
      const api = fakeApi({ handlers: { 'proxy.fetch': s.handler } });
      const res = await uploadFile(api, conn, file(size), '/Up/big.bin', { chunkSize: 10, nextPath: async () => '/Up/big (2).bin' });
      expect(res.path).toBe('/Up/big (2).bin');
      expect([...s.files]).toEqual([[DEST, 3], [other, size]]);
      expect(await api.storage.get(UPLOADS_KEY) ?? {}).toEqual({});
      await expect(uploadFile(api, conn, file(size), '/Up/big.bin', { chunkSize: 10 })).rejects.toMatchObject({ code: 'exists' });
    }
  });

  it('counts a file as uploaded when only the answer got lost', async () => {
    const s = server();
    let lost = 1;
    const api = fakeApi({ handlers: { 'proxy.fetch': async (...args) => {
      const res = await s.handler(...args);
      return args[2].method === 'PUT' && lost-- > 0 ? proxyResponse('', { status: 502, proxyError: 'unreachable' }) : res;
    } } });
    const nextPath = async () => '/Up/big (2).bin';
    const res = await uploadFile(api, conn, file(5), '/Up/big.bin', { chunkSize: 10, wait: async () => {}, nextPath });
    expect(res.path).toBe('/Up/big.bin');
    expect([...s.files]).toEqual([[DEST, 5]]);
  });

  it('does not send a large file again when only the answer to its last request got lost', async () => {
    // Once: the next try finds it. For good: Resume does.
    for (const answersLost of [1, 3]) {
      const s = server();
      let lost = answersLost;
      const api = fakeApi({ handlers: { 'proxy.fetch': async (...args) => {
        if (args[2].method !== 'MOVE') return s.handler(...args);
        if (s.files.has(DEST)) { if (lost-- > 0) throw new TypeError('Failed to fetch'); return proxyResponse('', { status: 404 }); }
        await s.handler(...args);
        lost--;
        throw new TypeError('Failed to fetch');
      } } });
      const f = file(25);
      const upload = () => uploadFile(api, conn, f, '/Up/big.bin', { chunkSize: 10, wait: async () => {}, nextPath: async () => '/Up/big (2).bin' });
      if (answersLost > 1) await expect(upload()).rejects.toMatchObject({ code: 'unreachable' });
      expect((await upload()).path).toBe('/Up/big.bin');
      expect([...s.files]).toEqual([[DEST, 25]]);
      expect(s.log.filter((l) => l.startsWith('MKCOL'))).toHaveLength(1);
      expect(await api.storage.get(UPLOADS_KEY)).toEqual({});
    }
  });

  it('can throw an unfinished upload away', async () => {
    const s = server();
    const api = fakeApi({ handlers: { 'proxy.fetch': s.handler } });
    const f = file(25);
    await api.storage.set(UPLOADS_KEY, { [resumeKey('/Up/big.bin', f)]: { id: 'bulwark-x' } });
    expect(await discardUpload(api, conn, f, '/Up/big.bin')).toBe(true);
    expect(s.log).toEqual(['DELETE UP/bulwark-x']);
    expect(await api.storage.get(UPLOADS_KEY)).toEqual({});
  });

  it('numbers chunks the way Nextcloud sorts them', () => {
    expect(chunkName(0)).toBe('00001');
    expect(chunkName(9999)).toBe('10000');
  });
});
