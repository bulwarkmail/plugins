import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import * as kit from '../../test-utils/ui-kit.mjs';
import { fakeIndexedDB } from './helpers/fake-indexeddb.mjs';
import { fakeKeystore } from './helpers/fake-keystore.mjs';
import { smimeEncrypt } from '../src/smime-encrypt.js';
import { smimeSign, smimeSignDetached } from '../src/smime-sign.js';
import { parseMime } from '../src/mime-parse.js';
import { renderProtectedMime } from '../src/header-protection.js';
import { bannerRows } from '../src/ui.js';

const enc = (value) => new TextEncoder().encode(value);
const entity = (mode = 'cipher') => enc([
  'Subject: =?UTF-8?Q?Private_=3Cplan=3E?=',
  'From: =?UTF-8?B?QWxpY2U=?= <alice@example.org>',
  'To: Bob <bob@example.org>',
  'Cc: Carol <carol@example.org>',
  'Date: Mon, 30 Nov 2026 10:00:00 +0000',
  'Message-ID: <private@example.org>',
  'In-Reply-To: <previous@example.org>',
  'References: <first@example.org> <previous@example.org>',
  'Reply-To: replies@example.org',
  'Sender: sender@example.org',
  'Comments: Private comment',
  'Keywords: private, urgent',
  'HP-Outer: Subject: [...]',
  'HP-Outer: From: Alice <alice@example.org>',
  'HP-Outer: To: Bob <bob@example.org>',
  `Content-Type: multipart/mixed; boundary="hp"; hp="${mode}"`,
  '',
  '--hp',
  'Content-Type: text/plain; charset=utf-8; hp-legacy-display="1"',
  '',
  'Subject: Private <plan>',
  '',
  'Actual message body',
  '--hp--',
].join('\r\n'));

describe('RFC 9788 inner MIME', () => {
  it('decodes protected fields and repeated HP-Outer fields from decrypted Stalwart content', () => {
    const parsed = parseMime(entity(), { decrypted: true });
    expect(parsed.headerProtection).toEqual({
      mode: 'cipher',
      headers: {
        subject: 'Private <plan>', from: 'Alice <alice@example.org>',
        to: 'Bob <bob@example.org>', cc: 'Carol <carol@example.org>',
        date: 'Mon, 30 Nov 2026 10:00:00 +0000', 'message-id': '<private@example.org>',
        'in-reply-to': '<previous@example.org>', references: '<first@example.org> <previous@example.org>',
        'reply-to': 'replies@example.org', sender: 'sender@example.org',
        comments: 'Private comment', keywords: 'private, urgent',
      },
      outerHeaders: { subject: '[...]', from: 'Alice <alice@example.org>', to: 'Bob <bob@example.org>' },
    });
  });

  it('drops the Legacy Display Element and keeps the body of its part', () => {
    expect(parseMime(entity(), { decrypted: true }).text).toBe('Actual message body');
  });

  it('drops the element from a single-part Baseline message, as Stalwart writes it', () => {
    const parsed = parseMime(enc('Subject: Private\r\nContent-Type: text/plain; hp="cipher"; hp-legacy-display=1\r\n\r\nSubject: Private\r\n\r\nBody'), { decrypted: true });
    expect([parsed.html, parsed.text, parsed.attachments]).toEqual(['', 'Body', []]);
  });

  it('drops the legacy display div from HTML', () => {
    const parsed = parseMime(enc('Subject: Private\r\nContent-Type: text/html; hp="cipher"; hp-legacy-display=1\r\n\r\n<div class="header-protection-legacy-display"><pre>Subject: Private</pre></div><p>Body</p>'), { decrypted: true });
    expect(parsed.html).toBe('<p>Body</p>');
  });

  it('keeps the element where the protected headers are not shown', () => {
    const parsed = parseMime(enc('Subject: Private\r\nContent-Type: text/plain; hp="cipher"; hp-legacy-display=1\r\n\r\nSubject: Private\r\n\r\nBody'));
    expect(parsed.text).toBe('Subject: Private\r\n\r\nBody');
  });

  it.each([
    ['cipher', {}, false],
    ['cipher', { verified: true }, false],
    ['cipher', { decrypted: true }, true],
    ['clear', {}, false],
    ['clear', { decrypted: true }, false],
    ['clear', { verified: true }, true],
    ['unknown', { decrypted: true, verified: true }, false],
  ])('trusts hp=%s only with the required cryptographic layer (%j)', (mode, layer, trusted) => {
    expect(!!parseMime(entity(mode), layer).headerProtection).toBe(trusted);
  });

  it('ignores hp on a descendant of the cryptographic payload', () => {
    const parsed = parseMime(enc('Content-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nSubject: Forged\r\nContent-Type: text/plain; hp=cipher\r\n\r\nBody\r\n--b--'), { decrypted: true });
    expect(parsed.headerProtection).toBeUndefined();
  });

  it('ignores ambiguous duplicate hp parameters', () => {
    const bytes = enc('Subject: Forged\r\nContent-Type: text/plain; hp=clear; hp=cipher\r\n\r\nBody');
    expect(parseMime(bytes, { decrypted: true, verified: true }).headerProtection).toBeUndefined();
  });

  it('decodes folded adjacent encoded words without inserting a space', () => {
    const bytes = enc('Subject: =?UTF-8?Q?Priv?=\r\n =?UTF-8?Q?ate?=\r\nContent-Type: text/plain; hp=cipher\r\n\r\nBody');
    expect(parseMime(bytes, { decrypted: true }).headerProtection.headers.subject).toBe('Private');
  });
});

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const manifest = JSON.parse(readFileSync(path.join(here, '../manifest.json'), 'utf8'));
const rsa = {
  certificate: readFileSync(path.join(here, 'fixtures/cert.pem'), 'utf8'),
  key: readFileSync(path.join(here, 'fixtures/key.pem'), 'utf8'),
};
const cert = new Uint8Array(new X509Certificate(rsa.certificate).raw);
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
let code;
let signingKey;
beforeAll(async () => {
  const built = await build({
    entryPoints: [path.join(here, '../src/index.js')],
    bundle: true, format: 'cjs', platform: 'browser', target: 'es2020', write: false, logLevel: 'silent',
    alias: { crypto: path.join(here, '../src/node-crypto-shim.js') },
    external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', '@plugin-host', '@plugin-host/ui'],
  });
  code = built.outputFiles[0].text;
  signingKey = await crypto.subtle.importKey('pkcs8',
    createPrivateKey(rsa.key).export({ format: 'der', type: 'pkcs8' }),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
});
beforeEach(() => { globalThis.indexedDB = fakeIndexedDB(); });

function plugin(raw) {
  const ks = fakeKeystore([rsa]);
  const api = fakeApi({
    id: 'smime', translations: manifest.locales, hostFeatures: { keystore: true, blockExternalContent: true },
    handlers: { ...ks.handlers, 'jmap.fetchBlob': async () => raw },
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, (name) => {
    if (name === '@plugin-host') return api;
    if (name === '@plugin-host/ui') return kit;
    return require(name);
  });
  return { api, ...mod.exports };
}

const cmsMessage = async (blob, type) => ({
  raw: enc(`Subject: [...]\r\nContent-Type: application/pkcs7-mime; smime-type=${type}\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(await blob.arrayBuffer())}`),
  context: { contentType: `application/pkcs7-mime; smime-type=${type}` },
});

async function open({ raw, context }) {
  const { api, hooks } = plugin(raw);
  const result = await hooks.onRenderEmailBody({ html: '', text: '' }, {
    id: 'hp-mail', blobId: 'raw', from: [{ name: 'Alice', email: 'alice@example.org' }],
    subject: '[...]', ...context,
  });
  return { result, status: await api.storage.get('verify:hp-mail'), api };
}

describe('protected headers in render takeover', () => {
  it('renders decrypted headers escaped above the body and lists Baseline differences', async () => {
    const encrypted = await smimeEncrypt(entity(), [], cert, false);
    const { result, status, api } = await open(await cmsMessage(encrypted, 'enveloped-data'));
    expect(result.html).toContain('Subject:</strong> Private &lt;plan&gt;');
    expect(result.html.indexOf('Private &lt;plan&gt;')).toBeLessThan(result.html.indexOf('Actual message body'));
    expect(result.html).not.toContain('Subject: Private <plan>');
    expect(result.verification.headerProtection.differences).toContain('Subject');
    const rows = bannerRows(status, { t: (key, vars) => api.i18n.t(key, vars) });
    const headers = rows.find((row) => row.eyebrow === 'Protected headers');
    expect(headers).toMatchObject({ tone: 'warning', icon: 'alert-triangle' });
    expect(headers.text).toContain('Subject');
    expect(rows[0]).toMatchObject({ eyebrow: 'Encryption' });
    expect(JSON.stringify(status)).not.toContain('Private <plan>');
    expect(result.blockExternalContent).toBe(true);
  });

  it('displays a verified opaque signed payload with hp=clear', async () => {
    const signed = await smimeSign(entity('clear'), signingKey, cert);
    const { result } = await open(await cmsMessage(signed, 'signed-data'));
    expect(result.verification.cryptoValid).toBe(true);
    expect(result.html).toContain('Subject:</strong> Private &lt;plan&gt;');
  });

  it.each([false, true])('trusts detached hp=clear only when the signature matches (tampered=%s)', async (tampered) => {
    const bytes = entity('clear');
    const signature = await smimeSignDetached(bytes, signingKey, cert);
    const contentType = 'multipart/signed; protocol="application/pkcs7-signature"; boundary=signed';
    const payload = new TextDecoder().decode(bytes).replace('Actual message body', tampered ? 'Tampered message body' : 'Actual message body');
    const raw = enc(`Content-Type: ${contentType}\r\n\r\n--signed\r\n${payload}\r\n--signed\r\nContent-Type: application/pkcs7-signature\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(signature)}\r\n--signed--`);
    const { result } = await open({
      raw,
      context: {
        contentType,
        bodyStructure: {
          type: 'multipart/signed',
          subParts: [
            { type: 'multipart/mixed', subParts: [{ type: 'text/plain', partId: '1' }] },
            { type: 'application/pkcs7-signature', partId: '3' },
          ],
        },
        attachments: [],
      },
    });
    expect(result.verification.cryptoValid).toBe(!tampered);
    expect(result.html.includes('Protected headers')).toBe(!tampered);
    expect(!!result.verification.headerProtection).toBe(!tampered);
  });

  it('does not trust hp=cipher in signed content without decryption', async () => {
    const signed = await smimeSign(entity(), signingKey, cert);
    const { result } = await open(await cmsMessage(signed, 'signed-data'));
    expect(result.verification.cryptoValid).toBe(true);
    expect(result.verification.headerProtection).toBeUndefined();
    expect(result.html).not.toContain('Protected headers');
  });

  it('does not trust hp=clear in encrypted content without a verified signature', async () => {
    const encrypted = await smimeEncrypt(entity('clear'), [], cert, false);
    const { result } = await open(await cmsMessage(encrypted, 'enveloped-data'));
    expect(result.verification.decryptionSuccess).toBe(true);
    expect(result.verification.headerProtection).toBeUndefined();
    expect(result.html).not.toContain('Protected headers');
  });

  it('reports an outer From change even when HP-Outer agrees with the protected From', () => {
    const verification = { isEncrypted: true, decryptionSuccess: true };
    renderProtectedMime(entity(), {
      context: { from: [{ name: 'Mallory', email: 'mallory@example.org' }] },
      verification, t: (key) => manifest.locales.en[key],
    });
    expect(verification.headerProtection.differences).toContain('From');
  });

  it('shows an informational banner when signed protected and outer fields agree', () => {
    const verification = { cryptoValid: true };
    renderProtectedMime(enc('Subject: Same\r\nFrom: alice@example.org\r\nContent-Type: text/plain; hp=clear\r\n\r\nBody'), {
      context: { subject: 'Same', from: [{ email: 'alice@example.org' }] },
      verification, t: (key) => manifest.locales.en[key],
    });
    expect(verification.headerProtection.differences).toEqual([]);
    expect(bannerRows(verification, { t: (key) => manifest.locales.en[key] })).toEqual([
      expect.objectContaining({ tone: 'info', text: 'Protected headers' }),
    ]);
  });
});
