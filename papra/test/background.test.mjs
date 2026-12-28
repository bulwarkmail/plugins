import { describe, it, expect, vi } from 'vitest';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import { createBackground } from '../src/lib/background.js';
import { noteLogin } from '../src/lib/login.js';
import { ORGANIZATION_KEY, chooseOrganization } from '../src/lib/connection.js';
import { MAX_ATTACH_BYTES, attachDocuments, emlName } from '../src/lib/documents.js';
import { activate, hooks, slots } from '../src/index.js';
import manifest from '../manifest.json' with { type: 'json' };

const BASE = 'https://docs.example.com';
const enc = (s) => new TextEncoder().encode(s);

function api({ connected = true, confirm = false, dialog = null, organizations = [{ id: 'o1', name: 'Home' }], organizationsAnswer = null, extra = {} } = {}) {
  const uploads = [];
  const a = fakeApi({
    translations: manifest.locales,
    handlers: {
      'config.get': async () => ({}),
      'proxy.accounts': () => (connected ? [{ credentialId: 'personal', scope: 'user', origin: BASE, connected: true }] : []),
      'proxy.fetch': (cred, url, init) => {
        if (url === `${BASE}/api/organizations`) return organizationsAnswer ? organizationsAnswer() : proxyResponse(JSON.stringify({ organizations }));
        const m = /\/api\/organizations\/([^/]+)\/documents$/.exec(url);
        if (m && init.method === 'POST') {
          const body = new TextDecoder().decode(init.body);
          const name = /filename="([^"]+)"/.exec(body)[1];
          uploads.push({ cred, org: m[1], name, body });
          return proxyResponse(JSON.stringify({ document: { id: 'doc_new', name } }));
        }
        return proxyResponse('{}');
      },
      'email.get': async () => ({ id: 'e1', subject: 'Lease: signed / final' }),
      'email.getRaw': async () => enc('Subject: Lease\r\n\r\nhi').buffer,
      'email.getAttachment': async () => ({ name: 'lease.pdf', type: 'application/pdf', size: 4, data: enc('%PDF').buffer }),
      'ui.confirm': async () => confirm,
      'ui.openDialog': async () => dialog,
      ...extra,
    },
  });
  return { api: a, uploads };
}

describe('registerUi', () => {
  it('adds From Papra to the Attach menu and Save to Papra to attachments and the message', async () => {
    const { api: a } = api();
    await createBackground(a).registerUi();
    expect(a.calls('ui.setActions').map((c) => [c.args[0], c.args[1].map((x) => [x.id, x.label])])).toEqual([
      ['composer-attach-menu', [['from-papra', 'From Papra']]],
      ['attachment-menu', [['save-attachment', 'Save to Papra']]],
      ['reader-actions', [['save-message', 'Save message to Papra']]],
    ]);
  });
});

describe('Save to Papra', () => {
  it('saves an attachment straight into the only organization', async () => {
    const { api: a, uploads } = api();
    await createBackground(a).onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1', name: 'lease.pdf', type: 'application/pdf' } });
    expect(a.calls('ui.openDialog')).toHaveLength(0);
    expect(uploads.map((u) => [u.cred, u.org, u.name])).toEqual([['personal', 'o1', 'lease.pdf']]);
    expect(a.calls('toast.success').map((c) => c.args[0])).toEqual(['lease.pdf is in Papra.']);
  });

  it('saves the whole message as .eml', async () => {
    const { api: a, uploads } = api();
    await createBackground(a).onAction({ actionId: 'save-message', context: { emailId: 'e1' } });
    expect(uploads[0].name).toBe('Lease signed final.eml');
    expect(uploads[0].body).toContain('Content-Type: message/rfc822');
    expect(uploads[0].body).toContain('Subject: Lease');
  });

  it('asks which organization with several, starting at the last one picked, and remembers the choice', async () => {
    const organizations = [{ id: 'o1', name: 'Home' }, { id: 'o2', name: 'Work' }];
    const { api: a, uploads } = api({ organizations, dialog: { organizationId: 'o1' } });
    await a.storage.set(ORGANIZATION_KEY, 'o2');
    await createBackground(a).onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1', name: 'lease.pdf' } });
    expect(a.calls('ui.openDialog')[0].args[0].extraProps).toMatchObject({ view: 'save', kind: 'attachment', name: 'lease.pdf', organizationId: 'o2' });
    expect(uploads.map((u) => u.org)).toEqual(['o1']);
    expect(await a.storage.get(ORGANIZATION_KEY)).toBe('o1');
  });

  it('saves nothing when the organization dialog is cancelled', async () => {
    const { api: a, uploads } = api({ organizations: [{ id: 'o1', name: 'A' }, { id: 'o2', name: 'B' }], dialog: null });
    await createBackground(a).onAction({ actionId: 'save-message', context: { emailId: 'e1' } });
    expect(uploads).toHaveLength(0);
    expect(a.calls('email.getRaw')).toHaveLength(0);
  });

  it('says so when the account has no organization', async () => {
    const { api: a, uploads } = api({ organizations: [] });
    await createBackground(a).onAction({ actionId: 'save-message', context: { emailId: 'e1' } });
    expect(uploads).toHaveLength(0);
    expect(a.calls('toast.error').map((c) => c.args[0])).toEqual(["Your Papra account isn't in an organization yet. Create one in Papra first."]);
  });

  it("opens the app's Connect dialog at once, without a dialog of its own, and saves nothing when it is cancelled", async () => {
    const { api: a, uploads } = api({ connected: false, extra: { 'proxy.connect': async () => ({ connected: false }) } });
    await createBackground(a).onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1' } });
    expect(a.calls('ui.confirm')).toHaveLength(0);
    expect(a.calls('proxy.connect').map((c) => c.args[0])).toEqual(['personal']);
    expect(uploads).toHaveLength(0);
  });

  it('saves into the organization seen last without waiting for Papra to list them again', async () => {
    const { api: a, uploads } = api({ organizationsAnswer: () => new Promise(() => {}) });
    await a.storage.set('organizations', [{ id: 'o1', name: 'Home' }]);
    await createBackground(a).onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1', name: 'lease.pdf' } });
    expect(uploads.map((u) => u.org)).toEqual(['o1']);
  });

  it('says the file is in Papra already when Papra has the same bytes', async () => {
    const { api: a } = api({ extra: { 'proxy.fetch': (cred, url, init) => (url === `${BASE}/api/organizations`
      ? proxyResponse(JSON.stringify({ organizations: [{ id: 'o1', name: 'Home' }] }))
      : proxyResponse('{"error":{"code":"document.already_exists","message":"Document already exists"}}', { status: 409 })) } });
    await createBackground(a).onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1', name: 'lease.pdf' } });
    expect(a.calls('toast.error')).toHaveLength(0);
    expect(a.calls('toast.info').map((c) => c.args[0])).toEqual(['lease.pdf is in Papra already.']);
  });

  it('reads a message of a team mailbox from that account', async () => {
    const reads = [];
    const { api: a, uploads } = api({ extra: { 'email.getAttachment': async (...args) => { reads.push(args); return { name: 'lease.pdf', type: 'application/pdf', data: enc('%PDF').buffer }; } } });
    await createBackground(a).onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1', accountId: 'team-1' } });
    expect(reads).toEqual([['e1', 'b1', 'team-1']]);
    expect(uploads).toHaveLength(1);
  });
});

describe('connection state', () => {
  it('Disconnect in Settings keeps the key in Papra, says so, and brings the Connect row back', async () => {
    let connected = true;
    const { api: a } = api({ extra: { 'proxy.accounts': () => (connected ? [{ credentialId: 'personal', scope: 'user', origin: BASE, connected: true }] : []) } });
    const bg = createBackground(a);
    await a.storage.set('recent:o1', [{ id: 'd1', name: 'Lease.pdf' }]);
    await bg.refresh();
    expect(a.calls('ui.setOfferedSlots').at(-1).args[0]).toEqual(['plugin-dialog']);
    vi.useFakeTimers();
    try {
      bg.onDisconnect({ credentialId: 'personal' });
      connected = false;
      await vi.advanceTimersByTimeAsync(1000);
    } finally {
      vi.useRealTimers();
    }
    expect(Object.keys(a.storageSnapshot())).toEqual(['connection']);
    expect(a.calls('ui.setOfferedSlots').at(-1).args[0]).toEqual(['plugin-dialog', 'settings-section']);
    expect(a.calls('toast.info').map((c) => c.args[0])).toEqual([
      'Papra is disconnected. The API key is still in Papra: delete it under Settings > API keys if nothing else uses it.',
    ]);
  });

  it('stays connected when the account lookup failed, until the proxy has no credential', async () => {
    let answer = null;
    const { api: a, uploads } = api({ connected: false, extra: { 'proxy.connect': async () => ({ connected: false }) },
      organizationsAnswer: () => answer ?? proxyResponse(JSON.stringify({ organizations: [{ id: 'o1', name: 'Home' }] })) });
    const save = () => createBackground(a).onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1', name: 'lease.pdf' } });
    await a.storage.set('connection', { state: 'connected', base: BASE });
    await save();
    expect(uploads).toHaveLength(1);

    answer = proxyResponse('', { status: 503 });
    await save();
    expect(a.calls('toast.error')).toHaveLength(1);
    expect(a.calls('proxy.connect')).toHaveLength(0);
    expect((await a.storage.get('connection')).state).toBe('connected');

    answer = { ...proxyResponse('', { status: 404 }), proxyError: 'no_credential' };
    await save();
    expect(a.calls('proxy.connect')).toHaveLength(1);
    expect((await a.storage.get('connection')).state).toBe('disconnected');
  });

  it('keeps the settings row while connected to several organizations, to pick where saves go', async () => {
    const { api: a } = api({ organizations: [{ id: 'o1', name: 'Home' }, { id: 'o2', name: 'Work' }] });
    await createBackground(a).refresh();
    expect(a.calls('ui.setOfferedSlots').at(-1).args[0]).toEqual(['plugin-dialog', 'settings-section']);
  });

  it('says a key Papra refuses right after connecting was most likely copied wrong', async () => {
    let connected = false;
    const { api: a } = api({
      connected: false,
      organizationsAnswer: () => proxyResponse('{"error":{"code":"auth.unauthorized"}}', { status: 401 }),
      extra: {
        'proxy.accounts': () => (connected ? [{ credentialId: 'personal', scope: 'user', origin: BASE, connected: true }] : []),
        'proxy.connect': async () => { connected = true; return { connected: true }; },
        'proxy.disconnect': async () => { connected = false; return true; },
      },
    });
    const bg = createBackground(a);
    await bg.start();
    await bg.onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1' } });
    expect(a.calls('toast.error').map((c) => c.args[0])).toEqual(["Papra didn't accept this API key. Check that you copied all of it, then connect again."]);
    expect(a.calls('ui.setOfferedSlots').map((c) => c.args[0])).not.toContainEqual(['plugin-dialog']);
  });
});

describe('From Papra', () => {
  it('opens the picker for that composer and says how many went in', async () => {
    const { api: a } = api({ dialog: { attached: 2 } });
    expect(await createBackground(a).onAction({ actionId: 'from-papra', context: { composerId: 'c1' } })).toBe(2);
    expect(a.calls('ui.openDialog')[0].args[0].extraProps).toEqual({ view: 'picker', composerId: 'c1', base: BASE });
    expect(a.calls('toast.success').map((c) => c.args[0])).toEqual(['Attached from Papra: 2']);
  });

  it('attaches documents to the composer and skips downloading one too big for mail', async () => {
    const a = fakeApi({ handlers: { 'jmap.uploadBlob': async (b, name, type) => ({ blobId: `b-${name}`, size: b.byteLength, type }), 'composer.attach': async () => true } });
    const downloads = [];
    const client = { async download(org, doc) { downloads.push([org, doc.id]); return { data: new Uint8Array([1]).buffer, type: doc.type, name: doc.name }; } };
    const n = await attachDocuments(a, client, 'o1', 'c1', [{ id: 'd1', name: 'a.pdf', type: 'application/pdf', size: 1 }]);
    expect(n).toBe(1);
    expect(a.calls('composer.attach')[0].args).toEqual(['c1', { blobId: 'b-a.pdf', name: 'a.pdf', type: 'application/pdf', size: 1 }]);
    await expect(attachDocuments(a, client, 'o1', 'c1', [{ id: 'd2', name: 'big.zip', size: MAX_ATTACH_BYTES + 1 }])).rejects.toMatchObject({ key: 'error.attach_too_large' });
    expect(downloads).toEqual([['o1', 'd1']]);
  });
});

describe('a switch to another mail account', () => {
  it('stops a save that has not gone out yet, and says so', async () => {
    const { api: a, uploads } = api({ extra: { 'email.getAttachment': async () => {
      a.switchAccount('b');
      await bg.accountSwitched();
      return { name: 'lease.pdf', type: 'application/pdf', size: 1, data: new Uint8Array([1]).buffer };
    } } });
    const bg = createBackground(a);
    await noteLogin(a);
    await bg.onAction({ actionId: 'save-attachment', context: { emailId: 'e1', blobId: 'b1', name: 'lease.pdf' } });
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

describe('helpers and exports', () => {
  it('picks the stored organization while it exists, else the first', () => {
    const list = [{ id: 'a' }, { id: 'b' }];
    expect(chooseOrganization(list, 'b')).toBe('b');
    expect(chooseOrganization(list, 'gone')).toBe('a');
    expect(chooseOrganization([], 'a')).toBe('');
    expect(emlName('')).toBe('message.eml');
  });

  it('activates and answers hooks at once', async () => {
    const { api: a } = api({ dialog: new Promise(() => {}) });
    await activate(a);
    expect(a.calls('ui.setActions')).toHaveLength(3);
    expect(hooks.onAction({ actionId: 'from-papra', context: { composerId: 'c1' } })).toBeUndefined();
    expect(Object.keys(slots).sort()).toEqual(['plugin-dialog', 'settings-section']);
    expect(manifest.credentials.personal.inject).toEqual({ type: 'header', name: 'Authorization', prefix: 'Bearer ' });
    // The server address comes from the settings every user may read.
    expect(manifest.permissions).not.toContain('admin:config');
  });
});
