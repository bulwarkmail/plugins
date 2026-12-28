// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { slots } from '../src/index.js';
import { RECENT_KEY } from '../src/lib/connection.js';
import { noteLogin } from '../src/lib/login.js';
import { DocumentBrowser } from '../src/ui/DocumentBrowser.jsx';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import { setApi } from '../src/ui/host.js';
import manifest from '../manifest.json' with { type: 'json' };

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const BASE = 'https://dms.example.com';

async function mount(api, component = DocumentBrowser, props = {}) {
  setApi(api);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(createElement(component, props)); });
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return { container, unmount: () => act(() => root.unmount()) };
}

describe('Paperless page', () => {
  let view;
  afterEach(() => { view?.unmount(); delete window.matchMedia; document.body.innerHTML = ''; });

  it('leaves the phone check to the app: no screen-width query of its own, the kit header decides', async () => {
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    view = await mount(fakeApi({ manifest }));
    expect(window.matchMedia).not.toHaveBeenCalled();
    expect(view.container.querySelector('h1')?.textContent).toBe('page.title');
  });

  it('draws the documents seen last at once, before Paperless answers, and shows the file type icon', async () => {
    const api = fakeApi({
      handlers: {
        'config.get': async () => ({ serverUrl: BASE }),
        'proxy.fetch': (_cred, url) => (url.endsWith('/api/ui_settings/') ? proxyResponse('{}') : new Promise(() => {})),
      },
    });
    await api.storage.set('connection', { state: 'connected', mode: 'shared', base: BASE });
    await api.storage.set(RECENT_KEY, { base: BASE, results: [{ id: 7, title: 'Lease', original_file_name: 'lease.pdf', tags: [] }] });
    view = await mount(api);
    const rows = [...view.container.querySelectorAll('[role="listitem"]')];
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Lease')]);
    expect(rows[0].querySelector('[data-file-icon="lease.pdf"]')).toBeTruthy();
  });

  describe('after a switch to another mail account', () => {
    /** Everyone's own token on one server; the search of account a can be held back. */
    function twoAccounts() {
      let active = 'a';
      const held = [];
      const sent = [];
      const api = fakeApi({ handlers: {
        'config.get': async () => ({}),
        'proxy.accounts': () => [{ credentialId: 'personal', scope: 'user', origin: BASE, connected: true }],
        'proxy.fetch': async (_cred, url) => {
          const as = active;
          sent.push({ as, url });
          if (url.includes('/download/')) return { ...proxyResponse(new ArrayBuffer(2)), headers: { 'content-type': 'application/pdf' } };
          if (!url.includes('/api/documents/?')) return proxyResponse(JSON.stringify({ results: [{ id: 1, name: `Tag of ${as}` }], next: null }));
          if (held.hold && as === 'a') await new Promise((resolve) => { held.push(resolve); });
          return proxyResponse(JSON.stringify({ count: 1, results: [{ id: 7, title: `Lease of ${as}`, tags: [] }] }));
        },
      } });
      const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
      const switchTo = async (id) => {
        active = id;
        api.switchAccount(id);
        await act(async () => { await noteLogin(api, { switched: true }); });
        await settle();
      };
      return { api, held, sent, settle, switchTo };
    }

    it("shows the other account's documents, and nothing of the one before", async () => {
      const { api, settle, switchTo } = twoAccounts();
      await noteLogin(api);
      view = await mount(api, slots['app-page'].component);
      await settle();
      expect(view.container.textContent).toContain('Lease of a');
      await switchTo('b');
      expect(view.container.textContent).toContain('Lease of b');
      expect(view.container.textContent).not.toContain('of a');
    });

    it('drops an answer that comes in late', async () => {
      const { api, held, settle, switchTo } = twoAccounts();
      await noteLogin(api);
      held.hold = true;
      view = await mount(api, slots['app-page'].component);
      await settle();
      expect(held).toHaveLength(1);
      await switchTo('b');
      held[0]();
      await settle();
      expect(view.container.textContent).toContain('Lease of b');
      expect(view.container.textContent).not.toContain('Lease of a');
      expect(JSON.stringify(api.storageOf('b'))).not.toContain('of a');
    });

    it('closes a dialog of the account before, and says so', async () => {
      const { api, settle, switchTo } = twoAccounts();
      await noteLogin(api);
      const onResult = vi.fn();
      view = await mount(api, slots['plugin-dialog'].component, { view: 'browse', composerId: 'c1', onResult });
      await settle();
      await switchTo('b');
      expect(onResult).toHaveBeenCalledWith(null);
      expect(api.calls('toast.error').map((c) => c.args[0])).toEqual(['error.switched']);
    });
  });

  it('says how to connect, with the button that does it, when nothing is connected', async () => {
    const api = fakeApi({ handlers: { 'config.get': async () => ({}), 'proxy.accounts': () => [] } });
    view = await mount(api);
    const button = [...view.container.querySelectorAll('button')].find((b) => b.textContent === 'connect.button');
    expect(button).toBeTruthy();
    expect(view.container.textContent).toContain('connect.hint');
  });
});
