import { describe, expect, it } from 'vitest';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import { hooks, activate } from '../src/index.js';
import { offerLargeUpload, progressTo } from '../src/lib/offload.js';
import { FILE_ICONS } from '../src/lib/pictures.js';
import { planUpload } from '../src/lib/save.js';
import { NEXTCLOUD } from '../src/lib/theme.js';
import manifest from '../manifest.json' with { type: 'json' };

const MB = 1024 * 1024;
const ORIGIN = 'https://c.example';
const connected = async () => [{ credentialId: 'nextcloud', origin: ORIGIN, username: 'alice', connected: true }];
const SHARE = { usePassword: false, password: '', includePassword: false, expireDate: '' };
const UPLOAD = { action: 'upload', share: SHARE };
const leftOut = (fileId) => ({ externalAttachment: true, html: '', text: '', fileId });
/** The composer takes no empty list of links: the file stays on its chip as failed, and Send stops. */
const failed = (fileId) => ({ ...leftOut(fileId), links: [] });

let batches = 0;
/** What the webmail tells about one file, added together with `others`. */
function info(size, { tooLarge = null, others = [], id = `b${++batches}`, name = 'video.mp4' } = {}) {
  const limit = tooLarge ? 50 * MB : 0;
  return { name, type: 'video/mp4', size, tooLarge, limit, batch: { id, files: [{ name, size, tooLarge }, ...others] } };
}

/** An api with a small Nextcloud behind it; `answers` are the dialog's, in order. */
function apiWith({ settings = {}, answers = [], accounts = connected, share, progress = async () => true, config = {}, extra = {} } = {}) {
  const queue = [...answers];
  const requests = [];
  const api = fakeApi({
    settings: { offerLargeUpload: true, largeFileMb: 10, uploadFolder: 'Up', folderLayout: 'flat', ...settings },
    translations: manifest.locales,
    handlers: {
      'proxy.accounts': accounts,
      'config.get': async () => config,
      // A few bytes stand in for the file: its size comes from `info`.
      'upfiles.get': async (id) => Object.assign(new Blob([new Uint8Array(3)]), { name: `${id}.mp4` }),
      'upfiles.progress': progress,
      'ui.openDialog': async () => queue.shift() ?? null,
      'proxy.fetch': async (_id, url, init = {}) => {
        requests.push(`${init.method ?? 'GET'} ${new URL(url).pathname}`);
        if (url.includes('/cloud/user')) return proxyResponse(JSON.stringify({ ocs: { data: { id: 'alice' } } }));
        if (url.includes('/shares')) return share?.() ?? proxyResponse(JSON.stringify({ ocs: { data: { id: 1, url: `${ORIGIN}/s/abc` } } }));
        if (init.method === 'PROPFIND') return proxyResponse('<d:multistatus xmlns:d="DAV:"></d:multistatus>', { status: 207 });
        return proxyResponse('', { status: 201 });
      },
      ...extra,
    },
  });
  return { api, requests };
}

describe('the large-file offer', () => {
  it('stays out of the way for small files', async () => {
    const { api } = apiWith();
    expect(await offerLargeUpload(api, 'f1', info(9 * MB))).toBeUndefined();
    expect(api.calls('ui.openDialog')).toHaveLength(0);
  });

  it('asks from the threshold on, uploads after the dialog closed and hands back a download link', async () => {
    const { api, requests } = apiWith({ answers: [UPLOAD] });
    const result = await offerLargeUpload(api, 'f1', info(10 * MB));
    expect(api.calls('ui.openDialog')[0].args[0]).toMatchObject({
      slot: 'plugin-dialog', extraProps: { view: 'offload', files: [{ name: 'video.mp4', size: 10 * MB }], limit: null },
    });
    expect(result).toEqual({ ...leftOut('f1'), links: [{ name: 'f1.mp4', url: `${ORIGIN}/s/abc/download`, size: 3, icon: FILE_ICONS.video }], service: NEXTCLOUD });
    expect(requests).toContain('PUT /remote.php/dav/files/alice/Up/f1.mp4');
    expect(api.calls('upfiles.progress').at(-1).args).toEqual(['f1', 3, 3]);
  });

  it('attaches as usual when the user says so, and drops the file when the dialog is closed', async () => {
    expect(await offerLargeUpload(apiWith({ answers: [{ action: 'attach' }] }).api, 'f1', info(50 * MB))).toBeUndefined();
    expect(await offerLargeUpload(apiWith().api, 'f1', info(50 * MB))).toEqual(leftOut('f1'));
  });

  it('asks once for all files added together', async () => {
    const { api } = apiWith({ answers: [UPLOAD] });
    const files = [{ name: 'b.mp4', size: 20 * MB, tooLarge: null }, { name: 'note.txt', size: 10, tooLarge: null }];
    const results = [];
    results.push(await offerLargeUpload(api, 'f1', info(30 * MB, { id: 'same', others: files })));
    results.push(await offerLargeUpload(api, 'f2', info(20 * MB, { id: 'same', name: 'b.mp4', others: files })));
    expect(results.map((r) => r.links[0].name)).toEqual(['f1.mp4', 'f2.mp4']);
    expect(api.calls('ui.openDialog').map((c) => c.args[0].extraProps.files.map((f) => f.name))).toEqual([['video.mp4', 'b.mp4']]);
  });

  it('remembers the answer while other files are added in between', async () => {
    const { api } = apiWith({ answers: [UPLOAD, { action: 'attach' }] });
    const files = [{ name: 'b.mp4', size: 20 * MB, tooLarge: null }];
    await offerLargeUpload(api, 'f1', info(30 * MB, { id: 'first', others: files }));
    expect(await offerLargeUpload(api, 'f2', info(30 * MB, { id: 'second' }))).toBeUndefined();
    expect((await offerLargeUpload(api, 'f3', info(20 * MB, { id: 'first', name: 'b.mp4' }))).links).toHaveLength(1);
    expect(api.calls('ui.openDialog')).toHaveLength(2);
  });

  it('reports each percent, and at least every ten seconds within one', () => {
    const { api } = apiWith();
    let time = 100_000;
    const report = progressTo(api, 'f1', new AbortController(), () => time);
    const GB = 1024 * MB;
    report(1 * MB, 100 * GB);
    report(2 * MB, 100 * GB);
    time += 10_000;
    report(3 * MB, 100 * GB);
    report(1 * GB, 100 * GB);
    expect(api.calls('upfiles.progress').map((c) => c.args[1])).toEqual([1 * MB, 3 * MB, 1 * GB]);
  });

  it('respects the settings and needs a connected account', async () => {
    const off = apiWith({ settings: { offerLargeUpload: false }, answers: [UPLOAD] });
    expect(await offerLargeUpload(off.api, 'f1', info(50 * MB))).toBeUndefined();
    expect(await offerLargeUpload(apiWith({ settings: { largeFileMb: 20 } }).api, 'f1', info(15 * MB))).toBeUndefined();
    const none = apiWith({ accounts: async () => [], config: { serverUrl: ORIGIN } });
    expect(await offerLargeUpload(none.api, 'f1', info(50 * MB))).toBeUndefined();
    expect([...off.api.calls('ui.openDialog'), ...none.api.calls('ui.openDialog')]).toHaveLength(0);
  });

  it('always asks for a file the mail server refuses, and to connect only where the organisation has a Nextcloud', async () => {
    const small = info(2 * MB, { tooLarge: 'total' });
    const off = apiWith({ settings: { offerLargeUpload: false }, answers: [UPLOAD] });
    expect((await offerLargeUpload(off.api, 'f1', small)).links).toHaveLength(1);
    expect(off.api.calls('ui.openDialog')[0].args[0].extraProps.limit).toBe(50 * MB);
    const accounts = async () => [];
    expect(await offerLargeUpload(apiWith({ accounts }).api, 'f1', info(60 * MB, { tooLarge: 'file' }))).toBeUndefined();
    const theirs = apiWith({ accounts, config: { serverUrl: ORIGIN } });
    await offerLargeUpload(theirs.api, 'f1', info(60 * MB, { tooLarge: 'file' }));
    expect(theirs.api.calls('ui.openDialog')).toHaveLength(1);
  });

  it('comes back with the problem and shares the uploaded file on the next try', async () => {
    let tries = 0;
    const { api, requests } = apiWith({
      answers: [UPLOAD, UPLOAD],
      share: () => (++tries === 1 ? proxyResponse('', { status: 403 }) : null),
    });
    const result = await offerLargeUpload(api, 'f1', info(50 * MB));
    expect(api.calls('ui.openDialog')[1].args[0].extraProps).toMatchObject({ problem: { code: 'share_forbidden' }, share: SHARE });
    expect(result.links).toHaveLength(1);
    expect(requests.filter((r) => r.startsWith('PUT'))).toHaveLength(1);
  });

  it('stops when the user takes the file out, and leaves nothing in Nextcloud', async () => {
    const { api, requests } = apiWith({ answers: [UPLOAD], progress: async () => false });
    expect(await offerLargeUpload(api, 'f1', info(50 * MB))).toEqual(leftOut('f1'));
    expect(requests.some((r) => r.includes('/shares'))).toBe(false);
    expect(requests.at(-1)).toBe('DELETE /remote.php/dav/files/alice/Up/f1.mp4');
  });

  describe('when another mail account becomes active meanwhile', () => {
    const switchTo = async (api, id) => {
      api.switchAccount(id);
      await hooks.onAccountSwitch({ accountId: id, previousAccountId: 'a' });
    };
    const told = (api) => api.calls('toast.error').map((c) => c.args[0]);

    it('stops the upload and says so, and sends nothing more under the other one', async () => {
      const files = [{ name: 'b.mp4', size: 20 * MB, tooLarge: null }];
      const { api, requests } = apiWith({ answers: [UPLOAD, UPLOAD], extra: {
        // Between the question and the upload.
        'upfiles.get': async (id) => {
          await switchTo(api, 'b');
          return Object.assign(new Blob([new Uint8Array(3)]), { name: `${id}.mp4` });
        },
      } });
      await activate(api);
      expect(await hooks.onBeforeBlobUpload('f1', info(50 * MB, { id: 'switched', others: files }))).toEqual(failed('f1'));
      // The composer goes on with the next file of the same drop.
      expect(await hooks.onBeforeBlobUpload('f2', info(20 * MB, { id: 'switched', name: 'b.mp4', others: files }))).toEqual(failed('f2'));
      expect(requests.filter((r) => !r.includes('/cloud/user'))).toEqual([]);
      expect(told(api)).toEqual([expect.stringContaining('video.mp4 was not uploaded'), expect.stringContaining('b.mp4 was not uploaded')]);
    });

    it('keeps the file as failed when its question was still open', async () => {
      let answer;
      const { api, requests } = apiWith({ extra: { 'ui.openDialog': () => new Promise((resolve) => { answer = resolve; }) } });
      await activate(api);
      const result = hooks.onBeforeBlobUpload('f1', info(50 * MB));
      while (!answer) await new Promise((r) => setTimeout(r, 0));
      await switchTo(api, 'b');
      answer(UPLOAD);
      expect(await result).toEqual(failed('f1'));
      expect(requests.filter((r) => /PUT|MKCOL|shares/.test(r))).toEqual([]);
      expect(told(api)).toHaveLength(1);
    });
  });

  it('is the onBeforeBlobUpload hook', async () => {
    const { api } = apiWith({ answers: [UPLOAD] });
    await activate(api);
    expect(await hooks.onBeforeBlobUpload('f9', info(50 * MB))).toMatchObject({ externalAttachment: true, fileId: 'f9' });
  });
});

describe('where an upload goes', () => {
  it('picks a free name in the dated upload folder', async () => {
    const calls = [];
    const client = { mkdirp: async (p) => calls.push(`mkdirp ${p}`), names: async () => ['video.mp4'] };
    expect(await planUpload(client, '/Mail attachments/2026-10-14', 'video.mp4')).toBe('/Mail attachments/2026-10-14/video (2).mp4');
    expect(calls).toEqual(['mkdirp /Mail attachments/2026-10-14']);
  });
});
