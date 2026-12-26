import { describe, it, expect, vi } from 'vitest';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import { createBackground } from '../src/lib/background.js';
import { noteLogin } from '../src/lib/login.js';
import { activate, hooks, slots } from '../src/index.js';
import manifest from '../manifest.json' with { type: 'json' };

const BASE = 'https://photos.example.com';

function api({ connected = true, confirm = false, dialog = null, extra = {} } = {}) {
  const uploads = [];
  const a = fakeApi({
    translations: manifest.locales,
    handlers: {
      'config.get': async () => ({}),
      'proxy.accounts': () => (connected ? [{ credentialId: 'personal', scope: 'user', origin: BASE, connected: true }] : []),
      'proxy.fetch': (cred, url, init) => {
        if (url === `${BASE}/api/assets`) { uploads.push({ cred, init }); return proxyResponse('{"id":"n1","status":"created"}'); }
        return proxyResponse('{}');
      },
      'email.get': async () => ({ id: 'e1', receivedAt: '2026-09-09T09:00:00Z' }),
      'email.getAttachment': async () => ({ name: 'beach.jpg', type: 'image/jpeg', size: 1, data: new Uint8Array([1]).buffer }),
      'ui.confirm': async () => confirm,
      'ui.openDialog': async () => dialog,
      ...extra,
    },
  });
  return { api: a, uploads };
}

describe('registerUi', () => {
  it('adds From Immich to the Attach menu and Save to Immich to attachments', async () => {
    const { api: a } = api();
    await createBackground(a).registerUi();
    expect(a.calls('ui.setActions').map((c) => [c.args[0], c.args[1].map((x) => [x.id, x.label, x.icon])])).toEqual([
      ['composer-attach-menu', [['from-immich', 'From Immich', 'photo']]],
      ['attachment-menu', [['save-attachment', 'Save to Immich', 'cloud-upload']]],
    ]);
    // Not on PDFs: only photos, videos and untyped files (where the name decides).
    expect(a.calls('ui.setActions')[1].args[1][0].mimeTypes).toEqual(['image/', 'video/', 'application/octet-stream']);
  });
});

describe('From Immich', () => {
  it('opens the picker for that composer and says how many went in', async () => {
    const { api: a } = api({ dialog: { attached: 3 } });
    expect(await createBackground(a).onAction({ actionId: 'from-immich', context: { composerId: 'c1' } })).toBe(3);
    expect(a.calls('ui.openDialog')[0].args[0]).toMatchObject({ slot: 'plugin-dialog', extraProps: { view: 'picker', composerId: 'c1' } });
    expect(a.calls('toast.success').map((c) => c.args[0])).toEqual(['Attached from Immich: 3']);
  });

  it('ignores a click without a composer', async () => {
    const { api: a } = api();
    await createBackground(a).onAction({ actionId: 'from-immich', context: {} });
    expect(a.calls('ui.openDialog')).toHaveLength(0);
  });
});

describe('Save to Immich', () => {
  it('uploads the attachment with the user key and says it is there', async () => {
    const { api: a, uploads } = api();
    await createBackground(a).onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1', name: 'beach.jpg', type: 'image/jpeg' } });
    expect(uploads).toHaveLength(1);
    expect(uploads[0].cred).toBe('personal');
    expect(a.calls('toast.success').map((c) => c.args[0])).toEqual(['beach.jpg is in Immich.']);
  });

  it("opens the app's Connect dialog at once, without a dialog of its own, and uploads nothing when it is cancelled", async () => {
    const { api: a, uploads } = api({ connected: false, extra: { 'proxy.connect': async () => ({ connected: false }) } });
    await createBackground(a).onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1', name: 'beach.jpg', type: 'image/jpeg' } });
    expect(a.calls('ui.confirm')).toHaveLength(0);
    expect(a.calls('proxy.connect').map((c) => c.args[0])).toEqual(['personal']);
    expect(uploads).toHaveLength(0);
  });

  it('says a key Immich refuses right after connecting was most likely copied wrong', async () => {
    let connected = false;
    const { api: a, uploads } = api({
      connected: false,
      extra: {
        'proxy.accounts': () => (connected ? [{ credentialId: 'personal', scope: 'user', origin: BASE, connected: true }] : []),
        'proxy.connect': async () => { connected = true; return { connected: true }; },
        'proxy.disconnect': async () => { connected = false; return true; },
        'proxy.fetch': () => proxyResponse('{"message":"Invalid API key"}', { status: 401 }),
      },
    });
    const bg = createBackground(a);
    await bg.start();
    await bg.onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1', name: 'beach.jpg', type: 'image/jpeg' } });
    expect(uploads).toHaveLength(0);
    expect(a.calls('proxy.disconnect')).toHaveLength(1);
    expect(a.calls('toast.error').map((c) => c.args[0])).toEqual(["Immich didn't accept this API key. Check that you copied all of it, then connect again."]);
    // Never shown as connected meanwhile: the settings row (and its error) stays.
    expect(a.calls('ui.setOfferedSlots').map((c) => c.args[0])).not.toContainEqual(['plugin-dialog']);
    expect((await a.storage.get('connection')).state).toBe('disconnected');
  });
});

describe('connection state', () => {
  it('Disconnect in Settings keeps the key in Immich, says so, and brings the Connect row back', async () => {
    let connected = true;
    const { api: a } = api({ extra: { 'proxy.accounts': () => (connected ? [{ credentialId: 'personal', scope: 'user', origin: BASE, connected: true }] : []) } });
    const bg = createBackground(a);
    await a.storage.set('recent', { items: [{ id: 'p1', name: 'beach.jpg' }], albums: [] });
    await bg.refresh();
    expect(a.calls('ui.setOfferedSlots').at(-1).args[0]).toEqual(['plugin-dialog']);
    vi.useFakeTimers();
    try {
      bg.onDisconnect({ credentialId: 'personal' });
      // The app deletes the credential after the hook: only then is the Connect row offered again.
      connected = false;
      await vi.advanceTimersByTimeAsync(1000);
    } finally {
      vi.useRealTimers();
    }
    expect(await a.storage.get('recent')).toBeNull();
    // Nothing revoked on the service: the key is the user's own.
    expect(a.calls('proxy.fetch')).toHaveLength(0);
    expect(a.calls('ui.setOfferedSlots').at(-1).args[0]).toEqual(['plugin-dialog', 'settings-section']);
    expect(await a.storage.get('connection')).toEqual({ state: 'disconnected', suggestedServer: '' });
    expect(a.calls('toast.info').map((c) => c.args[0])).toEqual([
      'Immich is disconnected. The API key is still in Immich: delete it under Account Settings > API Keys if nothing else uses it.',
    ]);
  });

  it('stays connected when the account lookup failed, until the proxy has no credential', async () => {
    let me = proxyResponse('{"name":"Ada"}');
    const { api: a, uploads } = api({ connected: false, extra: {
      'proxy.fetch': (cred, url) => {
        if (url.endsWith('/api/users/me')) return me;
        uploads.push(url);
        return proxyResponse('{"id":"n1","status":"created"}');
      },
      'proxy.connect': async () => ({ connected: false }),
    } });
    const save = () => createBackground(a).onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1', name: 'beach.jpg', type: 'image/jpeg' } });
    await a.storage.set('connection', { state: 'connected', base: BASE });
    await save();
    expect(uploads).toHaveLength(1);

    me = proxyResponse('', { status: 503 });
    await save();
    expect(a.calls('toast.error')).toHaveLength(1);
    expect(a.calls('proxy.connect')).toHaveLength(0);
    expect((await a.storage.get('connection')).state).toBe('connected');

    me = { ...proxyResponse('', { status: 404 }), proxyError: 'no_credential' };
    await save();
    expect(a.calls('proxy.connect')).toHaveLength(1);
    expect((await a.storage.get('connection')).state).toBe('disconnected');
  });

  it('offers the settings row from the state seen last, before asking the server', async () => {
    const { api: a } = api();
    await a.storage.set('connection', { state: 'connected', base: BASE });
    await createBackground(a).start();
    expect(a.calls('ui.setOfferedSlots').map((c) => c.args[0])).toEqual([['plugin-dialog']]);
    expect(a.calls('proxy.accounts')).toHaveLength(0);
  });

  it('reads the server address from the settings every user may read', async () => {
    const { api: a } = api({ connected: false, extra: { 'config.get': async () => ({ serverUrl: 'https://photos.example.org/immich/' }), 'proxy.connect': async () => ({ connected: false }) } });
    await createBackground(a).onAction({ actionId: 'from-immich', context: { composerId: 'c1' } });
    expect(a.calls('admin.getConfig')).toHaveLength(0);
    expect(a.calls('proxy.connect')[0].args[1]).toEqual({ mode: 'password', server: 'https://photos.example.org/immich' });
  });

  it('says why a PDF stays out of Immich', async () => {
    const { api: a, uploads } = api();
    await createBackground(a).onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1', name: 'invoice.pdf', type: 'application/pdf' } });
    expect(uploads).toHaveLength(0);
    expect(a.calls('toast.error').map((c) => c.args[0])).toEqual(['Immich only takes photos and videos, not invoice.pdf.']);
  });
});

describe('a switch to another mail account', () => {
  it('stops a save that has not gone out yet, and says so', async () => {
    const { api: a, uploads } = api({ extra: { 'email.getAttachment': async () => {
      a.switchAccount('b');
      await bg.accountSwitched();
      return { name: 'beach.jpg', type: 'image/jpeg', size: 1, data: new Uint8Array([1]).buffer };
    } } });
    const bg = createBackground(a);
    await noteLogin(a);
    await bg.onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1', name: 'beach.jpg' } });
    expect(uploads).toHaveLength(0);
    expect(a.calls('toast.error').map((c) => c.args[0])).toEqual([manifest.locales.en['error.switched']]);
  });

  it('offers the settings row by what the other account has, as the webmail keeps it per account', async () => {
    const { api: a } = api();
    const bg = createBackground(a);
    await a.storage.set('connection', { state: 'connected', base: BASE });
    await bg.start();
    expect(a.calls('ui.setOfferedSlots').at(-1).args[0]).toEqual(['plugin-dialog']);
    a.switchAccount('b');
    await a.storage.set('connection', { state: 'disconnected', suggestedServer: '' });
    await bg.accountSwitched();
    expect(a.calls('ui.setOfferedSlots').at(-1).args[0]).toEqual(['plugin-dialog', 'settings-section']);
  });
});

describe('plugin exports', () => {
  it('activates, and onAction answers at once while the dialog is open', async () => {
    const { api: a } = api({ dialog: new Promise(() => {}) });
    await activate(a);
    expect(a.calls('ui.setActions')).toHaveLength(2);
    expect(hooks.onAction({ actionId: 'from-immich', context: { composerId: 'c1' } })).toBeUndefined();
    expect(Object.keys(slots).sort()).toEqual(['plugin-dialog', 'settings-section']);
  });

  it('asks only for the permissions it uses', () => {
    expect(manifest.permissions.sort()).toEqual(['email:blob-read', 'email:blob-write', 'email:read', 'http:proxy', 'ui:composer-toolbar', 'ui:settings-section']);
    expect(manifest.credentials.personal.inject).toEqual({ type: 'header', name: 'X-API-Key' });
  });
});
