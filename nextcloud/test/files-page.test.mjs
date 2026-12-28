// @vitest-environment jsdom
// The Nextcloud page: an empty state with Connect before connecting, then
// the Files app layout (toolbar with the path and actions, file rows).
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import { setApi } from '../src/lib/host.js';
import { noteLogin } from '../src/lib/login.js';
import { PluginDialog } from '../src/ui/dialog.js';
import { FilesPage } from '../src/ui/files-page.js';
import manifest from '../manifest.json' with { type: 'json' };

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const ORIGIN = 'http://localhost:18080';
const LISTING = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">
<d:response><d:href>/remote.php/dav/files/alice/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
<d:response><d:href>/remote.php/dav/files/alice/Documents/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype><d:getlastmodified>Tue, 13 Oct 2026 10:00:00 GMT</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
<d:response><d:href>/remote.php/dav/files/alice/notes.txt</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>2048</d:getcontentlength><d:getcontenttype>text/plain</d:getcontenttype><d:getlastmodified>Tue, 13 Oct 2026 10:00:00 GMT</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
</d:multistatus>`;

function makeApi({ connected, onPut }) {
  const api = fakeApi({
    translations: manifest.locales,
    handlers: {
      'config.get': async () => ({ serverUrl: ORIGIN }),
      'proxy.accounts': async () => (connected ? [{ credentialId: 'nextcloud', origin: ORIGIN, username: 'alice', connected: true }] : []),
      'proxy.fetch': async (id, url, init) => {
        if (url.includes('/cloud/user')) return proxyResponse(JSON.stringify({ ocs: { data: { id: 'alice', displayname: 'Alice Example' } } }));
        if (init?.method === 'PROPFIND') return proxyResponse(LISTING, { status: 207 });
        if (init?.method === 'PUT' && onPut) return onPut(url, init);
        return proxyResponse('{}');
      },
    },
  });
  setApi(api);
  return api;
}

describe('the Nextcloud page', () => {
  it('offers to connect in an empty state before connecting', async () => {
    makeApi({ connected: false });
    await act(async () => { render(React.createElement(FilesPage)); });
    await screen.findByText("Nextcloud isn't connected");
    expect(screen.getByText(/Server: localhost:18080/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Connect Nextcloud' })).toBeTruthy();
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('shows the folder like the Files app, with the account and the selection actions', async () => {
    makeApi({ connected: true });
    await act(async () => { render(React.createElement(FilesPage)); });
    const toolbar = await screen.findByRole('toolbar');
    await screen.findByText('notes.txt');
    expect(within(toolbar).getByRole('button', { name: 'Home' }).getAttribute('aria-current')).toBe('page');
    expect(within(toolbar).getByRole('searchbox', { name: 'Search' })).toBeTruthy();
    for (const name of ['Upload', 'New folder', 'Refresh', 'Alice Example (alice)']) {
      expect(within(toolbar).getByRole('button', { name }), name).toBeTruthy();
    }
    const rows = within(screen.getByRole('list', { name: 'Folder path' })).getAllByRole('listitem');
    // A folder has no size: nothing in its place, not a dash.
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringMatching(/^Documents(?!—)/), expect.stringContaining('notes.txt2 KB')]);
    expect(rows[0].textContent).not.toContain('—');
    // The Files app's icons: a folder, and a file by its name.
    expect(rows[1].querySelector('[data-file-icon="notes.txt"]')).toBeTruthy();

    fireEvent.click(rows[1]);
    const selection = screen.getByRole('toolbar');
    for (const name of ['Clear selection', 'Download', 'Share link', 'Attach to new message', 'Open in Nextcloud']) {
      expect(within(selection).getByRole('button', { name }), name).toBeTruthy();
    }
  });
});


describe('a switch to another mail account', () => {
  /** Alice's Nextcloud for account a; account b has none, or Bob's. */
  function twoAccounts({ bob = false, onPut } = {}) {
    let active = 'a';
    const user = () => (active === 'a' ? 'alice' : bob ? 'bob' : null);
    const sent = [];
    const late = [];
    const api = fakeApi({
      translations: manifest.locales,
      handlers: {
        'config.get': async () => ({ serverUrl: ORIGIN }),
        'proxy.accounts': async () => (user() ? [{ credentialId: 'nextcloud', origin: ORIGIN, username: user(), connected: true }] : []),
        'proxy.fetch': async (id, url, init) => {
          const as = user();
          sent.push({ as, method: init?.method ?? 'GET', path: decodeURIComponent(new URL(url).pathname) });
          if (!as) return { ...proxyResponse('', { status: 404 }), proxyError: 'no_credential' };
          if (url.includes('/cloud/user')) return proxyResponse(JSON.stringify({ ocs: { data: { id: as, displayname: as } } }));
          if (init?.method === 'PUT' && onPut) return onPut(url);
          if (init?.method === 'PROPFIND') {
            const body = LISTING.replaceAll('alice', as).replaceAll('notes.txt', `${as}.txt`);
            if (late.hold) return new Promise((resolve) => { late.push(() => resolve(proxyResponse(body, { status: 207 }))); });
            return proxyResponse(body, { status: 207 });
          }
          return proxyResponse('{}');
        },
      },
    });
    setApi(api);
    const switchTo = async (id) => {
      active = id;
      api.switchAccount(id);
      await act(async () => { await noteLogin(api, { switched: true }); });
    };
    return { api, sent, late, switchTo };
  }

  it("takes the files and the user off the page and shows the other account's", async () => {
    const { api, switchTo } = twoAccounts({ bob: true });
    await noteLogin(api);
    await act(async () => { render(React.createElement(FilesPage)); });
    await screen.findByText('alice.txt');
    await switchTo('b');
    await screen.findByText('bob.txt');
    expect(screen.queryByText('alice.txt')).toBeNull();
    expect(screen.queryByRole('button', { name: 'alice' })).toBeNull();
    expect(JSON.stringify(api.storageOf('b'))).not.toContain('alice');
  });

  it('keeps an answer that comes in late off the page and out of the other account', async () => {
    const { api, late, switchTo } = twoAccounts();
    await noteLogin(api);
    late.hold = true;
    await act(async () => { render(React.createElement(FilesPage)); });
    await waitFor(() => expect(late).toHaveLength(1));
    await switchTo('b');
    await act(async () => { late[0](); });
    await screen.findByText("Nextcloud isn't connected");
    expect(screen.queryByText('alice.txt')).toBeNull();
    expect(JSON.stringify(api.storageOf('b'))).not.toContain('alice');
  });

  it('stops the uploads that have not gone out, and says so once', async () => {
    const puts = [];
    const { api, sent, switchTo } = twoAccounts({ bob: true, onPut: () => new Promise((resolve) => { puts.push(resolve); }) });
    await noteLogin(api);
    await act(async () => { render(React.createElement(FilesPage)); });
    await screen.findByText('alice.txt');
    const files = ['one', 'two', 'three'].map((name) => new File([name], name));
    await act(async () => { fireEvent.change(screen.getByTestId('nc-upload-input'), { target: { files } }); });
    await waitFor(() => expect(puts).toHaveLength(1));
    await switchTo('b');
    await act(async () => { puts[0](proxyResponse('', { status: 201 })); });
    await waitFor(() => expect(api.calls('toast.error')).toHaveLength(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(sent.filter((r) => r.method === 'PUT')).toEqual([{ as: 'alice', method: 'PUT', path: '/remote.php/dav/files/alice/one' }]);
    expect(sent.filter((r) => r.as === 'bob' && r.path.includes('alice'))).toEqual([]);
    expect(api.calls('toast.error').map((c) => c.args[0])).toEqual([manifest.locales.en['error.switched']]);
  });

  it('closes a dialog of the account before', async () => {
    const { api, switchTo } = twoAccounts({ bob: true });
    await noteLogin(api);
    const onResult = vi.fn();
    await act(async () => { render(React.createElement(PluginDialog, { view: 'picker', composerId: 'c1', onResult })); });
    await screen.findByText('alice.txt');
    await switchTo('b');
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(null));
  });

  it('leaves the page alone when another tab switches to the account shown here', async () => {
    const { api } = twoAccounts();
    await noteLogin(api);
    await act(async () => { render(React.createElement(FilesPage)); });
    const row = await screen.findByText('alice.txt');
    await act(async () => { await noteLogin(api, { switched: true }); });
    expect(screen.getByText('alice.txt')).toBe(row);
  });
});

describe('multi-file uploads', () => {
  function deferredUploads() {
    const started = [];
    const api = makeApi({
      connected: true,
      onPut: (url) => new Promise((resolve) => { started.push({ url, resolve }); }),
    });
    return { api, started };
  }

  async function selectFiles(...names) {
    await act(async () => { render(React.createElement(FilesPage)); });
    await screen.findByText('notes.txt');
    const files = names.map((name) => new File([name], name, { type: 'application/octet-stream' }));
    await act(async () => {
      fireEvent.change(screen.getByTestId('nc-upload-input'), { target: { files } });
    });
  }

  it('uploads multiple selected files one at a time, without dropping any', async () => {
    const { started } = deferredUploads();
    await selectFiles('one.json', 'two.asc', 'three.txt');

    await waitFor(() => expect(started).toHaveLength(1));
    expect(started[0].url).toContain('/one.json');
    await act(async () => { started[0].resolve(proxyResponse('', { status: 201 })); });

    await waitFor(() => expect(started).toHaveLength(2));
    expect(started[1].url).toContain('/two.asc');
    await act(async () => { started[1].resolve(proxyResponse('', { status: 201 })); });

    await waitFor(() => expect(started).toHaveLength(3));
    expect(started[2].url).toContain('/three.txt');
    await act(async () => { started[2].resolve(proxyResponse('', { status: 201 })); });

    await waitFor(() => expect(screen.getAllByText('Uploaded')).toHaveLength(3));
  });

  it('can cancel a queued upload and resume it later', async () => {
    const { started } = deferredUploads();
    await selectFiles('first.json', 'second.asc');

    await waitFor(() => expect(started).toHaveLength(1));
    const cancelButtons = screen.getAllByRole('button', { name: 'Cancel' });
    fireEvent.click(cancelButtons[1]);
    await screen.findByText('Paused');

    await act(async () => { started[0].resolve(proxyResponse('', { status: 201 })); });
    expect(started).toHaveLength(1); // The cancelled upload is not started.

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(started).toHaveLength(2));
    expect(started[1].url).toContain('/second.asc');
    await act(async () => { started[1].resolve(proxyResponse('', { status: 201 })); });
    await waitFor(() => expect(screen.getAllByText('Uploaded')).toHaveLength(2));
  });
});
