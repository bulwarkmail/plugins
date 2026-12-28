// With the setting encryptDrafts on and Encrypt ticked, a draft is saved encrypted to the
// user's own certificate: the server keeps the subject and the recipients, and the text, the HTML
// and the attachments only as CMS. The plugin opens such a draft again for the composer,
// which sends what it has, not the draft.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as asn1js from 'asn1js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import * as kit from '../../test-utils/ui-kit.mjs';
import { fakeKeystore } from './helpers/fake-keystore.mjs';
import { fakeIndexedDB } from './helpers/fake-indexeddb.mjs';
import { makeLeaf } from './helpers/test-certificates.mjs';
import { flipMacByte } from './helpers/auth-enveloped.mjs';
import { importPkcs12, unlockPrivateKey } from '../src/pkcs12.js';
import { saveKeyRecord, saveSessionKeys } from '../src/key-storage.js';
import { smimeEncrypt } from '../src/smime-encrypt.js';
import { armoredCms, draftContent, sealedDraft } from '../src/drafts.js';
import { pemToDer } from '../src/certificate-utils.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const manifest = JSON.parse(readFileSync(path.join(here, '../manifest.json'), 'utf8'));
const fixture = (name) => readFileSync(path.join(here, 'fixtures', name));
const en = manifest.locales.en;

const FROM = 'smime-test@example.com';
const PASS = 'storage passphrase';
const SECRET = 'Secret plans 7f3a';
const FILE = new TextEncoder().encode('Attachment bytes 91c2');
const OID_AUTH_ENVELOPED_DATA = '1.2.840.113549.1.9.16.1.23';
const OID_AES_256_GCM = '2.16.840.1.101.3.4.1.46';
const pemBytes = (pem) => new Uint8Array(Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64'));

/** Every OID in the DER, in order. */
function oids(bytes) {
  const found = [];
  const walk = (node) => {
    if (node instanceof asn1js.ObjectIdentifier) found.push(node.valueBlock.toString());
    for (const child of node.valueBlock?.value ?? []) walk(child);
  };
  walk(asn1js.fromBER(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)).result);
  return found;
}
const decode = (bytes) => new TextDecoder().decode(bytes);
const blobBytes = async (blob) => new Uint8Array(await blob.arrayBuffer());

let code;
let keyRecord;
let renewedRecord;

beforeAll(async () => {
  const out = await build({
    entryPoints: [path.join(here, '../src/index.js')],
    bundle: true, format: 'cjs', platform: 'browser', target: 'es2020', write: false, logLevel: 'silent',
    alias: { crypto: path.join(here, '../src/node-crypto-shim.js') },
    external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', '@plugin-host', '@plugin-host/ui'],
  });
  code = out.outputFiles[0].text;
  const load = async (name) => {
    const p12 = Uint8Array.from(fixture(name));
    return (await importPkcs12(p12.buffer.slice(p12.byteOffset, p12.byteOffset + p12.byteLength), 'fixture', PASS)).keyRecord;
  };
  keyRecord = await load('test.p12');
  renewedRecord = await load('renewed.p12');
}, 120_000);

beforeEach(async () => {
  globalThis.indexedDB = fakeIndexedDB();
  await saveKeyRecord(keyRecord);
});

async function unlock(record = keyRecord) {
  const { signingKey, decryptionKey, sealedPkcs8 } = await unlockPrivateKey(record, PASS);
  await saveSessionKeys({ id: record.id, signingKey, decryptionKey, sealedPkcs8 });
}

// The server's blobs: the composer's upload of the attachment, and whatever the plugin uploads.
// The setting encryptDrafts is on and Encrypt ticked by default unless a test says otherwise.
function plugin({ uploadFails = false, accounts, settings = { encryptDrafts: true }, passphrase, slow, ticked = true, keystore, savedDraft, inDrafts, confirm } = {}) {
  const blobs = new Map([['upload-1', FILE]]);
  let uploads = 0;
  const api = fakeApi({
    id: 'smime',
    settings,
    translations: manifest.locales,
    ...(keystore ? { hostFeatures: { keystore: true } } : {}),
    handlers: {
      ...keystore?.handlers,
      'jmap.fetchBlob': async (blobId) => {
        if (!blobs.has(blobId)) throw new Error('blobNotFound');
        return blobs.get(blobId);
      },
      'jmap.uploadBlob': async (bytes, name, type) => {
        if (uploadFails) throw new Error('Upload refused');
        if (slow) await slow(name);
        const blobId = `blob-${++uploads}`;
        blobs.set(blobId, new Uint8Array(bytes));
        return { blobId, size: bytes.byteLength, type };
      },
      ...(accounts ? { 'user.getAccounts': async () => accounts } : {}),
      ...(savedDraft ? { 'email.get': async () => savedDraft() } : {}),
      'mailboxes.list': async () => [{ id: 'theirs', role: 'drafts', isShared: true }, { id: 'mine', role: 'drafts', isShared: false }],
      'email.list': async ({ mailboxId }) => (mailboxId === 'mine' ? inDrafts : []),
      'ui.setActions': async () => {},
      'jmap.sendRaw': async () => {},
      ...(confirm ? { 'ui.confirm': confirm } : {}),
      // The host shows the dialog until the plugin's check of what was typed passes.
      'ui.prompt': async ({ validate }) => (passphrase && !(await validate({ pass: passphrase })) ? { pass: passphrase } : null),
    },
  });
  void api.storage.set('prefs.v1', { defaultSign: false, defaultEncrypt: ticked });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, (id) => {
    if (id === '@plugin-host') return api;
    if (id === '@plugin-host/ui') return kit;
    return require(id);
  });
  return { api, blobs, hooks: mod.exports.hooks };
}

// As the composer hands it to onBeforeDraftAutoSave.
const draft = (over = {}) => ({
  to: ['Bob <bob@example.org>'],
  subject: 'Plans',
  body: SECRET,
  htmlBody: `<p>${SECRET}</p>`,
  fromEmail: FROM,
  identityId: 'identity',
  attachments: [{ blobId: 'upload-1', name: 'plans.pdf', type: 'application/pdf', size: FILE.length, draftAttachmentId: 'a1' }],
  ...over,
});

// The saved draft as Email/get gives it back to onBeforeEditDraft: a text-only message,
// whose text part is listed as the HTML body too.
const fetched = (saved) => ({
  id: 'draft-1',
  subject: saved.subject,
  textBody: [{ partId: '1', type: 'text/plain' }],
  htmlBody: [{ partId: '1', type: 'text/plain' }],
  bodyValues: { 1: { value: saved.body } },
  attachments: saved.attachments.map(({ blobId, name, type, size }) => ({ blobId, name, type, size })),
});

const toasts = (api) => api.calls('toast.error').map((c) => c.args[0]);

describe('saving a draft', () => {
  it('leaves the draft as it is with the setting off, or with Encrypt not ticked', async () => {
    expect(manifest.settingsSchema.encryptDrafts).toMatchObject({ type: 'boolean', default: true });
    for (const options of [{ settings: { encryptDrafts: false } }, { ticked: false }]) {
      const { api, hooks } = plugin(options);
      expect(await hooks.onBeforeDraftAutoSave(draft())).toBeUndefined();
      expect(api.calls('jmap.uploadBlob')).toEqual([]);
    }
  });

  it('follows Encrypt in the composer the draft comes from', async () => {
    const { hooks } = plugin({ ticked: false });
    await hooks.onAction({ surface: 'composer-options-menu', actionId: 'encrypt', context: { composerId: 'one' } });
    expect((await hooks.onBeforeDraftAutoSave(draft({ composerId: 'one' }))).body).not.toContain(SECRET);
    expect(await hooks.onBeforeDraftAutoSave(draft({ composerId: 'two' }))).toBeUndefined();
  });

  it('keeps the text, the HTML and the attachment only encrypted, also with the key locked', async () => {
    const { blobs, hooks } = plugin();
    const saved = await hooks.onBeforeDraftAutoSave(draft());

    expect(saved.subject).toBe('Plans');
    expect(saved.to).toEqual(['Bob <bob@example.org>']);
    expect(saved.htmlBody).toBeUndefined();
    expect(saved.body.startsWith(`${en['draft.note']}\r\n\r\n-----BEGIN CMS-----\r\n`)).toBe(true);
    const server = JSON.stringify(saved);
    for (const plain of [SECRET, 'plans.pdf', 'application/pdf']) expect(server).not.toContain(plain);

    expect(saved.attachments).toHaveLength(1);
    const [part] = saved.attachments;
    expect(part).toMatchObject({ type: 'application/pkcs7-mime', size: blobs.get(part.blobId).byteLength });
    expect(part.name).toMatch(/^[0-9a-f-]{36}\.p7m$/);
    expect(decode(blobs.get(part.blobId))).not.toContain(decode(FILE));
  });

  // AEAD content encryption belongs in AuthEnvelopedData (RFC 5083/5084), and a reader other
  // than the plugin can open it: OpenSSL, given the key, gets the text and the attachment back.
  it('writes AuthEnvelopedData with AES-GCM, which OpenSSL opens with the key', async () => {
    const { blobs, hooks } = plugin();
    const saved = await hooks.onBeforeDraftAutoSave(draft());
    const body = oids(pemBytes(armoredCms(saved.body)));
    expect(body[0]).toBe(OID_AUTH_ENVELOPED_DATA);
    expect(body).toContain(OID_AES_256_GCM);

    const dir = mkdtempSync(path.join(tmpdir(), 'smime-draft-'));
    try {
      const open = (file, inform) => {
        execFileSync('openssl', ['cms', '-decrypt', '-binary', '-inform', inform, '-in', path.join(dir, file),
          '-out', path.join(dir, 'out'), '-recip', path.join(here, 'fixtures/cert.pem'), '-inkey', path.join(here, 'fixtures/key.pem')],
        { stdio: ['ignore', 'ignore', 'pipe'] });
        return readFileSync(path.join(dir, 'out'));
      };
      writeFileSync(path.join(dir, 'body.txt'), saved.body);
      const content = JSON.parse(open('body.txt', 'PEM').toString('utf8'));
      expect(content).toMatchObject({ text: SECRET, html: `<p>${SECRET}</p>`, attachments: [{ name: 'plans.pdf', type: 'application/pdf' }] });
      writeFileSync(path.join(dir, 'part.p7m'), blobs.get(saved.attachments[0].blobId));
      expect(new Uint8Array(open('part.p7m', 'DER'))).toEqual(FILE);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uploads an attachment once for the saves that follow', async () => {
    const { api, hooks } = plugin();
    const first = await hooks.onBeforeDraftAutoSave(draft());
    const second = await hooks.onBeforeDraftAutoSave(draft({ body: `${SECRET} and more` }));
    expect(api.calls('jmap.uploadBlob')).toHaveLength(1);
    expect(second.attachments).toEqual(first.attachments);
    expect(second.body).not.toBe(first.body);
  });

  it('hands back a draft without the text that can\'t be saved, when an attachment can\'t be encrypted', async () => {
    const { api, hooks } = plugin({ uploadFails: true });
    const saved = await hooks.onBeforeDraftAutoSave(draft());
    const server = JSON.stringify(saved);
    for (const plain of [SECRET, 'plans.pdf', 'application/pdf']) expect(server).not.toContain(plain);
    expect(saved.attachments).toEqual([{ blobId: 'smime-draft-not-encrypted', name: 'smime-draft.p7m', type: 'application/pkcs7-mime', size: 1 }]);
    // The webmail reads the recipients before it saves: this one fails also on a device that
    // is offline, where drafts are kept with any attachment.
    expect(saved.to).toBeNull();
    // Said once, not at every autosave.
    await hooks.onBeforeDraftAutoSave(draft({ body: `${SECRET} and more` }));
    expect(toasts(api)).toEqual([en['draft.notSaved'].replace('{option}', en['compose.encrypt'])]);
  });

  it('gives up before the webmail does, whatever takes too long, and never saves the text', async () => {
    const { api, hooks } = plugin({ slow: () => new Promise(() => {}) });
    const attachment = hooks.onBeforeDraftAutoSave(draft());
    const hanging = plugin();
    hanging.api.storage.get = () => new Promise(() => {});
    hanging.api.user = { getAccounts: () => new Promise(() => {}) };
    const account = hanging.hooks.onBeforeDraftAutoSave(draft());
    const started = Date.now();
    for (const saved of await Promise.all([attachment, account])) {
      expect(JSON.stringify(saved)).not.toContain(SECRET);
      expect(saved.to).toBeNull();
    }
    expect(Date.now() - started).toBeLessThan(4900);
    // The upload goes on: the next save finds it done.
    expect(toasts(api)).toEqual([]);
  }, 15_000);

  it('saves and sends the attachment also once the composer\'s upload is gone from the server', async () => {
    const { api, blobs, hooks } = plugin();
    await hooks.onBeforeDraftAutoSave(draft());
    blobs.delete('upload-1');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 3_600_000);
    try {
      const later = await hooks.onBeforeDraftAutoSave(draft());
      expect(later.attachments).toEqual([expect.objectContaining({ blobId: 'blob-2' })]);
    } finally {
      vi.restoreAllMocks();
    }
    expect(await hooks.onComposeSend({ ...draft(), to: [FROM], cc: [], bcc: [], textBody: SECRET, sign: false, encrypt: true })).toBe(false);
    expect(api.calls('jmap.sendRaw')).toHaveLength(1);
    expect(toasts(api)).toEqual([]);
  });

  it('never encrypts to a key that can only sign, which could not open the draft', async () => {
    const signOnly = await makeLeaf(null, { cn: 'Signing', emails: [FROM], keyUsage: ['digitalSignature'], notBefore: new Date(Date.now() - 60_000) });
    await saveKeyRecord({ ...renewedRecord, id: 'sign-only', certificate: signOnly.der, notBefore: new Date(Date.now() - 60_000).toISOString() });
    const { hooks } = plugin();
    const saved = await hooks.onBeforeDraftAutoSave(draft({ attachments: [] }));
    await unlock();
    expect((await hooks.onBeforeEditDraft(fetched(saved))).bodyValues.text.value).toBe(SECRET);
  });

  it('leaves the draft as it is without a key', async () => {
    globalThis.indexedDB = fakeIndexedDB();
    const { api, hooks } = plugin();
    expect(await hooks.onBeforeDraftAutoSave(draft())).toBeUndefined();
    expect(api.calls('jmap.uploadBlob')).toEqual([]);
  });

  it('encrypts to the account\'s key from an address the key doesn\'t name, but not from another signed-in account', async () => {
    const accounts = [
      { id: 'one', serverUrl: 'https://one.example', email: FROM, isActive: true },
      { id: 'two', serverUrl: 'https://two.example', email: 'me@two.example', username: 'me@two.example', isActive: false },
    ];
    const { hooks } = plugin({ accounts });
    const alias = await hooks.onBeforeDraftAutoSave(draft({ fromEmail: 'info@example.com', attachments: [] }));
    expect(alias.body).toContain('-----BEGIN CMS-----');
    expect(alias.body).not.toContain(SECRET);
    // Encrypt is ticked, so it isn't saved in plain text either.
    const other = await hooks.onBeforeDraftAutoSave(draft({ fromEmail: 'me@two.example' }));
    expect(JSON.stringify(other)).not.toContain(SECRET);
    expect(other.attachments).toEqual([expect.objectContaining({ blobId: 'smime-draft-not-encrypted' })]);
  });

  it('encrypts to a key of the system store when none is imported, and opens the draft with it', async () => {
    globalThis.indexedDB = fakeIndexedDB();
    const keystore = fakeKeystore([{ certificate: fixture('cert.pem').toString(), key: fixture('key.pem').toString() }]);
    const { hooks } = plugin({ keystore });
    const saved = await hooks.onBeforeDraftAutoSave(draft());
    expect(JSON.stringify(saved)).not.toContain(SECRET);
    const opened = await hooks.onBeforeEditDraft(fetched(saved));
    expect(opened.bodyValues.text.value).toBe(SECRET);
    expect(opened.attachments).toHaveLength(1);
  });
});

describe('the version saved before Encrypt was ticked', () => {
  async function replaced(left) {
    const it = plugin({ inDrafts: left });
    await it.hooks.onBeforeDraftAutoSave(draft({ composerId: 'one', draftId: 'draft-1', attachments: [] }));
    await it.hooks.onDraftAutoSave({ draftId: 'draft-2', subject: 'Plans' });
    return it.api.calls('toast.warning').map((c) => c.args[0]);
  }

  it('is named when the server still has it after the encrypted save', async () => {
    expect(await replaced([{ id: 'draft-2', preview: 'x' }, { id: 'draft-1', preview: SECRET }])).toEqual([en['draft.left']]);
  });

  it('is not mentioned when it has gone, or was encrypted too', async () => {
    expect(await replaced([{ id: 'draft-2', preview: 'x' }])).toEqual([]);
    expect(await replaced([{ id: 'draft-1', preview: `${en['draft.note']} -----BEGIN CMS----- MIIB` }])).toEqual([]);
  });
});

describe('a composer opened from an encrypted draft', () => {
  const click = (hooks, composerId) => hooks.onAction({ surface: 'composer-options-menu', actionId: 'encrypt', context: { composerId } });
  async function reopened() {
    const it = plugin({ ticked: false });
    await click(it.hooks, 'first');
    const saved = await it.hooks.onBeforeDraftAutoSave(draft({ composerId: 'first', attachments: [] }));
    await unlock();
    await it.hooks.onBeforeEditDraft({ ...fetched(saved), to: [{ name: 'Bob', email: 'bob@example.org' }] });
    return it;
  }
  const next = (over) => draft({ composerId: 'second', draftId: 'draft-1', attachments: [], ...over });
  const ticks = (api) => api.calls('ui.setActionState').filter((c) => c.args[1] === 'encrypt').map((c) => c.args[2]);

  it('has Encrypt ticked with the first save, and goes on saving encrypted', async () => {
    const { api, hooks } = await reopened();
    expect((await hooks.onBeforeDraftAutoSave(next())).body).not.toContain(SECRET);
    expect(ticks(api).at(-1)).toMatchObject({ composerId: 'second', checked: true });
    expect((await hooks.onBeforeDraftAutoSave(next({ draftId: 'draft-2' }))).body).not.toContain(SECRET);
  });

  it('has Encrypt ticked when it is sent without a change', async () => {
    const { api, hooks } = await reopened();
    await hooks.onBeforeEmailSend({ composerId: 'second', to: ['Bob <bob@example.org>'], cc: [], bcc: [], subject: 'Plans', textBody: SECRET, fromEmail: FROM });
    expect(ticks(api).at(-1)).toMatchObject({ composerId: 'second', checked: true });
  });

  // The webmail adds the identity's own Bcc addresses to a send, not to the draft.
  it('has Encrypt ticked in each composer when two drafts are alike, also with an automatic Bcc', async () => {
    const { api, hooks } = await reopened();
    const saved = (await hooks.onBeforeDraftAutoSave(draft({ composerId: 'first', attachments: [] })));
    await hooks.onBeforeEditDraft({ ...fetched(saved), id: 'draft-9', to: [{ name: 'Bob', email: 'bob@example.org' }] });
    const send = (composerId) => hooks.onBeforeEmailSend({ composerId, to: ['bob@example.org'], cc: [], bcc: ['archive@example.com'], subject: 'Plans', textBody: SECRET, fromEmail: FROM });
    for (const composerId of ['second', 'second', 'third']) {
      await send(composerId);
      expect(ticks(api).at(-1)).toMatchObject({ composerId, checked: true });
    }
    const before = ticks(api).length;
    await send('fourth');
    expect(ticks(api)).toHaveLength(before);
  });

  it('has Encrypt ticked after the webmail moved the composer, which gives it a new id', async () => {
    const it = plugin({ ticked: false, savedDraft: () => ({ text: saved.body }) });
    await click(it.hooks, 'first');
    const saved = await it.hooks.onBeforeDraftAutoSave(draft({ composerId: 'first', attachments: [] }));
    expect((await it.hooks.onBeforeDraftAutoSave(next({ composerId: 'moved' }))).body).not.toContain(SECRET);
    expect(ticks(it.api).at(-1)).toMatchObject({ composerId: 'moved', checked: true });
    const plain = plugin({ ticked: false, savedDraft: () => ({ text: SECRET }) });
    expect(await plain.hooks.onBeforeDraftAutoSave(next())).toBeUndefined();
  });

  it('keeps Encrypt unticked when the user unticked it there', async () => {
    const { hooks } = await reopened();
    await click(hooks, 'second');
    await click(hooks, 'second');
    expect(await hooks.onBeforeDraftAutoSave(next())).toBeUndefined();
  });
});

describe('opening a saved draft', () => {
  it('gives the composer the text, the HTML and the attachment back, uploaded again', async () => {
    const { blobs, hooks } = plugin();
    const saved = await hooks.onBeforeDraftAutoSave(draft());
    await unlock();
    const opened = await hooks.onBeforeEditDraft(fetched(saved));

    expect(opened.id).toBe('draft-1');
    expect(opened.textBody).toEqual([{ partId: 'text', type: 'text/plain' }]);
    expect(opened.htmlBody).toEqual([{ partId: 'html', type: 'text/html' }]);
    expect(opened.bodyValues).toEqual({ text: { value: SECRET }, html: { value: `<p>${SECRET}</p>` } });
    expect(opened.attachments).toHaveLength(1);
    const [att] = opened.attachments;
    expect(att).toMatchObject({ name: 'plans.pdf', type: 'application/pdf', size: FILE.length });
    expect(att.blobId).not.toBe(saved.attachments[0].blobId);
    expect(blobs.get(att.blobId)).toEqual(FILE);
  });

  it('opens a plain-text draft as plain text', async () => {
    const { hooks } = plugin();
    const saved = await hooks.onBeforeDraftAutoSave(draft({ htmlBody: undefined, attachments: [] }));
    await unlock();
    const opened = await hooks.onBeforeEditDraft(fetched(saved));
    expect(opened.htmlBody).toEqual([{ partId: 'text', type: 'text/plain' }]);
    expect(opened.bodyValues).toEqual({ text: { value: SECRET } });
    expect(opened.attachments).toEqual([]);
  });

  it('asks for the passphrase when the key is locked, and opens the draft', async () => {
    const { api, hooks } = plugin({ passphrase: PASS });
    const saved = await hooks.onBeforeDraftAutoSave(draft());
    const opened = await hooks.onBeforeEditDraft(fetched(saved));
    expect(opened.bodyValues.text.value).toBe(SECRET);
    expect(api.calls('ui.prompt')).toHaveLength(1);
    expect(api.calls('ui.prompt')[0].args[0]).toMatchObject({ message: en['draft.note'], confirmLabel: en['unlock.confirm'] });
    expect(toasts(api)).toEqual([]);
  });

  it('says so when the attachments take too long, and opens the draft on the next try', async () => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const { api, hooks } = plugin({ slow: (name) => (name === 'attachment' ? held : undefined) });
    const saved = await hooks.onBeforeDraftAutoSave(draft());
    await unlock();
    expect(await hooks.onBeforeEditDraft(fetched(saved))).toBeUndefined();
    expect(toasts(api)).toEqual([en['draft.slow']]);
    release();
    expect((await hooks.onBeforeEditDraft(fetched(saved))).attachments).toHaveLength(1);
    // The file that was on its way is used, not a second one.
    expect(api.calls('jmap.uploadBlob').filter((c) => c.args[1] === 'attachment')).toHaveLength(1);
  }, 15_000);

  it('is neither saved over nor sent while it could not be opened', async () => {
    const { hooks } = plugin();
    const saved = await hooks.onBeforeDraftAutoSave(draft({ attachments: [] }));
    globalThis.indexedDB = fakeIndexedDB();
    const elsewhere = plugin();
    expect(await elsewhere.hooks.onBeforeEditDraft(fetched(saved))).toBeUndefined();
    const over = await elsewhere.hooks.onBeforeDraftAutoSave(draft({ composerId: 'one', draftId: 'draft-1', body: saved.body, htmlBody: undefined, attachments: [] }));
    expect(over.to).toBeNull();
    expect(elsewhere.api.calls('ui.confirm')).toEqual([]);
    expect(await elsewhere.hooks.onBeforeEmailSend({ to: ['bob@example.org'], subject: 'Plans', textBody: saved.body, fromEmail: FROM })).toBe(false);
    expect(new Set(toasts(elsewhere.api))).toEqual(new Set([en['banner.undecryptable']]));
  });

  it('leaves it as it is with the key locked, and says to unlock it', async () => {
    const { api, hooks } = plugin();
    const saved = await hooks.onBeforeDraftAutoSave(draft());
    expect(await hooks.onBeforeEditDraft(fetched(saved))).toBeUndefined();
    expect(toasts(api)).toEqual([en['banner.locked']]);
  });

  it('leaves a draft alone that the plugin didn\'t encrypt', async () => {
    const { api, hooks } = plugin();
    await unlock();
    expect(await hooks.onBeforeEditDraft(fetched(draft({ attachments: [] })))).toBeUndefined();
    expect(toasts(api)).toEqual([]);
  });

  // CBC lets whoever holds the ciphertext reshape the plaintext; the plugin saves with AES-GCM.
  it('doesn\'t open a draft encrypted without integrity protection', async () => {
    const { api, hooks } = plugin();
    const content = draftContent(draft({ attachments: [] }), []);
    const cbc = new Uint8Array(await (await smimeEncrypt(content, [], keyRecord.certificate, false)).arrayBuffer());
    await unlock();
    expect(await hooks.onBeforeEditDraft(fetched(sealedDraft(draft(), en['draft.note'], cbc, [])))).toBeUndefined();
    expect(toasts(api)).toEqual([en['banner.encryptedDamaged']]);
  });

  it('doesn\'t open a draft that was changed on the server', async () => {
    const { api, hooks } = plugin();
    const saved = await hooks.onBeforeDraftAutoSave(draft({ attachments: [] }));
    const changed = new Uint8Array(flipMacByte(pemBytes(armoredCms(saved.body)).buffer));
    await unlock();
    expect(await hooks.onBeforeEditDraft(fetched(sealedDraft(draft(), en['draft.note'], changed, [])))).toBeUndefined();
    expect(toasts(api)).toHaveLength(1);
  });
});

// The composer then holds the note and the CMS, with the draft's id and its encrypted parts.
describe('writing in the composer of a draft that did not open', () => {
  const TYPED = 'Typed below 5d1e';
  const composer = (saved, over = {}) => draft({
    composerId: 'one', draftId: 'draft-1', body: `${saved.body}${TYPED}`, htmlBody: undefined, attachments: saved.attachments, ...over,
  });

  /** A saved draft that failed to open: with the key locked, or (`keyless`) in a browser without it. */
  async function unopened({ keyless = false, confirm, ...options } = {}) {
    const saved = await plugin().hooks.onBeforeDraftAutoSave(draft());
    if (keyless) globalThis.indexedDB = fakeIndexedDB();
    const it = plugin({ ...options, confirm });
    expect(await it.hooks.onBeforeEditDraft(fetched(saved))).toBeUndefined();
    return { ...it, saved };
  }

  it('saves the text encrypted as a new draft, also with the setting off and Encrypt not ticked', async () => {
    for (const options of [{}, { settings: { encryptDrafts: false }, ticked: false }]) {
      const { api, hooks, saved } = await unopened(options);
      const first = await hooks.onBeforeDraftAutoSave(composer(saved));
      expect(first.draftId).toBeUndefined();
      expect(first.to).toEqual(['Bob <bob@example.org>']);
      expect(first.attachments).toEqual([]);
      expect(JSON.stringify(first)).not.toContain(TYPED);
      expect(api.calls('toast.info').map((c) => c.args[0])).toEqual([en['draft.beside']]);

      // The composer goes on with the new draft's id, which the next save replaces.
      const second = await hooks.onBeforeDraftAutoSave(composer(saved, { draftId: 'draft-2', body: `${saved.body}${TYPED} on` }));
      expect(second.draftId).toBe('draft-2');
      expect(api.calls('toast.info')).toHaveLength(1);
      await unlock();
      expect((await hooks.onBeforeEditDraft(fetched(second))).bodyValues).toEqual({ text: { value: `${TYPED} on` } });
      globalThis.indexedDB = fakeIndexedDB();
      await saveKeyRecord(keyRecord);
    }
  });

  it('leaves the encrypted draft alone also when the user deleted its note and text in the composer', async () => {
    const { hooks, saved } = await unopened();
    const next = await hooks.onBeforeDraftAutoSave(composer(saved, { body: TYPED }));
    expect(next.draftId).toBeUndefined();
    expect(next.body).not.toContain(TYPED);
    await unlock();
    expect((await hooks.onBeforeEditDraft(fetched(next))).bodyValues.text.value).toBe(TYPED);
  });

  it('keeps an attachment added there, and what was written after a switch to HTML', async () => {
    const { hooks, saved } = await unopened();
    const lines = saved.body.trim().split('\r\n').filter(Boolean);
    const htmlBody = `<p>${lines[0]}</p><p>${lines.slice(1, 3).join('<br>')}</p><p>${lines.slice(3).join('<br>')}</p><p><b>${TYPED}</b></p>`;
    const next = await hooks.onBeforeDraftAutoSave(composer(saved, { htmlBody, attachments: [...saved.attachments, ...draft().attachments] }));
    expect(next.attachments).toHaveLength(1);
    await unlock();
    const opened = await hooks.onBeforeEditDraft(fetched(next));
    expect(opened.attachments).toEqual([expect.objectContaining({ name: 'plans.pdf' })]);
    expect(opened.bodyValues.text.value).toBe(TYPED);
    expect(opened.bodyValues.html.value).toBe(`<p></p><p></p><p></p><p><b>${TYPED}</b></p>`);
  });

  it('without a key asks once before it saves the text unencrypted, as a new draft', async () => {
    const { api, hooks, saved } = await unopened({ keyless: true, confirm: async () => true });
    const first = await hooks.onBeforeDraftAutoSave(composer(saved));
    expect(first).toMatchObject({ body: TYPED, draftId: undefined, attachments: [] });
    expect(api.calls('ui.confirm')[0].args[0]).toEqual({ title: en['draft.plain'], message: en['draft.beside'] });
    const second = await hooks.onBeforeDraftAutoSave(composer(saved, { draftId: 'draft-2', body: `${saved.body}${TYPED} on` }));
    expect(second).toMatchObject({ body: `${TYPED} on`, draftId: 'draft-2' });
    expect(api.calls('ui.confirm')).toHaveLength(1);
  });

  it('saves nothing after a No, and asks again when the same text is saved again', async () => {
    const { api, hooks, saved } = await unopened({ keyless: true, confirm: async () => false });
    const more = composer(saved, { body: `${saved.body}${TYPED} on` });
    // As in the webmail, each save gives the attachments new ids.
    const other = { ...more, subject: 'Other plans', attachments: draft().attachments };
    const later = { ...other, attachments: [{ ...other.attachments[0], draftAttachmentId: 'a2' }] };
    for (const [next, asked] of [[composer(saved), 1], [more, 1], [other, 1], [later, 2]]) {
      const refused = await hooks.onBeforeDraftAutoSave(next);
      expect(refused.to).toBeNull();
      expect(JSON.stringify(refused)).not.toContain(TYPED);
      expect(api.calls('ui.confirm')).toHaveLength(asked);
    }
  });

  // The webmail's 5 seconds don't run while the dialog is open, up to 10 minutes.
  it('waits for the answer, and gives up before the webmail does', async () => {
    let answer;
    const { api, hooks, saved } = await unopened({ keyless: true, confirm: () => new Promise((resolve) => { answer = resolve; }) });
    const timers = globalThis.setTimeout;
    const waits = [];
    let soon = false;
    globalThis.setTimeout = (run, ms, ...args) => {
      if (ms > 4000) waits.push(ms);
      return timers(run, ms > 4000 && soon ? 20 : ms, ...args);
    };
    try {
      let done = false;
      const first = hooks.onBeforeDraftAutoSave(composer(saved)).then((result) => { done = true; return result; });
      await new Promise((resolve) => { timers(resolve, 4300); });
      expect(done).toBe(false);
      answer(true);
      expect((await first).body).toBe(TYPED);

      soon = true;
      const late = composer(saved, { composerId: 'two' });
      expect((await hooks.onBeforeDraftAutoSave(late)).to).toBeNull();
      expect(Math.max(...waits)).toBeLessThan(9.5 * 60_000);
      answer(true);
      expect((await hooks.onBeforeDraftAutoSave(late)).body).toBe(TYPED);
      expect(api.calls('ui.confirm')).toHaveLength(2);
    } finally {
      globalThis.setTimeout = timers;
    }
  }, 15_000);

  // The other window's page saw the draft fail to open, this one didn't.
  it('asks also in a composer that came from another window without the note and the text', async () => {
    const saved = await plugin().hooks.onBeforeDraftAutoSave(draft());
    globalThis.indexedDB = fakeIndexedDB();
    const { api, hooks } = plugin({ savedDraft: () => ({ text: saved.body }), confirm: async () => true });
    const next = await hooks.onBeforeDraftAutoSave(composer(saved, { body: TYPED, attachments: [] }));
    expect(next).toMatchObject({ body: TYPED, draftId: undefined });
    expect(api.calls('ui.confirm')).toHaveLength(1);
  });

  it('asks before it saves unencrypted when the user unticked Encrypt there', async () => {
    const { api, hooks, saved } = await unopened({ confirm: async () => false });
    await hooks.onAction({ surface: 'composer-options-menu', actionId: 'encrypt', context: { composerId: 'one' } });
    expect((await hooks.onBeforeDraftAutoSave(composer(saved))).to).toBeNull();
    expect(api.calls('ui.confirm')).toHaveLength(1);
  });
});

describe('after the certificate is renewed', () => {
  it('opens a draft saved under the old certificate while its key is imported, and saves the next to the new one', async () => {
    const { api, blobs, hooks } = plugin();
    const old = await hooks.onBeforeDraftAutoSave(draft());
    await saveKeyRecord(renewedRecord);
    await unlock(keyRecord);
    expect((await hooks.onBeforeEditDraft(fetched(old))).bodyValues.text.value).toBe(SECRET);

    const next = await hooks.onBeforeDraftAutoSave(draft());
    // The old key, unlocked, doesn't open it: it is encrypted to the new certificate only.
    expect(await hooks.onBeforeEditDraft(fetched(next))).toBeUndefined();
    expect(toasts(api)).toEqual([en['banner.locked']]);
    // On another device with just the renewed key, the attachment from the
    // earlier save has to open too, even though its upload id never changed.
    globalThis.indexedDB = fakeIndexedDB();
    await saveKeyRecord(renewedRecord);
    await unlock(renewedRecord);
    const other = plugin();
    const part = next.attachments[0].blobId;
    other.blobs.set(part, blobs.get(part));
    const opened = await other.hooks.onBeforeEditDraft(fetched(next));
    expect(opened.bodyValues.text.value).toBe(SECRET);
    expect(other.blobs.get(opened.attachments[0].blobId)).toEqual(FILE);
  });
});

describe('sending from an unopened draft', () => {
  const outgoing = (textBody) => ({ to: ['bob@example.org'], cc: [], bcc: [], subject: 'Plans', textBody, identityId: 'i', fromEmail: FROM });

  it('stops the send, which would hand the recipient the ciphertext', async () => {
    const { api, hooks } = plugin();
    const saved = await hooks.onBeforeDraftAutoSave(draft({ attachments: [] }));
    // What the composer holds after opening the draft with the key locked.
    expect(await hooks.onBeforeEmailSend(outgoing(saved.body))).toBe(false);
    expect(toasts(api)).toEqual([en['banner.locked']]);
  });

  it('sends the text a draft was opened into', async () => {
    const { api, hooks } = plugin();
    const saved = await hooks.onBeforeDraftAutoSave(draft({ attachments: [] }));
    await unlock();
    const opened = await hooks.onBeforeEditDraft(fetched(saved));
    expect(await hooks.onBeforeEmailSend(outgoing(opened.bodyValues.text.value))).toBe(true);
    expect(toasts(api)).toEqual([]);
  });

  it('sends a message that carries someone else\'s encrypted text as it is', async () => {
    // A colleague's draft, encrypted to them, pasted into a message: this key opens nothing of it.
    const { hooks } = plugin();
    const cms = await smimeEncrypt(new TextEncoder().encode('x'), [], pemToDer(fixture('ec-p256-cert.pem').toString()), false);
    const theirs = armoredCms(new TextDecoder().decode(await blobBytes(cms)));
    expect(await hooks.onBeforeEmailSend(outgoing(`Look:\n\n${theirs}`))).toBe(true);
  });
});
