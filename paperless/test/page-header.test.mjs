// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { RECENT_KEY } from '../src/lib/connection.js';
import { DocumentBrowser } from '../src/ui/DocumentBrowser.jsx';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import { setApi } from '../src/ui/host.js';
import manifest from '../manifest.json' with { type: 'json' };

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const BASE = 'https://dms.example.com';

async function mount(api) {
  setApi(api);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(createElement(DocumentBrowser, {})); });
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

  it('says how to connect, with the button that does it, when nothing is connected', async () => {
    const api = fakeApi({ handlers: { 'config.get': async () => ({}), 'proxy.accounts': () => [] } });
    view = await mount(api);
    const button = [...view.container.querySelectorAll('button')].find((b) => b.textContent === 'connect.button');
    expect(button).toBeTruthy();
    expect(view.container.textContent).toContain('connect.hint');
  });
});
