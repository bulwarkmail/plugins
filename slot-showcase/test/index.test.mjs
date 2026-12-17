// The showcase is the reference for plugin authors: every frame slot, every
// action surface and the host-drawn data surfaces of the webmail's catalog
// have an example, each named so an author sees which is which.
import { describe, expect, it } from 'vitest';
import { loadPlugin } from '../../test-utils/bundle.mjs';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { SURFACES } from '../src/lib/surfaces.js';
import manifest from '../manifest.json' with { type: 'json' };

// lib/plugin-slot-catalog.ts of the webmail (1.24): kind 'frame' and kind 'action'.
const FRAME_SLOTS = [
  'app-top-banner', 'plugin-dialog', 'plugin-notice', 'app-side-panel', 'navigation-rail-bottom', 'sidebar-widget', 'sidebar-section',
  'side-panel', 'sidebar-section-actions', 'app-page', 'message-list-header', 'message-list-empty', 'context-menu-email', 'toolbar-actions',
  'reader-header', 'reader-below-subject', 'email-banner', 'reader-above-quote', 'email-footer', 'thread-summary', 'email-detail-sidebar',
  'email-details-section', 'attachment-actions', 'composer-toolbar', 'composer-above-body', 'composer-below-body', 'composer-sidebar',
  'composer-sidebar-right', 'composer-attachment-source', 'calendar-event-actions', 'calendar-event-detail', 'calendar-event-form',
  'contact-cryptokeys', 'contact-detail-section', 'task-detail-section', 'calendar-task-view', 'file-preview-section', 'settings-section',
  'settings-page', 'admin-plugin-page',
];
const ACTION_SURFACES = [
  'command-palette', 'top-bar-actions', 'message-row-actions', 'message-bulk-actions', 'reader-actions', 'reader-selection-menu',
  'attachment-menu', 'composer-send-menu', 'composer-attach-menu', 'composer-options-menu', 'composer-toolbar-actions',
  'composer-header-actions', 'composer-format-actions', 'composer-selection-menu', 'contact-list-actions', 'task-list-actions', 'file-actions',
];

async function started() {
  const api = fakeApi({ id: 'slot-showcase', handlers: { 'calendar.getEvents': async () => [] } });
  const plugin = await loadPlugin('slot-showcase', api);
  await plugin.activate(api);
  return { api, plugin };
}

describe('slot showcase coverage', () => {
  it('has a frame for every frame slot of the catalog', async () => {
    const { plugin } = await started();
    expect(Object.keys(SURFACES).sort()).toEqual([...FRAME_SLOTS].sort());
    expect(Object.keys(plugin.slots).sort()).toEqual([...FRAME_SLOTS].sort());
  });

  it('puts buttons on every action surface', async () => {
    const { api } = await started();
    const surfaces = new Set(api.calls('ui.setActions').map((c) => c.args[0]));
    for (const surface of ACTION_SURFACES) expect(surfaces.has(surface), surface).toBe(true);
  });

  it('declares no more actions on a surface than the host draws, so every surface is taken', async () => {
    const { api } = await started();
    for (const call of api.calls('ui.setActions')) expect(call.args[1].length, call.args[0]).toBeLessThanOrEqual(8);
    const palette = api.calls('ui.setActions').filter((c) => c.args[0] === 'command-palette').at(-1).args[1];
    expect(palette.map((a) => a.id)).toContain('open-dialog');
  });

  it('shows the primary and the static action fields', async () => {
    const { api } = await started();
    const of = (surface) => api.calls('ui.setActions').filter((c) => c.args[0] === surface).at(-1).args[1];
    expect(of('reader-actions').find((a) => a.primary === true)?.label).toMatch(/primary/);
    expect(of('top-bar-actions').find((a) => a.static === true)?.label).toMatch(/static/);
  });

  it('answers the search hooks with one labelled entry each, after what other plugins gave', async () => {
    const { plugin } = await started();
    const other = { key: 'x', title: 'Other', snippet: '' };
    const mail = plugin.hooks.onProvideSearchResults([other], { query: 'invoice' });
    expect(mail[0]).toBe(other);
    expect(mail[1]).toMatchObject({ key: 'search-result', title: 'Showcase result for "invoice"' });
    const files = plugin.hooks.onProvideFileSearchResults([], { query: 'lease', folder: { id: 'f', path: '/' } });
    expect(files).toEqual([expect.objectContaining({ key: 'file-search-result', location: 'Showcase' })]);
  });

  it('gives the side panel its button and opens a notice from the command palette', async () => {
    const { api, plugin } = await started();
    expect(api.calls('ui.setSidePanel')[0].args[0]).toEqual({ title: 'Showcase panel', icon: 'flask-2' });
    await plugin.hooks.onAction({ surface: 'command-palette', actionId: 'notice', context: {} });
    expect(api.calls('ui.showNotice')).toHaveLength(1);
  });

  it('asks for the permissions those examples need, and the release that has them', () => {
    for (const p of ['ui:notices', 'ui:side-panel', 'email:read', 'files:read']) expect(manifest.permissions).toContain(p);
    expect(manifest.minAppVersion).toBe('1.24.0');
  });
});
