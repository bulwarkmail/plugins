// The background: the notice, the action and how the editor opens, against
// the built bundle and the fake api.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import * as kit from '../../test-utils/ui-kit.mjs';
import { withNote } from '../src/lib/notes.js';

const DIR = path.join(process.cwd(), 'quick-notes');
const manifest = JSON.parse(readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
const require = createRequire(import.meta.url);

/** The built plugin, the way the sandbox runs it, against `api`. */
async function plugin(api) {
  const out = await build({
    entryPoints: [path.join(DIR, 'src/index.js')],
    bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
    external: ['react', 'react-dom', '@plugin-host', '@plugin-host/ui'],
  });
  const mod = { exports: {} };
  const req = (name) => (name === '@plugin-host' ? api : name === '@plugin-host/ui' ? kit : require(name));
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(mod, mod.exports, req);
  return mod.exports;
}

function apiWith(handlers = {}, settings = {}) {
  return fakeApi({ id: 'quick-notes', translations: manifest.locales, settings, handlers });
}

describe('the note above the message', () => {
  it('is a host notice with the note and Edit note, on any device', async () => {
    const api = apiWith();
    await api.storage.set('notes', { m1: { text: 'Call back on Friday', updatedAt: '2026-10-14T09:00:00.000Z' } });
    const p = await plugin(api);
    await p.activate(api);
    expect(await p.hooks.onReaderNotices([], { email: { id: 'm1' } })).toEqual([{
      id: 'note', tone: 'neutral', icon: 'note', title: 'Note', text: 'Call back on Friday',
      actions: [{ id: 'edit', label: 'Edit note', icon: 'pencil' }],
    }]);
    expect(await p.hooks.onReaderNotices([], { email: { id: 'm2' } })).toEqual([]);
  });

  it('follows an edit at once, without waiting for the message to open again', async () => {
    const api = apiWith();
    const p = await plugin(api);
    await p.activate(api);
    expect(await p.hooks.onReaderNotices([], { email: { id: 'm1', accountId: 'team' } })).toEqual([]);
    await api.storage.set('notes', withNote({}, 'team/m1', 'Ask Dana', 100));
    await new Promise((r) => setTimeout(r, 0));
    const [call] = api.calls('ui.setReaderNotices');
    expect(call.args[0]).toEqual({ id: 'm1', accountId: 'team' });
    expect(call.args[1][0].text).toBe('Ask Dana');
  });

  it('is the note of the message in this account, not of one with the same id in another', async () => {
    const api = apiWith({ 'email.get': async (id) => ({ id, accountId: 'team' }) });
    await api.storage.set('notes', { 'own/m1': { text: 'Mine', updatedAt: '2026-10-14T09:00:00.000Z' } });
    const p = await plugin(api);
    await p.activate(api);
    expect(await p.hooks.onReaderNotices([], { email: { id: 'm1' } })).toEqual([]);
    expect((await p.hooks.onReaderNotices([], { email: { id: 'm1', accountId: 'own' } }))[0].text).toBe('Mine');
  });

  it('is the note of the account that is active after a switch', async () => {
    const api = apiWith();
    await api.storage.set('notes', { m1: { text: 'First account', updatedAt: '2026-10-14T09:00:00.000Z' } });
    const p = await plugin(api);
    await p.activate(api);
    // The other account's storage: no change is reported for it.
    api.storage.get = async () => ({ m1: { text: 'Second account', updatedAt: '2026-10-14T09:00:00.000Z' } });
    expect((await p.hooks.onReaderNotices([], { email: { id: 'm1' } }))[0].text).toBe('Second account');
  });

  it('shows nothing while the user turned it off', async () => {
    const api = apiWith({}, { showBanner: false });
    await api.storage.set('notes', { m1: { text: 'x', updatedAt: '2026-10-14T09:00:00.000Z' } });
    const p = await plugin(api);
    await p.activate(api);
    expect(await p.hooks.onReaderNotices([], { email: { id: 'm1' } })).toEqual([]);
  });
});

describe('opening the editor', () => {
  it('puts Note among the reader actions', async () => {
    const api = apiWith();
    const p = await plugin(api);
    await p.activate(api);
    expect(api.calls('ui.setActions')[0].args).toEqual(['reader-actions', [{ id: 'note', label: 'Note', icon: 'note', static: true }]]);
  });

  it('opens the side panel where the reader has one', async () => {
    const api = apiWith({ 'ui.openPanel': async () => true });
    const p = await plugin(api);
    await p.activate(api);
    await p.hooks.onAction({ surface: 'reader-actions', actionId: 'note', context: { emailId: 'm1' } });
    expect(api.calls('ui.openPanel')[0].args).toEqual(['email-detail-sidebar']);
    expect(api.calls('ui.openDialog')).toHaveLength(0);
  });

  it('opens a dialog for the message on a phone, where there is no panel', async () => {
    const api = apiWith({ 'ui.openPanel': async () => null });
    const p = await plugin(api);
    await p.activate(api);
    await p.hooks.onAction({ surface: 'reader-notices', actionId: 'edit', context: { emailId: 'm1', accountId: 'team', noticeId: 'note' } });
    expect(api.calls('ui.openDialog')[0].args[0]).toMatchObject({ title: 'Note', slot: 'plugin-dialog', extraProps: { emailId: 'm1', accountId: 'team' } });
  });
});
