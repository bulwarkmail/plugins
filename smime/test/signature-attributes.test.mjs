import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { smimeSign, smimeSignDetached } from '../src/smime-sign.js';
import { smimeVerify, smimeVerifyDetached } from '../src/smime-verify.js';
import { pemToDer, parseCertificatePemOrDer } from '../src/certificate-utils.js';

const OPENSSL = '/opt/homebrew/bin/openssl';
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
afterAll(() => { if (tmp) rmSync(tmp, { recursive: true, force: true }); });

it.each(['Ed25519', 'RSA'])('%s signing advertises capabilities and its own encryption certificate in both CMS forms', async (name) => {
  const key = keys.find((k) => k.name === name);
  for (const detached of [false, true]) {
    const cms = detached ? await smimeSignDetached(MESSAGE, key.key, key.der)
      : new Uint8Array(await (await smimeSign(MESSAGE, key.key, key.der)).arrayBuffer());
    const signed = new pkijs.SignedData({ schema: pkijs.ContentInfo.fromBER(cms).content });
    const si = signed.signerInfos[0];
    const attrs = si.signedAttrs.attributes;
    const caps = attrs.find((a) => a.type === '1.2.840.113549.1.9.15').values[0];
    expect(caps.valueBlock.value.map((c) => c.valueBlock.value[0].valueBlock.toString())).toEqual(capabilities);
    const preference = attrs.find((a) => a.type === '1.2.840.113549.1.9.16.2.11').values[0];
    expect([preference.idBlock.tagClass, preference.idBlock.tagNumber]).toEqual([3, 0]);
    const named = new pkijs.IssuerAndSerialNumber({ schema: new asn1js.Sequence({ value: preference.valueBlock.value }) });
    const cert = parseCertificatePemOrDer(key.der);
    expect(named.issuer.isEqual(cert.issuer) && named.serialNumber.isEqual(cert.serialNumber)).toBe(true);
    if (name === 'Ed25519') {
      expect(si.signatureAlgorithm.algorithmId).toBe('1.3.101.112');
      expect(si.signatureAlgorithm.algorithmParams).toBeUndefined();
      expect(si.digestAlgorithm.algorithmId).toBe('2.16.840.1.101.3.4.2.3');
      expect(si.digestAlgorithm.algorithmParams).toBeUndefined();
    }
    const verified = detached ? await smimeVerifyDetached(cms, MESSAGE, key.from) : await smimeVerify(cms, key.from);
    expect(verified.status.cryptoValid).toBe(true);
    const output = execFileSync(OPENSSL, ['cms', '-verify', '-binary', '-inform', 'DER', '-noverify',
      ...(detached ? ['-content', join(tmp, 'content')] : [])], { input: cms, stdio: ['pipe', 'pipe', 'pipe'] });
    expect(new Uint8Array(output)).toEqual(MESSAGE);
  }
});
