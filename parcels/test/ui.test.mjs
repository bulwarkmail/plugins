// @vitest-environment jsdom
// The built bundle on the UI kit stand-in: the reader notices and the
// deliveries section the host draws from data, and the dialogs.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import * as kit from '../../test-utils/ui-kit.mjs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

// jsdom gives import.meta.url an http scheme; tests run from the repo root.
const DIR = path.join(process.cwd(), 'parcels');
const manifest = JSON.parse(readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
let code;

// esbuild doesn't run under jsdom; bundle in a plain node process.
beforeAll(() => {
  const script = `require('esbuild').build(${JSON.stringify({
    entryPoints: [path.join(DIR, 'src/index.js')],
    bundle: true, format: 'cjs', platform: 'browser', target: 'es2020', write: false, logLevel: 'silent',
    external: ['react', 'react-dom', 'react/jsx-runtime', '@plugin-host', '@plugin-host/ui'],
  })}).then((o) => process.stdout.write(o.outputFiles[0].text))`;
  code = execFileSync(process.execPath, ['-e', script], { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
});

function load(api) {
  const mod = { exports: {} };
  const known = { react: React, '@plugin-host': api, '@plugin-host/ui': kit };
  const req = (name) => {
    if (name in known) return known[name];
    throw new Error(`module ${name} is not available`);
  };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, req);
  return mod.exports.default ?? mod.exports;
}

const SHIPPING = {
  id: 'm-ship', subject: 'Your order has shipped', from: [{ name: 'Shop', email: 'orders@shop.example' }],
  text: 'Your parcel is on its way.\n\nDHL tracking number: 00340434161094042557\nUPS: 1Z999AA10123456784\n',
  source: '',
};

/** 17TRACK answering "in transit" for every number; DHL not set up. */
function makeApi({ settings = {}, locale = 'en', openDialog, timeFormat } = {}) {
  return fakeApi({
    id: 'parcels', settings, locale, timeFormat, translations: manifest.locales,
    handlers: {
      'config.get': async () => ({ track17Url: 'http://localhost:18099/17track/track/v2.2' }),
      'ui.openDialog': openDialog ?? (async () => null),
      'proxy.fetch': async (credentialId, url, init) => {
        if (credentialId === 'dhl') return { status: 404, ok: false, headers: {}, body: '', proxyError: 'no_credential' };
        const numbers = JSON.parse(init.body).map((x) => x.number);
        if (url.endsWith('/register')) return proxyResponse({ code: 0, data: { accepted: numbers.map((number) => ({ number })), rejected: [] } });
        return proxyResponse({ code: 0, data: { accepted: numbers.map((number) => ({ number, track_info: { latest_status: { status: 'InTransit' }, latest_event: { description: 'Sorted', location: 'Hannover, DE', time_iso: '2026-10-12T07:55:00+02:00' } } })), rejected: [] } });
      },
    },
  });
}

const parcel = (number, extra = {}) => ({
  number, carrier: 'dhl', carrierName: 'DHL', trackingUrl: `https://track.example/${number}`, emailId: null, subject: '',
  addedAt: Date.now(), status: null, text: '', location: '', time: '', eta: null, events: [], lastPolledAt: 0, lastChangeAt: Date.now(),
  received: false, stopped: false, error: null, ...extra,
});

async function show(element) {
  await act(async () => { render(element); });
}

const lastSection = (api) => api.calls('ui.setSidebarSection').at(-1)?.args[0];

/** activate() and let its first drawing finish (the 5 s first round stays off). */
async function started(api) {
  const plugin = load(api);
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  try {
    plugin.activate();
    await vi.advanceTimersByTimeAsync(200);
  } finally {
    vi.useRealTimers();
  }
  return plugin;
}

describe('reader notices', () => {
  it('give one notice per parcel with the status, carrier and number, the latest scan and Track and Mark received', async () => {
    const api = makeApi();
    const plugin = load(api);
    // Stored first, then looked up: the notices come back from the store at once.
    const first = await plugin.hooks.onReaderNotices([], { email: SHIPPING });
    expect(first.map((n) => n.title)).toEqual(['Waiting for the first update', 'Waiting for the first update']);
    await waitFor(() => expect(api.storageSnapshot()['parcel:1Z999AA10123456784']?.status).toBe('in_transit'));
    const [, ups] = await plugin.hooks.onReaderNotices([], { email: SHIPPING });
    expect(ups).toMatchObject({ tone: 'info', icon: 'truck', title: 'In transit' });
    expect(ups.text.split('\n').slice(0, 2)).toEqual(['UPS 1Z999AA10123456784', 'Sorted, Hannover, DE']);
    expect(ups.actions).toEqual([
      { id: 'track:1Z999AA10123456784', label: 'Track at UPS', icon: 'external-link', primary: true },
      { id: 'received:1Z999AA10123456784', label: 'Mark received', icon: 'check' },
    ]);
    // No small caps carrier label above, no middle dots.
    expect(JSON.stringify(ups)).not.toContain(' · ');
  });

  it('writes the scan time in the user’s 12 or 24-hour format', async () => {
    const api = makeApi({ settings: { autoLookup: false }, timeFormat: '24h' });
    await api.storage.set('parcel:1Z999AA10123456784', parcel('1Z999AA10123456784', { carrier: 'ups', carrierName: 'UPS', status: 'in_transit', time: '2026-10-12T19:55:00Z' }));
    const [notice] = await load(api).hooks.onReaderNotices([], { email: { ...SHIPPING, text: 'UPS: 1Z999AA10123456784' } });
    expect(notice.text).not.toMatch(/AM|PM/);
    const twelve = makeApi({ settings: { autoLookup: false }, timeFormat: '12h' });
    await twelve.storage.set('parcel:1Z999AA10123456784', parcel('1Z999AA10123456784', { carrier: 'ups', carrierName: 'UPS', status: 'in_transit', time: '2026-10-12T19:55:00Z' }));
    const [notice12] = await load(twelve).hooks.onReaderNotices([], { email: { ...SHIPPING, text: 'UPS: 1Z999AA10123456784' } });
    expect(notice12.text).toMatch(/AM|PM/);
  });

  it('come and track even when the storage is full', async () => {
    const api = makeApi({ settings: { autoLookup: false } });
    api.storage.set = async () => { throw new Error('Plugin storage is full'); };
    const plugin = load(api);
    expect(await plugin.hooks.onReaderNotices([], { email: SHIPPING })).toHaveLength(2);
    await plugin.hooks.onAction({ surface: 'reader-notices', actionId: 'track:1Z999AA10123456784', context: { emailId: 'm-ship' } });
    expect(api.calls('ui.openExternalUrl')).toHaveLength(1);
  });

  it('leaves mail without a tracking number alone', async () => {
    const api = makeApi();
    expect(await load(api).hooks.onReaderNotices([], { email: { id: 'n', text: 'Monthly news. Call 0800 1234567.' } })).toEqual([]);
    expect(api.storageSnapshot()).toEqual({});
  });

  it('marks a parcel received from its notice and follows it again', async () => {
    const api = makeApi({ settings: { autoLookup: false } });
    const plugin = await started(api);
    await plugin.hooks.onReaderNotices([], { email: SHIPPING });
    await plugin.hooks.onAction({ surface: 'reader-notices', actionId: 'received:1Z999AA10123456784', context: { emailId: 'm-ship', noticeId: 'p-1Z999AA10123456784' } });
    expect(api.storageSnapshot()['parcel:1Z999AA10123456784'].received).toBe(true);
    // The store changed: the open message's notices are drawn again.
    await waitFor(() => {
      const ups = api.calls('ui.setReaderNotices').at(-1)?.args[1]?.[1];
      expect(ups).toMatchObject({ title: 'Received', tone: 'success' });
      expect(ups.actions[1]).toEqual({ id: 'follow:1Z999AA10123456784', label: 'Follow again' });
    });
    await plugin.hooks.onAction({ surface: 'reader-notices', actionId: 'follow:1Z999AA10123456784', context: { emailId: 'm-ship' } });
    expect(api.storageSnapshot()['parcel:1Z999AA10123456784'].received).toBe(false);
  });

  it('opens the carrier’s page from Track', async () => {
    const api = makeApi({ settings: { autoLookup: false } });
    const plugin = load(api);
    await plugin.hooks.onReaderNotices([], { email: SHIPPING });
    await plugin.hooks.onAction({ surface: 'reader-notices', actionId: 'track:00340434161094042557', context: { emailId: 'm-ship' } });
    expect(api.calls('ui.openExternalUrl')[0].args[0]).toMatch(/00340434161094042557/);
  });

  it('says why there is no status, in words', async () => {
    const api = makeApi({ settings: { autoLookup: false } });
    await api.storage.set('parcel:1Z999AA10123456784', parcel('1Z999AA10123456784', { carrier: 'ups', carrierName: 'UPS', error: 'auth' }));
    const [notice] = await load(api).hooks.onReaderNotices([], { email: { ...SHIPPING, text: 'UPS: 1Z999AA10123456784' } });
    expect(notice.tone).toBe('warning');
    expect(notice.text).toContain("The tracking service didn't accept the API key. Ask your administrator to check it.");
  });
});

describe('deliveries section', () => {
  it('is drawn by the host: the title, a quiet line when nothing is on the way, Refresh and Add as header buttons', async () => {
    const api = makeApi({ locale: 'de' });
    await started(api);
    expect(lastSection(api)).toEqual({
      title: 'Lieferungen', rows: [], empty: 'Keine Pakete unterwegs.', order: 60,
      actions: [{ id: 'refresh', icon: 'refresh', label: 'Aktualisieren' }, { id: 'add', icon: 'plus', label: 'Sendungsnummer hinzufügen' }],
    });
    expect(api.calls('ui.setSectionTitle')).toEqual([]);
  });

  it('lists parcels as rows with a short status and opens one in a dialog', async () => {
    const openDialog = vi.fn(async () => null);
    const api = makeApi({ openDialog });
    const lastPolledAt = Date.parse('2026-10-21T19:10:00Z');
    await api.storage.set('parcel:00340434161094042557', parcel('00340434161094042557', { subject: 'Your order has shipped', status: 'out_for_delivery', lastPolledAt }));
    await api.storage.set('parcel:JJD000390007878901234', parcel('JJD000390007878901234', { error: 'timeout', lastPolledAt }));
    const plugin = await started(api);
    const section = lastSection(api);
    expect(section.rows.map((r) => [r.label, r.detail])).toEqual(expect.arrayContaining([
      ['Your order has shipped', 'Out for delivery'],
      ['DHL JJD000390007878901234', 'No status'],
    ]));
    expect(section.actions[0].label).toMatch(/^Refresh, last checked \d{1,2}:\d\d/);
    const row = section.rows.find((r) => r.label === 'Your order has shipped');
    await plugin.hooks.onAction({ surface: 'sidebar-rows', actionId: row.id, context: { place: 'row' } });
    expect(openDialog).toHaveBeenCalledWith({
      title: 'Your order has shipped', slot: 'plugin-dialog', extraProps: { mode: 'parcel', number: '00340434161094042557' }, width: 440,
    });
  });

  it('puts the carrier in front when parcels share the subject of their mail', async () => {
    const api = makeApi();
    await api.storage.set('parcel:00340434161094042557', parcel('00340434161094042557', { subject: 'Your order has shipped', status: 'in_transit' }));
    await api.storage.set('parcel:1Z999AA10123456784', parcel('1Z999AA10123456784', { carrier: 'ups', carrierName: 'UPS', subject: 'Your order has shipped', status: 'delivered', lastChangeAt: Date.now() - 1000 }));
    await started(api);
    expect(lastSection(api).rows.map((r) => r.label).sort()).toEqual(['DHL: Your order has shipped', 'UPS: Your order has shipped']);
  });

  it('follows the store without polling it', async () => {
    const api = makeApi();
    await started(api);
    const before = api.calls('ui.setSidebarSection').length;
    await api.storage.set('parcel:1Z999AA10123456784', parcel('1Z999AA10123456784', { carrier: 'ups', carrierName: 'UPS', status: 'in_transit' }));
    await waitFor(() => expect(lastSection(api).rows).toHaveLength(1));
    expect(api.calls('ui.setSidebarSection').length).toBe(before + 1);
  });

  it('lists the parcels of the account that is active after a switch', async () => {
    const api = makeApi();
    await api.storage.set('parcel:1Z999AA10123456784', parcel('1Z999AA10123456784', { subject: 'First account', status: 'delivered' }));
    const plugin = await started(api);
    // The other account's storage: no change is reported for it.
    const other = { 'parcel:00340434161094042557': parcel('00340434161094042557', { subject: 'Second account', status: 'delivered' }) };
    api.storage.keys = async () => Object.keys(other);
    api.storage.get = async (key) => other[key] ?? null;
    plugin.hooks.onAccountSwitch({ accountId: 'b', previousAccountId: 'a' });
    await waitFor(() => expect(lastSection(api).rows.map((r) => r.label)).toEqual(['Second account']));
  });

  it('adds a number through the dialog and looks it up right away', async () => {
    const api = makeApi({ openDialog: async (opts) => (opts.extraProps.mode === 'add' ? { added: '1Z999AA10123456784' } : null) });
    await api.storage.set('parcel:1Z999AA10123456784', parcel('1Z999AA10123456784', { carrier: 'ups', carrierName: 'UPS' }));
    const plugin = await started(api);
    await plugin.hooks.onAction({ surface: 'sidebar-rows', actionId: 'add', context: { place: 'header' } });
    await waitFor(() => expect(api.storageSnapshot()['parcel:1Z999AA10123456784']?.status).toBe('in_transit'));
  });
});

describe('dialogs', () => {
  it('add: Cancel then a primary Add in the host footer, Add disabled until there is a number', async () => {
    const api = makeApi();
    const Dialog = load(api).slots['plugin-dialog'].component;
    const setDialogButtons = vi.fn();
    const onResult = vi.fn();
    await show(React.createElement(kit.SlotPropsContext.Provider, { value: { setDialogButtons } },
      React.createElement(Dialog, { mode: 'add', onResult })));
    expect(setDialogButtons).toHaveBeenLastCalledWith([
      { id: 'cancel', label: 'Cancel', variant: 'secondary' },
      { id: 'add', label: 'Add', variant: 'primary', busy: false, disabled: true },
    ]);
    // Nothing drawn at the bottom of the body.
    expect(screen.queryByRole('button')).toBeNull();
    fireEvent.change(screen.getByLabelText('Tracking number'), { target: { value: '12' } });
    expect(setDialogButtons.mock.lastCall[0][1].disabled).toBe(false);
    // Enter submits; a number that isn't one is explained under the field.
    await act(async () => { fireEvent.keyDown(screen.getByLabelText('Tracking number'), { key: 'Enter' }); });
    expect(screen.getByRole('alert').textContent).toBe("That doesn't look like a tracking number.");
    expect(onResult).not.toHaveBeenCalled();
    expect(api.storageSnapshot()).toEqual({});
  });

  it('add: Cancel closes without saving', async () => {
    const api = makeApi();
    const Dialog = load(api).slots['plugin-dialog'].component;
    const onResult = vi.fn();
    await show(React.createElement(Dialog, { mode: 'add', onResult }));
    fireEvent.change(screen.getByLabelText('Tracking number'), { target: { value: '1Z999AA10123456784' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); });
    expect(onResult).toHaveBeenCalledWith(null);
    expect(api.storageSnapshot()).toEqual({});
  });

  it('parcel: says Track online when the carrier is unknown', async () => {
    const api = makeApi();
    await api.storage.set('parcel:5571562836', parcel('5571562836', { carrier: 'other', carrierName: '', trackingUrl: 'https://t.17track.net/en#nums=5571562836' }));
    const Dialog = load(api).slots['plugin-dialog'].component;
    await show(React.createElement(Dialog, { mode: 'parcel', number: '5571562836', onResult: vi.fn() }));
    await screen.findByText('Waiting for the first update');
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Mark received', 'Track online']);
  });

  it('parcel: shows the status and puts Mark received and Track in the footer', async () => {
    const api = makeApi();
    await api.storage.set('parcel:00340434161094042557', parcel('00340434161094042557', { subject: 'Your order has shipped', status: 'in_transit', text: 'Sorted', location: 'Hannover, DE', error: 'rate_limit' }));
    const Dialog = load(api).slots['plugin-dialog'].component;
    const onResult = vi.fn();
    await show(React.createElement(Dialog, { mode: 'parcel', number: '00340434161094042557', onResult }));
    expect((await screen.findByText('In transit')).closest('[data-status]').getAttribute('data-status')).toBe('in_transit');
    expect(screen.getByText('DHL 00340434161094042557')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/busy/);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Mark received', 'Track at track.example']);
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('data-variant'))).toEqual(['secondary', 'primary']);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Track at track.example' })); });
    expect(api.calls('ui.openExternalUrl')[0].args).toEqual(['https://track.example/00340434161094042557']);
    expect(onResult).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mark received' })); });
    expect(api.storageSnapshot()['parcel:00340434161094042557'].received).toBe(true);
    expect(onResult).toHaveBeenCalledWith({ received: '00340434161094042557' });
  });
});
