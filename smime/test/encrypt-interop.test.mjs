// What smimeEncrypt puts on the wire has to be what a receiving client can
// open. RSAES-OAEP + AES-GCM inside EnvelopedData cannot be: RFC 5083/5084
// carry an AEAD cipher in AuthEnvelopedData, so a GCM parameter block in
// EnvelopedData's encryptedContentInfo stops the reader at the cipher, before
// any key is tried. OpenSSL calls that "cipher parameter initialisation
// error"; a .NET client reports it as a missing recipient. These tests pin the
// baseline of RFC 8551 s2.3 and s2.7 instead.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as asn1js from 'asn1js';
import { smimeEncrypt } from '../src/smime-encrypt.js';
import { getLinerCrypto } from '../src/crypto-engine.js';

const OID_ENVELOPED_DATA = '1.2.840.113549.1.7.3';
const OID_RSA_ENCRYPTION = '1.2.840.113549.1.1.1';
const OID_RSAES_OAEP = '1.2.840.113549.1.1.7';
const OID_AES_128_CBC = '2.16.840.1.101.3.4.1.2';
const OID_AES_256_CBC = '2.16.840.1.101.3.4.1.42';
const MESSAGE = 'Content-Type: text/plain; charset=utf-8\r\n\r\nInteroperability probe.\r\n';

let dir;
let recipientDer;
let ecRecipientDer;
let senderDer;

const der = (file) => execFileSync('openssl', ['x509', '-in', file, '-outform', 'DER'], { maxBuffer: 1 << 20 });

function makeKeypair(name, { ec = false } = {}) {
  const key = ec ? ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256'] : ['-newkey', 'rsa:2048'];
  execFileSync('openssl', ['req', '-x509', ...key,
    '-keyout', join(dir, `${name}.key`), '-out', join(dir, `${name}.cer`),
    '-days', '1', '-nodes', '-subj', `/CN=${name}/emailAddress=${name}@example.invalid`,
    '-addext', `keyUsage=digitalSignature,${ec ? 'keyAgreement' : 'keyEncipherment'}`], { stdio: 'ignore' });
  return new Uint8Array(der(join(dir, `${name}.cer`)));
}

/** Every OID in the DER, so the structure can be asserted without a CMS parser. */
function oids(bytes) {
  const found = [];
  const walk = (node) => {
    if (node instanceof asn1js.ObjectIdentifier) found.push(node.valueBlock.toString());
    for (const child of node.valueBlock?.value ?? []) walk(child);
  };
  walk(asn1js.fromBER(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)).result);
  return found;
}

async function encrypted({ aes128 = false, recipients = [recipientDer] } = {}) {
  const blob = await smimeEncrypt(new TextEncoder().encode(MESSAGE), recipients, senderDer, aes128);
  return new Uint8Array(await blob.arrayBuffer());
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'smime-interop-'));
  recipientDer = makeKeypair('recipient');
  ecRecipientDer = makeKeypair('ec-recipient', { ec: true });
  senderDer = makeKeypair('sender');
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('smimeEncrypt interoperability', () => {
  it('wraps the content key with RSAES-PKCS1-v1_5, not OAEP', async () => {
    const present = oids(await encrypted());
    expect(present).toContain(OID_RSA_ENCRYPTION);
    expect(present).not.toContain(OID_RSAES_OAEP);
  });

  it('encrypts the content with AES-CBC in EnvelopedData', async () => {
    const present = oids(await encrypted());
    expect(present[0]).toBe(OID_ENVELOPED_DATA);
    expect(present).toContain(OID_AES_256_CBC);
    expect(oids(await encrypted({ aes128: true }))).toContain(OID_AES_128_CBC);
  });

  // -binary and -out keep OpenSSL's text mode from touching the line ends,
  // which on Windows turns CRLF into CRCRLF.
  it('is decrypted by an independent implementation, for every recipient and the sender', async () => {
    const file = join(dir, 'message.der');
    const out = join(dir, 'message.eml');
    writeFileSync(file, await encrypted({ recipients: [recipientDer, ecRecipientDer] }));
    for (const who of ['recipient', 'ec-recipient', 'sender']) {
      rmSync(out, { force: true });
      execFileSync('openssl', ['cms', '-decrypt', '-binary', '-inform', 'DER', '-in', file, '-out', out,
        '-recip', join(dir, `${who}.cer`), '-inkey', join(dir, `${who}.key`)], { stdio: ['ignore', 'ignore', 'pipe'] });
      expect(readFileSync(out, 'utf8')).toBe(MESSAGE);
    }
  });
});

describe('a recipient whose key could not be wrapped', () => {
  it('stops the send instead of leaving that recipient without a key', async () => {
    const { subtle } = getLinerCrypto();
    const encrypt = subtle.encrypt.bind(subtle);
    const spy = vi.spyOn(subtle, 'encrypt').mockImplementation((algorithm, ...rest) => (
      algorithm?.name === 'RSAES-PKCS1-v1_5' ? Promise.reject(new Error('no RSA here')) : encrypt(algorithm, ...rest)));
    try {
      await expect(encrypted()).rejects.toThrow('no RSA here');
    } finally {
      spy.mockRestore();
    }
  });
});

const OID_AUTH_ENVELOPED_DATA = '1.2.840.113549.1.9.16.1.23';
const OID_AES_256_GCM = '2.16.840.1.101.3.4.1.46';
const OID_ORI_KEM = '1.2.840.113549.1.9.16.13.3';
const fixture = (name) => new URL(`./fixtures/${name}`, import.meta.url).pathname;
const fixtureDer = (name) => new Uint8Array(der(fixture(name)));

function opensslDecrypt(bytes, cert, key) {
  const file = join(dir, 'modern.der');
  const out = join(dir, 'modern.eml');
  writeFileSync(file, bytes);
  rmSync(out, { force: true });
  execFileSync('openssl', ['cms', '-decrypt', '-binary', '-inform', 'DER', '-in', file, '-out', out,
    '-recip', cert, '-inkey', key], { stdio: ['ignore', 'ignore', 'pipe'] });
  return readFileSync(out, 'utf8');
}

// What Stalwart writes to these keys, checked against OpenSSL 3.5+, which reads ML-KEM
// (RFC 9629, RFC 9936) and AuthEnvelopedData (RFC 5083).
// CI's OpenSSL 3.0 can't load an ML-KEM key; there the OpenSSL side of these is left out.
const readsMlKem = (() => {
  try {
    execFileSync('openssl', ['pkey', '-noout', '-in', fileURLToPath(new URL('./fixtures/mlkem768-key.pem', import.meta.url))], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('post-quantum and authenticated encryption', () => {
  it.skipIf(!readsMlKem)('wraps the content key for an ML-KEM certificate in a KEMRecipientInfo OpenSSL opens', async () => {
    for (const kem of ['mlkem512', 'mlkem768', 'mlkem1024']) {
      const bytes = await encrypted({ recipients: [fixtureDer(`${kem}-cert.pem`)] });
      const present = oids(bytes);
      expect(present[0]).toBe(OID_ENVELOPED_DATA);
      expect(present).toContain(OID_ORI_KEM);
      expect(opensslDecrypt(bytes, fixture(`${kem}-cert.pem`), fixture(`${kem}-key.pem`))).toBe(MESSAGE);
    }
  });

  it('uses AuthEnvelopedData with AES-GCM when every certificate advertises it', async () => {
    const gcm = [OID_AES_256_GCM, '2.16.840.1.101.3.4.1.42'];
    const blob = await smimeEncrypt(new TextEncoder().encode(MESSAGE), [
      { certificate: recipientDer, smimeCapabilities: gcm },
      { certificate: fixtureDer('mlkem768-cert.pem'), smimeCapabilities: gcm },
    ], senderDer, false);
    // The sender's certificate advertises nothing, so this one stays CBC.
    expect(blob.smimeType).toBe('enveloped-data');

    const all = await smimeEncrypt(new TextEncoder().encode(MESSAGE), [
      { certificate: fixtureDer('mlkem768-cert.pem'), smimeCapabilities: gcm },
      { certificate: senderDer, smimeCapabilities: gcm },
    ], senderDer, false);
    expect(all.smimeType).toBe('authEnveloped-data');
    const bytes = new Uint8Array(await all.arrayBuffer());
    expect(oids(bytes)[0]).toBe(OID_AUTH_ENVELOPED_DATA);
    expect(oids(bytes)).toContain(OID_AES_256_GCM);
    if (!readsMlKem) return;
    expect(opensslDecrypt(bytes, fixture('mlkem768-cert.pem'), fixture('mlkem768-key.pem'))).toBe(MESSAGE);
    expect(opensslDecrypt(bytes, join(dir, 'sender.cer'), join(dir, 'sender.key'))).toBe(MESSAGE);
  });
});
