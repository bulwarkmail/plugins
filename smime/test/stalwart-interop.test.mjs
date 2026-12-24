// The plugin against Stalwart itself: interop/stalwart drives Stalwart's own crypto
// crate (the code the server runs), so these tests check what the server really
// writes and reads rather than a reimplementation of it.
//
// - Stalwart encrypts to every key type it supports, in every profile, header
//   protection mode and ECDH wrap-parameter form, and the plugin opens the result
//   through its render hook, as a mailbox would.
// - The plugin signs through its send hook with every key type it signs with, and
//   Stalwart's harvest, which verifies the signature before it takes a key from
//   it, has to accept the signature, the certificate, the SMIMECapabilities and
//   the encryption key preference.
//
// The harness is built by interop/stalwart/build.sh (npm run test:stalwart). When it
// hasn't been built these tests are skipped, unless STALWART_INTEROP=required.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { X509Certificate, createHash, verify as nodeVerify } from 'node:crypto';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import * as kit from '../../test-utils/ui-kit.mjs';
import { fakeIndexedDB } from './helpers/fake-indexeddb.mjs';
import { importPkcs12, unlockPrivateKey } from '../src/pkcs12.js';
import { saveKeyRecord, saveSessionKeys } from '../src/key-storage.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const manifest = JSON.parse(readFileSync(path.join(here, '../manifest.json'), 'utf8'));
const fixturePath = (name) => path.join(here, 'fixtures', name);
const fixture = (name) => {
  const buf = readFileSync(fixturePath(name));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
};
const HARNESS = process.env.STALWART_HARNESS
  ?? path.join(here, '../../interop/stalwart/target/release/stalwart-smime-harness');
const available = existsSync(HARNESS);
if (!available && process.env.STALWART_INTEROP === 'required') {
  throw new Error(`Stalwart harness not built at ${HARNESS}: run interop/stalwart/build.sh`);
}
const STORAGE_PASS = 'storage passphrase';
const BODY = 'Stalwart interop body';

function stalwart(args, input) {
  return execFileSync(HARNESS, args, { input, maxBuffer: 1 << 24, stdio: ['pipe', 'pipe', 'pipe'] });
}

// Imported once: PBKDF2 makes each import slow. Every test gets a fresh store.
const identities = {};
async function identity(p12) {
  if (!identities[p12]) {
    const { keyRecord } = await importPkcs12(fixture(p12), 'fixture', STORAGE_PASS);
    identities[p12] = { keyRecord, session: await unlockPrivateKey(keyRecord, STORAGE_PASS) };
  }
  return identities[p12];
}
async function unlocked(p12) {
  const { keyRecord, session } = await identity(p12);
  await saveKeyRecord(keyRecord);
  await saveSessionKeys({ id: keyRecord.id, ...session });
  return keyRecord;
}

let code;
beforeAll(async () => {
  const built = await build({
    entryPoints: [path.join(here, '../src/index.js')],
    bundle: true, format: 'cjs', platform: 'browser', target: 'es2020', write: false, logLevel: 'silent',
    alias: { crypto: path.join(here, '../src/node-crypto-shim.js') },
    external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', '@plugin-host', '@plugin-host/ui'],
  });
  code = built.outputFiles[0].text;
}, 120_000);
beforeEach(() => { globalThis.indexedDB = fakeIndexedDB(); });

function plugin(handlers = {}) {
  const sent = [];
  const api = fakeApi({
    id: 'smime', translations: manifest.locales, hostFeatures: { blockExternalContent: true },
    handlers: {
      'jmap.sendRaw': async (bytes) => { sent.push(new Uint8Array(bytes)); },
      'ui.rerenderEmail': async () => {},
      'ui.setActions': async () => {},
      ...handlers,
    },
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, (name) => {
    if (name === '@plugin-host') return api;
    if (name === '@plugin-host/ui') return kit;
    return require(name);
  });
  return { api, sent, ...mod.exports };
}

function header(raw, name) {
  const head = raw.toString('latin1').split('\r\n\r\n')[0].replace(/\r\n[ \t]+/g, ' ');
  const line = head.split('\r\n').find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`));
  return line?.slice(name.length + 1).trim();
}

// ── Stalwart encrypts, the plugin decrypts ──────────────────────────────

const message = (to) => Buffer.from([
  'From: Alice <alice@example.org>', `To: ${to}`, 'Subject: Stalwart interop',
  'Date: Mon, 30 Nov 2026 10:00:00 +0000', 'Message-ID: <interop@example.org>', 'MIME-Version: 1.0',
  'Content-Type: text/plain; charset=utf-8', '', BODY, '',
].join('\r\n'));

const RECIPIENTS = [
  { name: 'RSA', cert: 'cert.pem', p12: 'test.p12', to: 'smime-test@example.com' },
  { name: 'P-256', cert: 'ec-p256-cert.pem', p12: 'ec-p256.p12', to: 'smime-ec@example.com', ecdh: true },
  { name: 'X25519', cert: 'x25519-cert.pem', p12: 'x25519.p12', to: 'smime-x25519@example.com', ecdh: true },
  { name: 'X448', cert: 'x448-cert.pem', p12: 'x448.p12', to: 'smime-x448@example.com', ecdh: true },
  ...['512', '768', '1024'].map((n) => ({
    name: `ML-KEM-${n}`, cert: `mlkem${n}-cert.pem`, p12: `mlkem${n}.p12`, to: `smime-mlkem${n}@example.com`, pq: true,
  })),
];

const cases = RECIPIENTS.flatMap((r) => [
  ...['compatible', 'modern', ...(r.pq ? ['post-quantum'] : [])].flatMap((profile) => (r.ecdh ? ['absent', 'null'] : ['absent'])
    .map((wrap) => ({ ...r, profile, hp: 'none', wrap }))),
  ...['full', 'baseline'].map((hp) => ({ ...r, profile: 'modern', hp, wrap: 'absent' })),
]);

async function openEncrypted(raw) {
  const { hooks } = plugin({ 'jmap.fetchBlob': async () => raw });
  return hooks.onRenderEmailBody({ html: '', text: '' }, {
    id: 'interop-mail', blobId: 'raw', from: [{ name: 'Alice', email: 'alice@example.org' }],
    subject: header(raw, 'Subject'), contentType: header(raw, 'Content-Type'),
  });
}

describe.skipIf(!available)('mail Stalwart encrypts', () => {
  it.each(cases)('opens $name, $profile profile, header protection $hp, wrap parameters $wrap', async (c) => {
    await unlocked(c.p12);
    const raw = stalwart(['encrypt', fixturePath(c.cert), c.profile, c.hp, c.wrap], message(c.to));
    const result = await openEncrypted(raw);
    expect(result.handledBy).toBe('smime');
    expect(result.verification).toMatchObject({ isEncrypted: true, decryptionSuccess: true });
    expect(result.html + result.text).toContain(BODY);
    // Compatible is AES-CBC, which has no integrity of its own; the others are AEAD.
    expect(!!result.blockExternalContent).toBe(c.profile === 'compatible');
    if (c.hp === 'none') {
      expect(result.verification.headerProtection).toBeUndefined();
    } else {
      expect(result.verification.headerProtection).toBeDefined();
      expect(result.html).toContain('Stalwart interop');
    }
  }, 30_000);

  it('refuses the post-quantum profile for a key that has no ML-KEM, as the plugin would', () => {
    expect(() => stalwart(['encrypt', fixturePath('cert.pem'), 'post-quantum', 'none', 'absent'], message('x@example.com')))
      .toThrow();
  });

  it('does not open mail for a key that is not imported', async () => {
    await unlocked('x25519.p12');
    const raw = stalwart(['encrypt', fixturePath('x448-cert.pem'), 'modern', 'none', 'absent'], message('x@example.com'));
    const result = await openEncrypted(raw);
    expect(result.html + result.text).not.toContain(BODY);
  }, 30_000);
});

// ── The plugin signs, Stalwart verifies ─────────────────────────────────

const SIGNERS = [
  { name: 'RSA', p12: 'test.p12', cert: 'cert.pem', from: 'smime-test@example.com' },
  { name: 'P-256 ECDSA', p12: 'ec-p256.p12', cert: 'ec-p256-cert.pem', from: 'smime-ec@example.com' },
  { name: 'Ed25519', p12: 'ed25519-sign.p12', cert: 'ed25519-sign-cert.pem', from: 'smime-ed25519@example.com', pure: 'sha512' },
  // RFC 8419 s3.1 makes the Ed448 digest SHAKE256 with 512-bit output. Stalwart's signer
  // parsing (cms/signed.rs, parse_signer_info) only takes SHA-256/384/512 and so refuses
  // every RFC 8419 Ed448 signature; Node checks this one instead.
  { name: 'Ed448', p12: 'ed448-sign.p12', cert: 'ed448-sign-cert.pem', from: 'smime-ed448@example.com', pure: 'shake256', stalwartRefuses: true },
  ...['44', '65', '87'].map((n) => ({
    name: `ML-DSA-${n}`, p12: `mldsa${n}-sign.p12`, cert: `mldsa${n}-sign-cert.pem`, from: `smime-mldsa${n}@example.com`, pure: 'sha512',
  })),
];

// multipart/signed, split apart: the signed bytes and the signature DER.
function detachedParts(raw) {
  const text = raw.toString('latin1');
  const boundary = /boundary="?([^";\r\n]+)"?/i.exec(header(raw, 'Content-Type'))[1];
  const parts = text.split(`--${boundary}`);
  const content = Buffer.from(parts[1].replace(/^\r\n/, '').replace(/\r\n$/, ''), 'latin1');
  const signature = Buffer.from(parts[2].split('\r\n\r\n').slice(1).join('').replace(/\s+/g, ''), 'base64');
  return { boundary, content, signature };
}

// An RFC 8419 / RFC 9882 signature checked with Node's own Ed25519, Ed448 and ML-DSA.
function verifiedByNode(raw, certPem, digest) {
  const { content, signature } = detachedParts(raw);
  const signed = new pkijs.SignedData({ schema: new pkijs.ContentInfo({ schema: asn1js.fromBER(signature).result }).content });
  const si = signed.signerInfos[0];
  const contentDigest = digest === 'shake256'
    ? createHash('shake256', { outputLength: 64 }).update(content).digest()
    : createHash('sha512').update(content).digest();
  const attr = si.signedAttrs.attributes.find((a) => a.type === '1.2.840.113549.1.9.4');
  if (!Buffer.from(attr.values[0].valueBlock.valueHexView).equals(contentDigest)) return false;
  const attrs = Buffer.from(si.signedAttrs.toSchema().toBER(false));
  attrs[0] = 0x31;
  return nodeVerify(null, attrs, new X509Certificate(certPem).publicKey, Buffer.from(si.signature.valueBlock.valueHexView));
}

function harvested(raw, from) {
  return Object.fromEntries(stalwart(['harvest', from], raw).toString().trim().split('\n')
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
}

describe.skipIf(!available)('mail the plugin signs', () => {
  it.each(SIGNERS)('passes Stalwart\'s signature check with $name', async (s) => {
    await unlocked(s.p12);
    const { hooks, sent } = plugin();
    const ok = await hooks.onComposeSend({
      identityId: 'identity', fromEmail: s.from, to: ['bob@example.org'], subject: 'Signed for Stalwart',
      textBody: BODY, sign: true, encrypt: false,
    });
    expect(ok).toBe(false); // sent here, so the host must not send it again
    expect(sent).toHaveLength(1);
    const raw = Buffer.from(sent[0]);
    expect(header(raw, 'Content-Type')).toContain(`micalg=${s.pure === 'shake256' ? 'shake256' : s.pure ? 'sha-512' : 'sha-256'};`);
    if (s.pure) expect(verifiedByNode(raw, readFileSync(fixturePath(s.cert)), s.pure)).toBe(true);
    if (s.stalwartRefuses) {
      expect(() => harvested(raw, s.from)).toThrow();
      return;
    }
    const got = harvested(raw, s.from);
    expect(got.verified).toBe('true');
    expect(got.key).toBe(Buffer.from(new X509Certificate(readFileSync(fixturePath(s.cert))).raw).toString('hex'));
    expect(got.addresses.split(',')).toContain(s.from);
    // Ed25519 and ML-DSA keys can't be encrypted to, so their mail names no certificate.
    expect(got['encryption-key-preference']).toBe(String(!s.pure));
    expect(got['signing-time']).toBe('true');
    expect(got.ciphers.split(',')).toEqual(expect.arrayContaining(['aes256-gcm', 'aes256-cbc']));
    expect(got['rsaes-oaep']).toBe('true');
  }, 60_000);

  it('is no longer verified by Stalwart once a byte of the signed text changes', async () => {
    const s = SIGNERS.find((x) => x.name === 'ML-DSA-65');
    await unlocked(s.p12);
    const { hooks, sent } = plugin();
    await hooks.onComposeSend({
      identityId: 'identity', fromEmail: s.from, to: ['bob@example.org'], subject: 'Signed for Stalwart',
      textBody: BODY, sign: true, encrypt: false,
    });
    const raw = Buffer.from(sent[0]);
    expect(() => harvested(raw, s.from)).not.toThrow();
    const { content } = detachedParts(raw);
    const at = raw.indexOf(content);
    const tampered = Buffer.from(raw);
    tampered[at + content.length - 1] ^= 0x01;
    // Stalwart still takes the certificate, marked as not verified.
    expect(harvested(tampered, s.from).verified).toBe('false');
  }, 60_000);

  it('produces mail Stalwart counts as encrypted when it also encrypts', async () => {
    await unlocked('test.p12');
    const { hooks, sent } = plugin();
    const ok = await hooks.onComposeSend({
      identityId: 'identity', fromEmail: 'smime-test@example.com', to: ['smime-test@example.com'],
      subject: 'Both', textBody: BODY, sign: true, encrypt: true,
    });
    expect(ok).toBe(false);
    expect(stalwart(['protection'], Buffer.from(sent[0])).toString().trim()).toBe('Encrypted');
  }, 60_000);
});
