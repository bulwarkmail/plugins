// An encrypted message with Bcc recipients goes out as separate copies: To and Cc share one,
// which is kept in Sent and lists the Bcc recipients there, and each Bcc recipient gets one
// encrypted to them and the sender only. Nobody gets the message twice.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pkijs from 'pkijs';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import * as kit from '../../test-utils/ui-kit.mjs';
import { fakeKeystore } from './helpers/fake-keystore.mjs';
import { sortedIndexedDB } from './helpers/sorted-indexeddb.mjs';
import { makeLeaf } from './helpers/test-certificates.mjs';
import { computeFingerprint } from '../src/certificate-utils.js';
import { planCopies } from '../src/bcc-copies.js';
import { savePublicCert } from '../src/key-storage.js';
import { toHex } from '../src/util.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const manifest = JSON.parse(readFileSync(path.join(here, '../manifest.json'), 'utf8'));
const en = manifest.locales.en;
const pem = (name) => readFileSync(path.join(here, 'fixtures', name), 'utf8');

const FROM = 'smime-test@example.com';
const [TO, CC, DAVE, ERIN, FRED] = ['bob', 'carol', 'dave', 'erin', 'fred'].map((n) => `${n}@example.org`);
const ABORT = { abort: true };
const lostAnswer = () => Object.assign(new Error('timed out'), { name: 'SendUnconfirmedError' });

let code;
const leaves = new Map();
beforeAll(async () => {
  const out = await build({
    entryPoints: [path.join(here, '../src/index.js')],
    bundle: true, format: 'cjs', platform: 'browser', target: 'es2020', write: false, logLevel: 'silent',
    alias: { crypto: path.join(here, '../src/node-crypto-shim.js') },
    external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', '@plugin-host', '@plugin-host/ui'],
  });
  code = out.outputFiles[0].text;
  for (const email of [TO, CC, DAVE, ERIN, FRED]) leaves.set(email, await makeLeaf(null, { cn: email, emails: [email] }));
}, 120_000);

beforeEach(async () => {
  globalThis.indexedDB = sortedIndexedDB();
  for (const [email, leaf] of leaves) {
    await savePublicCert({
      id: email, email, certificate: leaf.der, source: 'manual', fingerprint: await computeFingerprint(leaf.der), notAfter: leaf.cert.notAfter.value.toISOString(),
    });
  }
});

/** Whose certificates a sent message is encrypted to, the sender's own left out. */
function encryptedFor(text) {
  const body = text.slice(text.indexOf('\r\n\r\n') + 4).replace(/\s/g, '');
  const envelope = new pkijs.EnvelopedData({ schema: pkijs.ContentInfo.fromBER(Buffer.from(body, 'base64')).content });
  const serials = envelope.recipientInfos.flatMap(({ value }) => (value.rid
    ? [value.rid.serialNumber] : value.recipientEncryptedKeys.encryptedKeys.map((k) => k.rid.value.serialNumber)))
    .map((n) => toHex(n.valueBlock.valueHexView));
  return [...leaves].filter(([, leaf]) => serials.includes(toHex(leaf.cert.serialNumber.valueBlock.valueHexView))).map(([email]) => email);
}

const field = (text, name) => new RegExp(`^${name}: (.*(?:\\r\\n[ \\t].*)*)`, 'm').exec(text.slice(0, text.indexOf('\r\n\r\n')))?.[1];

/** The plugin and a server: `answers` maps a recipient to what a submission to them throws, once each. */
function plugin({ answers = {}, confirms = [] } = {}) {
  const sent = [];
  const deliver = (method) => async (bytes, _identity, options) => {
    const text = new TextDecoder().decode(bytes);
    const err = answers[options.envelopeRecipients[0]]?.shift();
    if (err) throw err;
    sent.push({ method, options, to: options.envelopeRecipients, certs: text.includes('enveloped-data') ? encryptedFor(text) : [], bcc: field(text, 'Bcc'), id: field(text, 'Message-ID'), references: field(text, 'References') });
  };
  const ks = fakeKeystore([{ certificate: pem('cert.pem'), key: pem('key.pem') }]);
  const api = fakeApi({
    id: 'smime',
    translations: manifest.locales,
    hostFeatures: { keystore: true },
    handlers: {
      ...ks.handlers,
      'jmap.sendRaw': deliver('sendRaw'),
      'jmap.submitRaw': deliver('submitRaw'),
      'ui.confirm': async () => confirms.shift() ?? false,
      'ui.setActions': async () => {},
    },
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, (id) => {
    if (id === '@plugin-host') return api;
    if (id === '@plugin-host/ui') return kit;
    return require(id);
  });
  const send = (over = {}) => mod.exports.hooks.onComposeSend({
    composerId: 'c1', identityId: 'identity', fromEmail: FROM, to: [TO], cc: [CC], bcc: [DAVE, ERIN], subject: 'Figures', textBody: 'The figures.', sign: false, encrypt: true, ...over,
  });
  return { api, ks, sent, send, toasts: (kind) => api.calls(`toast.${kind}`).map((c) => c.args[0]) };
}

const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (_, name) => vars[name]);

describe('who shares a copy', () => {
  it('takes everybody once, To and Cc before Bcc, and the sender\'s own address with the first copy', () => {
    expect(planCopies({ to: [TO], cc: [TO, CC], bcc: [CC, DAVE, FROM, DAVE] }, new Set([FROM]))).toEqual({ main: [TO, CC, FROM], separate: [DAVE] });
  });

  it('keeps the copy of the first Bcc recipient when there is nobody else', () => {
    expect(planCopies({ to: [], cc: [], bcc: [DAVE, ERIN] }, new Set())).toEqual({ main: [DAVE], separate: [ERIN] });
  });
});

describe('an encrypted message with Bcc recipients', () => {
  it('goes out in copies that name no other Bcc recipient\'s certificate, one of them kept with the Bcc list', async () => {
    const { ks, sent, send, toasts } = plugin();
    expect(await send({ sign: true, labelToken: 'label' })).toBe(false);
    expect(sent.map(({ method, to, certs, bcc }) => ({ method, to, certs, bcc }))).toEqual([
      { method: 'sendRaw', to: [TO, CC], certs: [TO, CC], bcc: `${DAVE}, ${ERIN}` },
      { method: 'submitRaw', to: [DAVE], certs: [DAVE], bcc: undefined },
      { method: 'submitRaw', to: [ERIN], certs: [ERIN], bcc: undefined },
    ]);
    // The host tells the copies apart by their ids; answers to them stay in the conversation.
    expect(new Set(sent.map((m) => m.id)).size).toBe(3);
    expect(sent.slice(1).map((m) => m.references)).toEqual([sent[0].id, sent[0].id]);
    expect(sent.map((m) => m.options.labelToken)).toEqual(['label', 'label', 'label']);
    expect(ks.calls.sign).toHaveLength(1);
    expect(toasts('success')).toEqual([en['sent.signedEncrypted']]);
  });

  it('stays one message without Bcc recipients of its own, also a scheduled one', async () => {
    const { sent, send } = plugin();
    const delayedUntil = new Date(Date.now() + 3_600_000).toISOString();
    await send({ bcc: [FROM], delayedUntil });
    expect(sent.map((m) => [m.method, m.options])).toEqual([['sendRaw', { envelopeRecipients: [TO, CC, FROM], delayedUntil }]]);
  });

  it('is not scheduled, and asks before it goes out without Undo', async () => {
    const { api, sent, send, toasts } = plugin({ confirms: [false, true] });
    expect(await send({ delayedUntil: new Date(Date.now() + 3_600_000).toISOString() })).toEqual(ABORT);
    expect(toasts('error')).toEqual([en['bcc.schedule']]);
    const undo = () => ({ delayedUntil: new Date(Date.now() + 10_000).toISOString() });
    expect(await send(undo())).toEqual(ABORT);
    expect(sent).toEqual([]);
    expect(api.calls('ui.confirm')[0].args[0]).toMatchObject({ message: en['bcc.now'], confirmLabel: en['bcc.sendNow'] });
    expect(await send(undo())).toBe(false);
    expect(sent.map((m) => m.options.delayedUntil)).toEqual([undefined, undefined, undefined]);
  });

  it('is sent to nobody when the first copy is refused', async () => {
    const { sent, send } = plugin({ answers: { [TO]: [new Error('over quota')] } });
    expect(await send()).toEqual(ABORT);
    expect(sent).toEqual([]);
    expect(await send()).toBe(false);
    expect(sent.map((m) => m.to[0])).toEqual([TO, DAVE, ERIN]);
  });

  it('names a copy the server refused, and tries only that one again', async () => {
    const refusal = new Error('mailbox unknown');
    const { api, sent, send, toasts } = plugin({ answers: { [DAVE]: [refusal, refusal] }, confirms: [true, false] });
    expect(await send()).toBe(false);
    expect(sent.map((m) => m.to[0])).toEqual([TO, ERIN]);
    const text = fill(en['bcc.failed'], { emails: DAVE, error: 'mailbox unknown' });
    expect(api.calls('ui.confirm').map((c) => c.args[0].message)).toEqual([text, text]);
    expect(toasts('error')).toEqual([text]);
    expect(toasts('success')).toEqual([]);
  });

  it('sends again only to those who certainly have nothing after an answer was lost, also from another composer', async () => {
    const { sent, send, toasts } = plugin({ answers: { [DAVE]: [lostAnswer()] } });
    const bcc = [DAVE, ERIN, FRED];
    expect(await send({ bcc })).toEqual(ABORT);
    expect(sent.map((m) => m.to[0])).toEqual([TO]);
    expect(toasts('warning')).toEqual([fill(en['bcc.unknown'], { emails: DAVE })]);
    expect(toasts('error')).toEqual([fill(en['bcc.open'], { emails: `${ERIN}, ${FRED}` })]);
    expect(await send({ bcc, composerId: 'c2' })).toBe(false);
    expect(sent.map((m) => m.to[0])).toEqual([TO, ERIN, FRED]);
    // Done: the same message written once more is a new one.
    expect(await send({ bcc })).toBe(false);
    expect(sent).toHaveLength(7);
  });

  it('repeats the first copy under its Message-ID when that answer was lost, after the Bcc copies', async () => {
    const ids = [];
    const { api, sent, send } = plugin({ answers: { [TO]: [lostAnswer(), lostAnswer()] } });
    const id = () => field(new TextDecoder().decode(api.calls('jmap.sendRaw').at(-1).args[0]), 'Message-ID');
    expect(await send()).toEqual(ABORT);
    ids.push(id());
    expect(sent).toEqual([]);
    // The webmail finds the first copy in Sent and refuses it again: the others are out by then.
    expect(await send()).toEqual(ABORT);
    ids.push(id());
    expect(sent.map((m) => m.to[0])).toEqual([DAVE, ERIN]);
    expect(ids[1]).toBe(ids[0]);
  });
});

describe('a message that is only signed', () => {
  it('goes out in one piece, to everybody', async () => {
    const calls = [];
    const { api, send } = plugin();
    const delayedUntil = new Date(Date.now() + 3_600_000).toISOString();
    await send({ sign: true, encrypt: false, delayedUntil });
    for (const c of api.calls('jmap.sendRaw')) calls.push([c.args[2], field(new TextDecoder().decode(c.args[0]), 'Bcc')]);
    expect(calls).toEqual([[{ envelopeRecipients: [TO, CC, DAVE, ERIN], delayedUntil }, undefined]]);
    expect(api.calls('jmap.submitRaw')).toEqual([]);
  });
});
