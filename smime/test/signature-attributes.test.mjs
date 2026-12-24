import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, verify, X509Certificate } from 'node:crypto';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { smimeSign, smimeSignDetached } from '../src/smime-sign.js';
import { smimeVerify, smimeVerifyDetached } from '../src/smime-verify.js';
import { pemToDer, parseCertificatePemOrDer } from '../src/certificate-utils.js';
import { toHex } from '../src/util.js';

const OPENSSL = 'openssl';
const MESSAGE = new TextEncoder().encode('Content-Type: text/plain\r\n\r\nSigned attributes.\r\n');
const capabilities = [
  '2.16.840.1.101.3.4.1.46', '2.16.840.1.101.3.4.1.6', '1.2.840.113549.1.9.16.3.18',
  '2.16.840.1.101.3.4.1.42', '2.16.840.1.101.3.4.1.22', '2.16.840.1.101.3.4.1.2', '1.2.840.113549.1.1.7',
];
let tmp;
let keys;
beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'smime-signature-'));
  execFileSync(OPENSSL, ['req', '-new', '-x509', '-newkey', 'ed25519', '-noenc',
    '-keyout', join(tmp, 'key.pem'), '-out', join(tmp, 'cert.pem'), '-days', '2',
    '-subj', '/CN=Ed25519/emailAddress=signer@example.com'], { stdio: 'ignore' });
  const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url)).toString();
  keys = [
    {
      name: 'Ed25519',
      key: await crypto.subtle.importKey('pkcs8', pemToDer(readFileSync(join(tmp, 'key.pem')).toString()), 'Ed25519', false, ['sign']),
      der: pemToDer(readFileSync(join(tmp, 'cert.pem')).toString()), from: 'signer@example.com',
    },
    {
      name: 'RSA',
      key: await crypto.subtle.importKey('pkcs8', pemToDer(fixture('key.pem')), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']),
      der: pemToDer(fixture('cert.pem')), from: 'smime-test@example.com',
    },
  ];
  writeFileSync(join(tmp, 'content'), MESSAGE);
});
const serial = (der) => toHex(parseCertificatePemOrDer(der).serialNumber.valueBlock.valueHexView);
/** The serial number the encryption key preference names, if the message has one. */
function preferred(signed) {
  const value = signed.signerInfos[0].signedAttrs.attributes.find((a) => a.type === '1.2.840.113549.1.9.16.2.11')?.values[0];
  if (!value) return undefined;
  expect([value.idBlock.tagClass, value.idBlock.tagNumber]).toEqual([3, 0]);
  return toHex(new pkijs.IssuerAndSerialNumber({ schema: new asn1js.Sequence({ value: value.valueBlock.value }) }).serialNumber.valueBlock.valueHexView);
}

it('names a separate encryption certificate and sends it, or names none', async () => {
  const [ed25519, rsa] = keys;
  const sign = async (encryption) => new pkijs.SignedData({ schema: pkijs.ContentInfo.fromBER(
    await smimeSignDetached(MESSAGE, ed25519.key, ed25519.der, [], encryption)).content });
  const separate = await sign({ certificate: rsa.der });
  expect(preferred(separate)).toBe(serial(rsa.der));
  expect(separate.certificates.map((c) => toHex(c.serialNumber.valueBlock.valueHexView))).toContain(serial(rsa.der));
  const none = await sign(null);
  expect(preferred(none)).toBeUndefined();
  expect(none.certificates).toHaveLength(1);
});
afterAll(() => { if (tmp) rmSync(tmp, { recursive: true, force: true }); });

it.each(['Ed25519', 'RSA'])('%s signing advertises capabilities, and its own certificate only if it can be encrypted to', async (name) => {
  const key = keys.find((k) => k.name === name);
  for (const detached of [false, true]) {
    const cms = detached ? await smimeSignDetached(MESSAGE, key.key, key.der)
      : new Uint8Array(await (await smimeSign(MESSAGE, key.key, key.der)).arrayBuffer());
    const signed = new pkijs.SignedData({ schema: pkijs.ContentInfo.fromBER(cms).content });
    const si = signed.signerInfos[0];
    const attrs = si.signedAttrs.attributes;
    const caps = attrs.find((a) => a.type === '1.2.840.113549.1.9.15').values[0];
    expect(caps.valueBlock.value.map((c) => c.valueBlock.value[0].valueBlock.toString())).toEqual(capabilities);
    // Ed25519 can't be encrypted to, so it names no certificate for replies.
    if (name === 'Ed25519') expect(preferred(signed)).toBeUndefined();
    else expect(preferred(signed)).toBe(serial(key.der));
    if (name === 'Ed25519') {
      expect(si.signatureAlgorithm.algorithmId).toBe('1.3.101.112');
      expect(si.signatureAlgorithm.algorithmParams).toBeUndefined();
      expect(si.digestAlgorithm.algorithmId).toBe('2.16.840.1.101.3.4.2.3');
      expect(si.digestAlgorithm.algorithmParams).toBeUndefined();
    }
    const verified = detached ? await smimeVerifyDetached(cms, MESSAGE, key.from) : await smimeVerify(cms, key.from);
    expect(verified.status.cryptoValid).toBe(true);
    if (name === 'Ed25519') {
      // CI's OpenSSL 3.0 can't verify Ed25519 CMS, so Node checks the signature here.
      const signedBytes = new Uint8Array(si.signedAttrs.toSchema().toBER(false));
      signedBytes[0] = 0x31;
      const { publicKey } = new X509Certificate(Buffer.from(key.der));
      expect(verify(null, signedBytes, publicKey, si.signature.valueBlock.valueHexView)).toBe(true);
      const digest = attrs.find((a) => a.type === '1.2.840.113549.1.9.4').values[0].valueBlock.valueHexView;
      expect(Buffer.from(digest)).toEqual(createHash('sha512').update(MESSAGE).digest());
      continue;
    }
    const output = execFileSync(OPENSSL, ['cms', '-verify', '-binary', '-inform', 'DER', '-noverify',
      ...(detached ? ['-content', join(tmp, 'content')] : [])], { input: cms, stdio: ['pipe', 'pipe', 'pipe'] });
    expect(new Uint8Array(output)).toEqual(MESSAGE);
  }
});
