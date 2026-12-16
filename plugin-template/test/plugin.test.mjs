import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { loadPlugin } from '../../test-utils/bundle.mjs';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'plugin-template', 'manifest.json'), 'utf8'));

// The bundle as the sandbox runs it, with the fake api as '@plugin-host'.
async function load(api) {
  const plugin = await loadPlugin('plugin-template', api);
  await plugin.activate(api);
  return plugin;
}

const section = (api) => api.calls('ui.setSidebarSection').at(-1)?.args[0];

describe('plugin template', () => {
  it('hands the host its sidebar section as rows, with an add button and an empty line', async () => {
    const api = fakeApi({ translations: manifest.locales });
    await load(api);
    expect(section(api)).toMatchObject({
      title: 'My Plugin', rows: [], empty: 'Nothing here yet',
      actions: [{ id: 'add', label: 'Add item', icon: 'plus' }],
    });
    expect(api.calls('ui.setActions')[0].args[0]).toBe('command-palette');
  });

  it('adds an item from the header button through the dialog', async () => {
    const api = fakeApi({ translations: manifest.locales, handlers: { 'ui.openDialog': async () => 'Groceries' } });
    const plugin = await load(api);
    await plugin.hooks.onAction({ surface: 'sidebar-rows', actionId: 'add', context: { place: 'header' } });
    expect(api.calls('ui.openDialog')[0].args[0]).toMatchObject({ slot: 'plugin-dialog', title: 'Add item' });
    expect(section(api).rows.map((r) => r.label)).toEqual(['Groceries']);
  });

  it('removes a row after the user confirms', async () => {
    const api = fakeApi({ translations: manifest.locales, handlers: { 'ui.confirm': async () => true } });
    await api.storage.set('items', [{ id: 'a', name: 'Milk' }, { id: 'b', name: 'Bread' }]);
    const plugin = await load(api);
    await plugin.hooks.onAction({ surface: 'sidebar-rows', actionId: 'a', context: { place: 'row' } });
    expect(api.calls('ui.confirm')[0].args[0].title).toBe('Remove Milk?');
    expect(section(api).rows.map((r) => r.label)).toEqual(['Bread']);
  });

  it('uses the section title from the settings at once', async () => {
    const api = fakeApi({ translations: manifest.locales });
    await load(api);
    api.changeSettings({ sectionTitle: 'Reading list' });
    await new Promise((r) => setTimeout(r, 0));
    expect(section(api).title).toBe('Reading list');
  });

  it('has no own on/off setting; the host switch does that', () => {
    expect(manifest.settingsSchema.enabled).toBeUndefined();
    expect(manifest.settingsSchema.sectionTitle.placeholder).toBeTruthy();
  });
});
