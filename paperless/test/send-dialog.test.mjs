// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { SendDialog } from '../src/ui/SendDialog.jsx';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import { setApi } from '../src/ui/host.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const BASE = 'https://dms.example.com';
const CONNECTION = { state: 'connected', mode: 'personal', base: BASE, credentialId: 'personal' };
const GROUPS = [{
  emailId: 'e1', subject: 'October', sender: { name: 'Billing', email: 'billing@acme.example' },
  items: [{ key: 'a', kind: 'file', name: 'a.pdf', type: 'application/pdf', size: 4, support: 'yes', title: 'a', selected: true }],
}];
const CORRESPONDENTS = [{ id: 1, name: 'ACME' }, { id: 2, name: 'Bob' }];
const listed = () => proxyResponse(JSON.stringify({ results: CORRESPONDENTS, next: null }));

/** Paperless whose correspondents come when `lists` resolves. */
function paperless(lists) {
  return fakeApi({
    handlers: {
      'config.get': async () => ({}),
      'proxy.accounts': () => [{ credentialId: 'personal', scope: 'user', origin: BASE, connected: true }],
      'proxy.fetch': async (_cred, url) => (url.includes('/api/correspondents/') ? lists : proxyResponse(JSON.stringify({ results: [], next: null }))),
    },
  });
}

async function settle() {
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

describe('Send to Paperless dialog', () => {
  let root;
  afterEach(() => { act(() => root.unmount()); setApi(null); document.body.innerHTML = ''; });

  async function mount(api, onResult = () => {}) {
    setApi(api);
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(createElement(SendDialog, { groups: GROUPS, connection: CONNECTION, onResult })); });
    await settle();
  }
  const button = (label) => [...document.querySelectorAll('button')].find((b) => b.textContent === label);
  const click = async (el) => { await act(async () => { el.click(); }); await settle(); };

  it('keeps the correspondent picked while the current lists were still on their way', async () => {
    let answer;
    const api = paperless(new Promise((resolve) => { answer = resolve; }));
    await api.storage.set('taxonomies', { base: BASE, lists: { tags: [], correspondents: CORRESPONDENTS, documentTypes: [], storagePaths: [] } });
    const onResult = vi.fn();
    await mount(api, onResult);
    const field = document.querySelector('input[role="combobox"][aria-label="field.correspondent"]');
    expect(field.value).toBe('ACME');
    await click(field);
    await click([...document.querySelectorAll('[role="option"]')].find((o) => o.textContent.includes('Bob')));
    answer(listed());
    await settle();
    await click(button('send.button'));
    expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ correspondent: 2 }));
  });

  it('waits for the lists, and leaves the remembered choice alone when they fail to load', async () => {
    let answer;
    const onResult = vi.fn();
    await mount(paperless(new Promise((resolve) => { answer = resolve; })), onResult);
    expect(button('send.button').disabled).toBe(true);
    answer(proxyResponse('', { status: 503 }));
    await settle();
    await click(button('send.button'));
    expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ selected: ['a'], remember: false }));
  });
});
