// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import manifest from '../manifest.json' with { type: 'json' };
import { makeSettings, SAVE_DELAY_MS } from '../src/ui/settings.js';
import { defaultConfig } from '../src/lib/rules.js';
import { loadConfig, noteAccount, save, shareSettings } from '../src/lib/store.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function open({ config, overrides, locale = 'en', sieve = true, confirm = true } = {}) {
  const api = fakeApi({
    locale,
    translations: manifest.locales,
    handlers: { 'sieve.isSupported': async () => sieve, 'ui.confirm': async () => confirm },
  });
  api.storage.onChange = () => () => {};
  if (config) await api.storage.set('config', config);
  if (overrides) await api.storage.set('senderOverrides', overrides);
  const Settings = makeSettings(React, api);
  await act(async () => { render(React.createElement(Settings)); });
  return api;
}

const saved = async (api) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 10); });
  return api.storageSnapshot().config;
};

const tabHeads = () => screen.getAllByRole('button', { expanded: false }).concat(screen.queryAllByRole('button', { expanded: true }))
  .filter((b) => b.hasAttribute('aria-expanded') && !b.hasAttribute('aria-haspopup'));

describe('category-tabs settings', () => {
  it('lists the tabs in the user language with their actions, drawn from the kit', async () => {
    await open({ locale: 'de' });
    expect(tabHeads().map((b) => b.textContent)).toEqual(['Allgemein', 'Soziale Netzwerke', 'Werbung', 'Benachrichtigungen']);
    expect(screen.getByRole('switch', { name: 'Werbung anzeigen' })).toHaveProperty('ariaChecked', 'true');
    // The default tab can't be hidden or removed.
    expect(screen.queryByRole('switch', { name: 'Allgemein anzeigen' })).toBeNull();
    expect(document.querySelector('style')).toBeNull();
  });

  it('hides a tab and saves it a moment later, without a Save button', async () => {
    vi.useFakeTimers();
    const api = await open();
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'Show Social' }));
    expect(api.storageSnapshot().config).toBeUndefined();
    const config = await saved(api);
    expect(config.tabs.find((x) => x.id === 'social').enabled).toBe(false);
    expect(screen.getByRole('button', { name: /Social Hidden/ })).toBeTruthy();
  });

  it("shows and saves another account's own tabs after a switch", async () => {
    vi.useFakeTimers();
    const api = fakeApi({ translations: manifest.locales, handlers: { 'sieve.isSupported': async () => true } });
    const named = (label) => { const c = defaultConfig(); return { ...c, tabs: [...c.tabs, { ...c.tabs[1], id: 'own', label, custom: true }] }; };
    await noteAccount(api);
    await api.storage.set('config', named('Of a'));
    api.switchAccount('b');
    await api.storage.set('config', named('Of b'));
    api.switchAccount('a');
    await act(async () => { render(React.createElement(makeSettings(React, api))); });
    // Not saved yet when the account changes.
    fireEvent.click(screen.getByRole('switch', { name: 'Show Social' }));
    api.switchAccount('b');
    await act(async () => { await noteAccount(api, { switched: true }); });
    expect(screen.queryByText('Of a')).toBeNull();
    expect(screen.getByText('Of b')).toBeTruthy();
    expect(await saved(api)).toEqual(named('Of b'));
  });

  it('saves nothing into an account switched to a moment ago', async () => {
    vi.useFakeTimers();
    const api = fakeApi({ translations: manifest.locales, handlers: { 'sieve.isSupported': async () => true } });
    await noteAccount(api);
    await act(async () => { render(React.createElement(makeSettings(React, api))); });
    fireEvent.click(screen.getByRole('switch', { name: 'Show Social' }));
    // The background has not said so yet.
    api.switchAccount('b');
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS); });
    expect(api.storageOf('b')).toEqual({});
  });

  it('keeps a change being made when another tab switches to the same account', async () => {
    vi.useFakeTimers();
    const api = fakeApi({ translations: manifest.locales, handlers: { 'sieve.isSupported': async () => true } });
    await noteAccount(api);
    await act(async () => { render(React.createElement(makeSettings(React, api))); });
    fireEvent.click(screen.getByRole('switch', { name: 'Show Social' }));
    vi.setSystemTime(Date.now() + 1000);
    await act(async () => { await noteAccount(api, { switched: true }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS); });
    expect((await loadConfig(api)).tabs.find((x) => x.id === 'social').enabled).toBe(false);
  });

  it('moves a tab with Move up and Move down instead of order numbers', async () => {
    vi.useFakeTimers();
    const api = await open();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Updates' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move up' }));
    const config = await saved(api);
    expect(config.tabs.map((x) => x.id)).toEqual(['primary', 'social', 'updates', 'promotions']);
  });

  it('edits a tab: name, icon from the fixed list, colour swatch, senders as tags', async () => {
    vi.useFakeTimers();
    const api = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Promotions' }));
    fireEvent.change(screen.getByPlaceholderText('Promotions'), { target: { value: 'Deals' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tag' }));
    const icons = screen.getAllByRole('menuitemradio').map((b) => b.textContent);
    expect(icons).toContain('Parcel');
    expect(icons).toHaveLength(16);
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Shop' }));
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Colour' })).getByRole('radio', { name: 'green' }));
    const senders = screen.getByPlaceholderText('example.com');
    fireEvent.change(senders, { target: { value: 'Shop.Example' } });
    fireEvent.keyDown(senders, { key: 'Enter' });
    const tab = (await saved(api)).tabs.find((x) => x.id === 'promotions');
    expect(tab).toMatchObject({ label: 'Deals', icon: 'building-store', color: 'green' });
    expect(tab.senders.at(-1)).toBe('shop.example');
  });

  it('adds a tab of its own and removes it again', async () => {
    vi.useFakeTimers();
    const api = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Add tab' }));
    let config = await saved(api);
    expect(config.tabs.at(-1)).toMatchObject({ id: 'new-tab', custom: true, label: '' });
    fireEvent.click(screen.getByRole('button', { name: 'Actions for New tab' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove tab' }));
    config = await saved(api);
    expect(config.tabs.map((x) => x.id)).toEqual(['primary', 'social', 'promotions', 'updates']);
  });

  it('offers the bulk-mail rule only in Sieve mode, where the server can test headers', async () => {
    vi.useFakeTimers();
    const api = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Promotions' }));
    expect(screen.queryByRole('switch', { name: 'Mailing lists and bulk mail' })).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort mail' }), { target: { value: 'sieve' } });
    expect(screen.getByRole('switch', { name: 'Mailing lists and bulk mail' })).toBeTruthy();
    expect((await saved(api)).mode).toBe('sieve');
  });

  it("says why Sieve can't be picked on a server without filters", async () => {
    await open({ sieve: false });
    expect(screen.getByRole('combobox', { name: 'Sort mail' })).toHaveProperty('disabled', true);
    expect(screen.getByText(/doesn't run filters/)).toBeTruthy();
  });

  it('lists moved senders with the tab name and forgets one', async () => {
    vi.useFakeTimers();
    const api = await open({ config: defaultConfig(), overrides: { 'news@shop.example': 'promotions' } });
    expect(screen.getByText('Goes to Promotions')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Forget news@shop.example' }));
    await saved(api);
    expect(api.storageSnapshot().senderOverrides).toEqual({});
    expect(screen.queryByText('Moved senders')).toBeNull();
  });

  it('keeps the tabs with the account, and in this browser when they are too large for that', async () => {
    vi.useFakeTimers();
    const api = await open();
    const sets = [];
    const set = api.storage.set;
    api.storage.set = async (key, value, options) => {
      sets.push([key, options]);
      if (options?.sync && JSON.stringify(value).length > 16 * 1024) throw new Error('Synced plugin storage is full (16 KB per account)');
      await set(key, value);
    };
    fireEvent.click(screen.getByRole('switch', { name: 'Show Social' }));
    await saved(api);
    expect(sets).toEqual([['config', { sync: true }], ['senderOverrides', { sync: true }]]);

    const large = defaultConfig();
    large.tabs[1].senders = Array.from({ length: 200 }, (_, i) => `${'x'.repeat(100)}${i}.example`);
    await save(api, 'config', large);
    expect((await loadConfig(api)).tabs[1].senders).toHaveLength(200);
    await save(api, 'config', defaultConfig());
    expect(await loadConfig(api)).toEqual(defaultConfig());
    expect(api.storageSnapshot()['config.local']).toBeUndefined();
  });

  it('gives the settings of this browser to the account once', async () => {
    const api = fakeApi();
    await api.storage.set('config', defaultConfig());
    const synced = [];
    const set = api.storage.set;
    api.storage.set = async (key, value, options) => { if (options?.sync) synced.push(key); await set(key, value); };
    await shareSettings(api);
    await shareSettings(api);
    expect(synced).toEqual(['config']);
  });

  it('gives nothing to an account switched to meanwhile', async () => {
    const api = fakeApi();
    await api.storage.set('config', defaultConfig());
    const before = api.storageSnapshot();
    let current = true;
    const get = api.storage.get;
    api.storage.get = async (key) => { const value = await get(key); if (key === 'config') current = false; return value; };
    const set = vi.spyOn(api.storage, 'set');
    await shareSettings(api, () => current);
    expect(set).not.toHaveBeenCalled();
    expect(api.storageSnapshot()).toEqual(before);
  });

  it('resets after asking', async () => {
    vi.useFakeTimers();
    const config = defaultConfig();
    config.tabs[1].label = 'Friends';
    const api = await open({ config });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reset tabs' })); });
    expect(api.calls('ui.confirm')[0].args[0]).toMatchObject({ title: 'Reset the tabs?', danger: true });
    expect((await saved(api)).tabs[1].label).toBe('');
  });
});
