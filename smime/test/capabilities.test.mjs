// What a key can do, read from its certificate's extensions. Certificates come from
// OpenSSL: fixtures/README.md.
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { classifyCapabilities, extractCertificateInfo, parseCertificatePemOrDer } from '../src/certificate-utils.js';
import { getKeyRecord, listKeyRecords, saveKeyRecord } from '../src/key-storage.js';
import { importPkcs12, unlockPrivateKey } from '../src/pkcs12.js';
import { fakeIndexedDB } from './helpers/fake-indexeddb.mjs';
import { makeCa, makeLeaf, pkcs12 } from './helpers/test-certificates.mjs';

const pem = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');
const parsed = (name) => parseCertificatePemOrDer(pem(name));
const der = (name) => parsed(name).toSchema(true).toBER(false);

describe('classifyCapabilities', () => {
  it('reads the key usage bits', () => {
    expect(classifyCapabilities(parsed('cert.pem'))).toEqual({ canSign: true, canEncrypt: true });
    expect(classifyCapabilities(parsed('ec-p256-cert.pem'))).toEqual({ canSign: true, canEncrypt: true });
  });

  it('tells signing from encryption', () => {
    expect(classifyCapabilities(parsed('sign-only-cert.pem'))).toEqual({ canSign: true, canEncrypt: false });
    expect(classifyCapabilities(parsed('encrypt-only-cert.pem'))).toEqual({ canSign: false, canEncrypt: true });
  });

  it('turns both off for a certificate not meant for mail, and leaves them on for any use', () => {
    expect(classifyCapabilities(parsed('server-auth-cert.pem'))).toEqual({ canSign: false, canEncrypt: false });
    expect(classifyCapabilities(parsed('any-eku-cert.pem'))).toEqual({ canSign: true, canEncrypt: true });
  });

  it('names the usages in the certificate info', async () => {
    const info = await extractCertificateInfo(parsed('cert.pem'), der('cert.pem'));
    expect(info.keyUsage).toEqual(['digitalSignature', 'keyEncipherment']);
  });
});

describe('importing a certificate file', () => {
  const PASS = 'storage';

  /** The addresses whose record holds the key of its certificate. */
  async function imported(certs, keys) {
    const { keyRecords } = await importPkcs12(await pkcs12(certs, keys, 'fixture'), 'fixture', PASS);
    const data = new TextEncoder().encode('data');
    const alg = { name: 'ECDSA', hash: 'SHA-256' };
    const out = [];
    for (const record of keyRecords) {
      const { signingKey } = await unlockPrivateKey(record, PASS);
      const publicKey = await parseCertificatePemOrDer(record.certificate).getPublicKey({ algorithm: { algorithm: { name: 'ECDSA', namedCurve: 'P-256' }, usages: ['verify'] } });
      if (await crypto.subtle.verify(alg, publicKey, await crypto.subtle.sign(alg, signingKey, data), data)) out.push(record.email);
    }
    return out;
  }

  it('takes the certificate of the key, wherever it stands, and every pair in the file', async () => {
    const ca = await makeCa('Example Corp Mail CA');
    const anna = await makeLeaf(ca, { emails: ['anna@example.org'] });
    const bob = await makeLeaf(ca, { emails: ['bob@example.org'] });
    expect(await imported([ca, anna], [anna])).toEqual(['anna@example.org']);
    expect(await imported([anna, bob], [bob, anna])).toEqual(['bob@example.org', 'anna@example.org']);
  }, 60_000);

  it.each([
    ['password-pbes2.p12', 'пароль€'],
    ['password-3des.p12', 'пароль€'],
    ['password-latin1.p12', 'schlüssel'],
  ])('takes a password with letters outside ASCII: %s', async (name, password) => {
    const file = Uint8Array.from(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));
    const { keyRecord } = await importPkcs12(file.buffer, password, PASS);
    expect(keyRecord.email).toBe('smime-test@example.com');
  }, 60_000);

  it('refuses a file whose key belongs to none of its certificates', async () => {
    const ca = await makeCa('Example Corp Mail CA');
    const file = await pkcs12([ca, await makeLeaf(ca)], [await makeLeaf(ca)], 'fixture');
    await expect(importPkcs12(file, 'fixture', PASS)).rejects.toThrow('No certificate fits the private key');
  }, 60_000);
});

describe('a stored key record', () => {
  beforeEach(() => { globalThis.indexedDB = fakeIndexedDB(); });

  const stored = (name) => ({ id: 'k', email: 'a@example.com', certificate: der(name), capabilities: { canSign: false, canEncrypt: false } });

  it('gets its capabilities from the certificate, not from what was saved', async () => {
    await saveKeyRecord(stored('cert.pem'));
    expect((await listKeyRecords())[0].capabilities).toEqual({ canSign: true, canEncrypt: true });
    expect((await getKeyRecord('k')).capabilities).toEqual({ canSign: true, canEncrypt: true });
  });

  it('keeps what was saved if the certificate cannot be read', async () => {
    await saveKeyRecord({ ...stored('cert.pem'), certificate: new Uint8Array([1, 2, 3]).buffer });
    expect((await listKeyRecords())[0].capabilities).toEqual({ canSign: false, canEncrypt: false });
  });
});
