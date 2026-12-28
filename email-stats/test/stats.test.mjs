import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import * as plugin from '../src/index.js';
import { createCounter, sectionFor } from '../src/lib/stats.js';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'email-stats', 'manifest.json'), 'utf8'));

function apiWith(opts = {}) {
  return fakeApi({ translations: manifest.locales, ...opts });
}

const lastSection = (api) => api.calls('ui.setSidebarSection').at(-1)?.args[0];

describe('email stats', () => {
  it('hands the host its counters as sidebar rows, no frame', async () => {
    const api = apiWith();
    await api.storage.set('lifetime', { opened: 12, sent: 3, received: 1500 });
    await plugin.activate(api);

    expect(plugin.slots).toBeUndefined();
    const section = lastSection(api);
    expect(section.title).toBe('Mail activity');
    expect(section.rows.map((r) => [r.id, r.label, r.detail])).toEqual([
      ['opened', 'Opened', '12'], ['sent', 'Sent', '3'], ['received', 'Received', '1,500'],
    ]);
    expect(section.actions.map((a) => a.id)).toEqual(['reset']);
  });

  it('updates the rows as it counts', async () => {
    const api = apiWith();
    await plugin.activate(api);
    plugin.hooks.onEmailOpen();
    await plugin.hooks.onEmailOpen();
    await plugin.hooks.onAfterEmailSend();
    expect(lastSection(api).rows.find((r) => r.id === 'opened').detail).toBe('2');
    expect(lastSection(api).rows.find((r) => r.id === 'sent').detail).toBe('1');
  });

  it('adds to what another tab stored instead of overwriting it', async () => {
    const api = apiWith();
    const counter = createCounter(api, { onChange: () => {} });
    await counter.load();
    // Another tab counted two opens since this one loaded.
    await api.storage.set('lifetime', { opened: 2, sent: 0, received: 0 });
    await counter.bump('opened');
    expect((await api.storage.get('lifetime')).opened).toBe(3);
  });

  it('counts a received message once, however many tabs hear about it', async () => {
    const api = apiWith();
    const tabs = [createCounter(api, { onChange: () => {} }), createCounter(api, { onChange: () => {} })];
    for (const tab of tabs) await tab.bump('received', 'a:m1');
    await tabs[0].bump('received', 'a:m2');
    await tabs[1].bump('opened');
    await tabs[1].bump('received', 'a:m2');
    expect(await api.storage.get('lifetime')).toMatchObject({ opened: 1, received: 2 });
  });

  it('shows the counts of the account switched to', async () => {
    const api = apiWith();
    await api.storage.set('lifetime', { opened: 7, sent: 0, received: 0 });
    await plugin.activate(api);
    api.storage.get = async () => ({ opened: 3, sent: 0, received: 0 });
    await plugin.hooks.onAccountSwitch({ accountId: 'b', previousAccountId: 'a' });
    expect(lastSection(api).rows[0].detail).toBe('3');
  });

  it('shows another tab\'s counts without a reload', async () => {
    const api = apiWith();
    await plugin.activate(api);
    await api.storage.set('lifetime', { opened: 7, sent: 0, received: 0 });
    expect(lastSection(api).rows[0].detail).toBe('7');
  });

  it('drops the row of a counter the user turned off, at once', async () => {
    const api = apiWith();
    await plugin.activate(api);
    api.changeSettings({ trackOpens: false });
    expect(lastSection(api).rows.map((r) => r.id)).toEqual(['sent', 'received']);
  });

  it('resets after the user confirms', async () => {
    const api = apiWith({ handlers: { 'ui.confirm': async () => true } });
    await api.storage.set('lifetime', { opened: 4, sent: 4, received: 4 });
    await plugin.activate(api);
    await plugin.hooks.onAction({ surface: 'sidebar-rows', actionId: 'reset', context: { place: 'header' } });
    expect(await api.storage.get('lifetime')).toBeNull();
    expect(lastSection(api).rows.every((r) => r.detail === '0')).toBe(true);
  });

  it('keeps the counts when the user cancels the reset', async () => {
    const api = apiWith({ handlers: { 'ui.confirm': async () => false } });
    await api.storage.set('lifetime', { opened: 4, sent: 4, received: 4 });
    await plugin.activate(api);
    await plugin.hooks.onAction({ surface: 'sidebar-rows', actionId: 'reset', context: { place: 'header' } });
    expect((await api.storage.get('lifetime')).opened).toBe(4);
  });

  it('formats counts and labels in the user\'s language', () => {
    const api = apiWith({ locale: 'de' });
    const section = sectionFor({ opened: 1500, sent: 0, received: 0 }, {}, api.i18n);
    expect(section.title).toBe('E-Mail-Aktivität');
    expect(section.rows[0]).toMatchObject({ label: 'Geöffnet', detail: '1.500' });
  });

  it('ships every string in every language and describes lifetime counters', () => {
    const keys = Object.keys(manifest.locales.en);
    for (const [locale, table] of Object.entries(manifest.locales)) {
      expect(Object.keys(table).sort(), locale).toEqual([...keys].sort());
    }
    expect(JSON.stringify(manifest.locales.en)).not.toMatch(/session/i);
    expect(manifest.minAppVersion).toBe('1.24.0');
  });
});
