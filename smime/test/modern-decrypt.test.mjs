// Decrypting what Stalwart encrypts to newer keys: X25519 and X448 key agreement
// (RFC 8418, with HKDF as Stalwart writes it or the X9.63 KDF), ML-KEM (RFC 9629,
// RFC 9936) and AES-192-GCM, with keys imported from PKCS#12 and kept in the session
// store. The ML-KEM and AES-192-GCM fixtures come from OpenSSL (fixtures/README.md).
// OpenSSL can't write X25519 or X448 CMS, so those messages come from Stalwart, or are
// built here with node:crypto, apart from the plugin's code.
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync,
  hkdfSync, randomBytes,
} from 'node:crypto';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { fakeIndexedDB } from './helpers/fake-indexeddb.mjs';
import { importPkcs12, unlockPrivateKey } from '../src/pkcs12.js';
import { saveKeyRecord, saveSessionKeys } from '../src/key-storage.js';
import { unlockedDecryptMaps } from '../src/session-keys.js';
import { smimeDecrypt, normalizeCmsBytes, SmimeKeyLockedError } from '../src/smime-decrypt.js';
import { smimeEncrypt } from '../src/smime-encrypt.js';
import { parseCertificateDer, pemToDer } from '../src/certificate-utils.js';
import { rawPrivateKey } from '../src/raw-keys.js';

const path = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const fixture = (name) => {
  const buf = readFileSync(path(name));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
};
const MESSAGE = 'Content-Type: text/plain; charset=utf-8\r\n\r\nHello from the S/MIME test fixture.\r\n';
const STORAGE_PASS = 'storage passphrase';

beforeEach(() => {
  globalThis.indexedDB = fakeIndexedDB();
});

async function unlocked(p12) {
  const { keyRecord } = await importPkcs12(fixture(p12), 'fixture', STORAGE_PASS);
  await saveKeyRecord(keyRecord);
  await saveSessionKeys({ id: keyRecord.id, ...(await unlockPrivateKey(keyRecord, STORAGE_PASS)) });
  return keyRecord;
}

async function decrypt(cms) {
  const result = await smimeDecrypt({ cmsBytes: normalizeCmsBytes(cms), ...(await unlockedDecryptMaps()) });
  return { ...result, text: new TextDecoder().decode(result.mimeBytes) };
}

// Written by Stalwart's crypto crate (fixtures/README.md), so CI checks the HKDF key
// agreement against another implementation without building the harness.
describe('X25519 and X448 key agreement with HKDF from Stalwart', () => {
  it.each(['x25519', 'x448'])('opens %s', async (curve) => {
    await unlocked(`${curve}.p12`);
    const bytes = fixture(`${curve}-stalwart.p7m`);
    // dhSinglePass-stdDH-hkdf-sha256-scheme
    expect(Buffer.from(bytes).includes(Buffer.from('060b2a864886f70d0109100313', 'hex'))).toBe(true);
    const opened = await decrypt(bytes);
    expect(opened.text).toContain('Encrypted by Stalwart.');
    expect(opened.integrity).toBe(true);
  }, 30_000);
});

describe('ML-KEM (KEMRecipientInfo) from OpenSSL', () => {
  for (const kem of ['mlkem512', 'mlkem768', 'mlkem1024']) {
    it(`opens ${kem} in EnvelopedData and AuthEnvelopedData`, async () => {
      const record = await unlocked(`${kem}.p12`);
      expect(record.algorithm).toBe(`ML-KEM-${kem.slice(5)}`);
      const cbc = await decrypt(fixture(`${kem}.p7m`));
      expect(cbc.text).toBe(MESSAGE);
      expect(cbc.integrity).toBe(false);
      const gcm = await decrypt(fixture(`${kem}-gcm.p7m`));
      expect(gcm.text).toBe(MESSAGE);
      expect(gcm.integrity).toBe(true);
    }, 30_000);
  }

  it('asks for the key to be unlocked when it is locked', async () => {
    const { keyRecord } = await importPkcs12(fixture('mlkem768.p12'), 'fixture', STORAGE_PASS);
    await saveKeyRecord(keyRecord);
    await expect(decrypt(fixture('mlkem768.p7m'))).rejects.toBeInstanceOf(SmimeKeyLockedError);
  }, 30_000);

  it('fails on a changed KEM ciphertext, as the key wrap check catches it', async () => {
    await unlocked('mlkem768.p12');
    const bytes = new Uint8Array(fixture('mlkem768.p7m'));
    // The kemct starts after the ML-KEM-768 OID; flip a byte well inside it.
    const oid = Buffer.from('0609608648016503040402', 'hex');
    const at = Buffer.from(bytes).indexOf(oid);
    expect(at).toBeGreaterThan(0);
    bytes[at + oid.length + 100] ^= 0x01;
    await expect(decrypt(bytes.buffer)).rejects.toThrow('Failed to decrypt message with any available key');
  }, 30_000);
});

describe('ML-KEM private keys (RFC 9935)', () => {
  const pkcs8 = (name) => pemToDer(readFileSync(path(`${name}-key.pem`), 'utf8'));
  const OID = '2.16.840.1.101.3.4.4.2';

  function rewrap(inner) {
    return new asn1js.Sequence({
      value: [
        new asn1js.Integer({ value: 0 }),
        new asn1js.Sequence({ value: [new asn1js.ObjectIdentifier({ value: OID })] }),
        new asn1js.OctetString({ valueHex: inner.toBER(false) }),
      ],
    }).toBER(false);
  }

  it('reads the seed, the expanded key and both, to the same key', () => {
    const both = rawPrivateKey(pkcs8('mlkem768'));
    const parsed = asn1js.fromBER(asn1js.fromBER(pkcs8('mlkem768')).result.valueBlock.value[2].valueBlock.valueHexView).result;
    const [seed, expanded] = parsed.valueBlock.value;
    const seedOnly = new asn1js.Primitive({ idBlock: { tagClass: 3, tagNumber: 0 }, valueHex: seed.valueBlock.valueHexView });
    expect(rawPrivateKey(rewrap(seedOnly)).key).toEqual(both.key);
    expect(rawPrivateKey(rewrap(new asn1js.OctetString({ valueHex: expanded.valueBlock.valueHexView }))).key).toEqual(both.key);
  });

  it('refuses a key whose seed and expanded form disagree', () => {
    const parsed = asn1js.fromBER(asn1js.fromBER(pkcs8('mlkem768')).result.valueBlock.value[2].valueBlock.valueHexView).result;
    const [seed, expanded] = parsed.valueBlock.value;
    const bad = new Uint8Array(expanded.valueBlock.valueHexView);
    bad[10] ^= 0x01;
    const inner = new asn1js.Sequence({ value: [seed, new asn1js.OctetString({ valueHex: bad })] });
    expect(() => rawPrivateKey(rewrap(inner))).toThrow('seed and expanded key disagree');
  });
});

describe('AES-192-GCM AuthEnvelopedData from OpenSSL', () => {
  it('opens, although WebCrypto in Chrome has no AES-192', async () => {
    await unlocked('test.p12');
    const result = await decrypt(fixture('gcm192.p7m'));
    expect(result.text).toBe(MESSAGE);
    expect(result.integrity).toBe(true);
  }, 30_000);
});

// ── X25519 / X448, built apart from the plugin ───────────────────────

const OID_HKDF_SHA256_SCHEME = '1.2.840.113549.1.9.16.3.19';
const OID_X963_SHA256_SCHEME = '1.3.132.1.11.1';
const OID_AES256_WRAP = '2.16.840.1.101.3.4.1.45';
const OID_AES256_CBC = '2.16.840.1.101.3.4.1.42';
const explicit = (n, value) => new asn1js.Constructed({ idBlock: { tagClass: 3, tagNumber: n }, value: [value] });
const algorithm = (oid, params) => new asn1js.Sequence({
  value: [new asn1js.ObjectIdentifier({ value: oid }), ...(params ? [params] : [])],
});

// ECC-CMS-SharedInfo (RFC 5753 s7.2), by hand.
function sharedInfo(ukm, wrapParams) {
  const bits = Buffer.alloc(4);
  bits.writeUInt32BE(256);
  return Buffer.from(new asn1js.Sequence({
    value: [
      algorithm(OID_AES256_WRAP, wrapParams ? new asn1js.Null() : undefined),
      ...(ukm ? [explicit(0, new asn1js.OctetString({ valueHex: ukm }))] : []),
      explicit(2, new asn1js.OctetString({ valueHex: bits })),
    ],
  }).toBER(false));
}

/**
 * EnvelopedData with AES-256-CBC to one X25519 or X448 certificate. `kdf` is 'hkdf'
 * (Stalwart: random UKM as the HKDF salt) or 'x963' (RFC 8418 with the X9.63 KDF).
 */
function montgomeryMessage(curve, certPem, { kdf, wrapParams = false } = {}) {
  const certDer = pemToDer(readFileSync(path(certPem), 'utf8'));
  const cert = parseCertificateDer(certDer);
  const recipientKey = createPublicKey({ key: Buffer.from(cert.subjectPublicKeyInfo.toSchema().toBER(false)), format: 'der', type: 'spki' });
  const ephemeral = generateKeyPairSync(curve);
  const shared = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipientKey });
  const ukm = kdf === 'hkdf' ? randomBytes(64) : undefined;
  const info = sharedInfo(ukm, wrapParams);
  const kek = kdf === 'hkdf'
    ? Buffer.from(hkdfSync('sha256', shared, ukm, info, 32))
    : createHash('sha256').update(shared).update(Buffer.from([0, 0, 0, 1])).update(info).digest();
  const cek = randomBytes(32);
  const wrap = createCipheriv('id-aes256-wrap', kek, Buffer.from('A6A6A6A6A6A6A6A6', 'hex'));
  const wrapped = Buffer.concat([wrap.update(cek), wrap.final()]);
  const iv = randomBytes(16);
  const content = createCipheriv('aes-256-cbc', cek, iv);
  const ciphertext = Buffer.concat([content.update(MESSAGE), content.final()]);

  const ephemeralSpki = asn1js.fromBER(ephemeral.publicKey.export({ format: 'der', type: 'spki' })).result;
  const kari = new asn1js.Constructed({
    idBlock: { tagClass: 3, tagNumber: 1 },
    value: [
      new asn1js.Integer({ value: 3 }),
      explicit(0, new asn1js.Constructed({ idBlock: { tagClass: 3, tagNumber: 1 }, value: ephemeralSpki.valueBlock.value })),
      ...(ukm ? [explicit(1, new asn1js.OctetString({ valueHex: ukm }))] : []),
      algorithm(kdf === 'hkdf' ? OID_HKDF_SHA256_SCHEME : OID_X963_SHA256_SCHEME, algorithm(OID_AES256_WRAP, wrapParams ? new asn1js.Null() : undefined)),
      new asn1js.Sequence({
        value: [new asn1js.Sequence({
          value: [
            new pkijs.IssuerAndSerialNumber({ issuer: cert.issuer, serialNumber: cert.serialNumber }).toSchema(),
            new asn1js.OctetString({ valueHex: wrapped }),
          ],
        })],
      }),
    ],
  });
  return new asn1js.Sequence({
    value: [
      new asn1js.ObjectIdentifier({ value: '1.2.840.113549.1.7.3' }),
      explicit(0, new asn1js.Sequence({
        value: [
          new asn1js.Integer({ value: 2 }),
          new asn1js.Set({ value: [kari] }),
          new asn1js.Sequence({
            value: [
              new asn1js.ObjectIdentifier({ value: '1.2.840.113549.1.7.1' }),
              algorithm(OID_AES256_CBC, new asn1js.OctetString({ valueHex: iv })),
              new asn1js.Primitive({ idBlock: { tagClass: 3, tagNumber: 0 }, valueHex: ciphertext }),
            ],
          }),
        ],
      })),
    ],
  }).toBER(false);
}

for (const curve of ['x25519', 'x448']) {
  describe(`${curve.toUpperCase()} key agreement`, () => {
    it('opens mail with HKDF and a UKM, as Stalwart writes it', async () => {
      await unlocked(`${curve}.p12`);
      expect((await decrypt(montgomeryMessage(curve, `${curve}-cert.pem`, { kdf: 'hkdf' }))).text).toBe(MESSAGE);
    }, 30_000);

    it('opens mail with HKDF and NULL key wrap parameters', async () => {
      await unlocked(`${curve}.p12`);
      expect((await decrypt(montgomeryMessage(curve, `${curve}-cert.pem`, { kdf: 'hkdf', wrapParams: true }))).text).toBe(MESSAGE);
    }, 30_000);

    it('opens mail with the X9.63 KDF', async () => {
      await unlocked(`${curve}.p12`);
      expect((await decrypt(montgomeryMessage(curve, `${curve}-cert.pem`, { kdf: 'x963' }))).text).toBe(MESSAGE);
    }, 30_000);

    it('opens what the plugin sends to the key, in both content modes', async () => {
      const record = await unlocked(`${curve}.p12`);
      const mime = new TextEncoder().encode(MESSAGE);
      const cbc = await smimeEncrypt(mime, [], record.certificate, false);
      expect(cbc.smimeType).toBe('enveloped-data');
      expect((await decrypt(await cbc.arrayBuffer())).text).toBe(MESSAGE);
      const gcm = await smimeEncrypt(mime, [{ certificate: record.certificate, smimeCapabilities: ['2.16.840.1.101.3.4.1.46'] }], record.certificate, false);
      expect((await decrypt(await gcm.arrayBuffer())).text).toBe(MESSAGE);
    }, 30_000);

    it("doesn't open mail for another key", async () => {
      await unlocked(`${curve}.p12`);
      const other = curve === 'x25519' ? 'x448' : 'x25519';
      const der = new Uint8Array(montgomeryMessage(other, `${other}-cert.pem`, { kdf: 'hkdf' }));
      await expect(decrypt(der.buffer)).rejects.toThrow('No imported S/MIME key');
    }, 30_000);
  });
}

// ── What the plugin sends to X25519 / X448, opened apart from the plugin ─────
// No OpenSSL release writes or reads X25519 / X448 CMS, and Stalwart never decrypts,
// so node:crypto opens it here: ECDH, HKDF or the X9.63 KDF, AES key unwrap, AES-CBC
// or AES-GCM, read from the message as a recipient would.

const tagged = (node, n) => node?.idBlock.tagClass === 3 && node.idBlock.tagNumber === n;
const bytesOf = (node) => (node.idBlock.isConstructed
  ? Buffer.concat(node.valueBlock.value.map((part) => Buffer.from(part.valueBlock.valueHexView)))
  : Buffer.from(node.valueBlock.valueHexView));

function openIndependently(der, keyPem) {
  const info = asn1js.fromBER(der).result;
  const items = info.valueBlock.value[1].valueBlock.value[0].valueBlock.value;
  let at = tagged(items[1], 0) ? 2 : 1; // originatorInfo
  const kari = items[at].valueBlock.value.find((ri) => tagged(ri, 1)).valueBlock.value;
  const content = items[++at];
  const mac = items.slice(at + 1).find((node) => node instanceof asn1js.OctetString);

  const originator = kari[1].valueBlock.value[0];
  const spki = new asn1js.Sequence({ value: originator.valueBlock.value }).toBER(false);
  let k = 2;
  const ukm = tagged(kari[k], 1) ? Buffer.from(kari[k++].valueBlock.value[0].valueBlock.valueHexView) : undefined;
  const [kdf, wrap] = kari[k].valueBlock.value;
  expect(wrap.valueBlock.value[0].valueBlock.toString()).toBe(OID_AES256_WRAP);
  const wrapped = kari[k + 1].valueBlock.value[0].valueBlock.value[1].valueBlock.valueHexView;

  const shared = diffieHellman({
    privateKey: createPrivateKey(readFileSync(path(keyPem))),
    publicKey: createPublicKey({ key: Buffer.from(spki), format: 'der', type: 'spki' }),
  });
  const sharedInfoDer = sharedInfo(ukm, wrap.valueBlock.value.length > 1);
  const kek = kdf.valueBlock.toString() === OID_HKDF_SHA256_SCHEME
    ? Buffer.from(hkdfSync('sha256', shared, ukm ?? Buffer.alloc(0), sharedInfoDer, 32))
    : createHash('sha256').update(shared).update(Buffer.from([0, 0, 0, 1])).update(sharedInfoDer).digest();
  const unwrap = createDecipheriv('id-aes256-wrap', kek, Buffer.from('A6A6A6A6A6A6A6A6', 'hex'));
  const cek = Buffer.concat([unwrap.update(Buffer.from(wrapped)), unwrap.final()]);

  const [, contentAlgorithm, encrypted] = content.valueBlock.value;
  const [cipherOid, params] = contentAlgorithm.valueBlock.value;
  if (cipherOid.valueBlock.toString() === '2.16.840.1.101.3.4.1.46') {
    const nonce = Buffer.from(params.valueBlock.value[0].valueBlock.valueHexView);
    const gcm = createDecipheriv('aes-256-gcm', cek, nonce);
    gcm.setAuthTag(Buffer.from(mac.valueBlock.valueHexView));
    return Buffer.concat([gcm.update(bytesOf(encrypted)), gcm.final()]).toString();
  }
  expect(cipherOid.valueBlock.toString()).toBe(OID_AES256_CBC);
  const cbc = createDecipheriv('aes-256-cbc', cek, Buffer.from(params.valueBlock.valueHexView));
  return Buffer.concat([cbc.update(bytesOf(encrypted)), cbc.final()]).toString();
}

describe('what the plugin encrypts to X25519 and X448', () => {
  for (const curve of ['x25519', 'x448']) {
    it(`opens with node:crypto for ${curve}, in AES-CBC and AES-GCM`, async () => {
      const cert = pemToDer(readFileSync(path(`${curve}-cert.pem`), 'utf8'));
      const mime = new TextEncoder().encode(MESSAGE);
      const cbc = await smimeEncrypt(mime, [], cert, false);
      expect(openIndependently(new Uint8Array(await cbc.arrayBuffer()), `${curve}-key.pem`)).toBe(MESSAGE);
      const gcm = await smimeEncrypt(mime, [{ certificate: cert, smimeCapabilities: ['2.16.840.1.101.3.4.1.46'] }],
        cert, false);
      expect(gcm.smimeType).toBe('authEnveloped-data');
      expect(openIndependently(new Uint8Array(await gcm.arrayBuffer()), `${curve}-key.pem`)).toBe(MESSAGE);
    }, 30_000);
  }
});
