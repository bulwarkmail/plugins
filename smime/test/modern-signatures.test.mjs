import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as pkijs from 'pkijs';
import * as asn1js from 'asn1js';
import { smimeVerify, smimeVerifyDetached } from '../src/smime-verify.js';
import { makeTrust, vouchedFor } from '../src/trust.js';
import { pemToDer } from '../src/certificate-utils.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const FROM = 'smime-test@example.com';
const algorithms = ['ed25519', 'ed448', 'ml-dsa-44', 'ml-dsa-65', 'ml-dsa-87'];
const decode = (bytes) => new pkijs.SignedData({ schema: pkijs.ContentInfo.fromBER(bytes).content });
const encode = (signed) => new pkijs.ContentInfo({
  contentType: '1.2.840.113549.1.7.2', content: signed.toSchema(true),
}).toSchema().toBER(false);

describe.each(algorithms)('%s signatures from OpenSSL', (algorithm) => {
  const trust = () => makeTrust({ issuers: [pemToDer(fixture(`${algorithm}-ca.pem`).toString())] });
  it.each(['opaque', 'detached', 'direct'])('verifies %s content through its issuer', async (mode) => {
    const cms = fixture(`${algorithm}-${mode}.der`);
    const result = mode === 'detached'
      ? await smimeVerifyDetached(cms, fixture('plain.eml'), FROM, trust())
      : await smimeVerify(cms, FROM, trust());
    expect(result.status).toMatchObject({ cryptoValid: true, signerVerified: true, trustReasons: [] });
    expect(new Uint8Array(result.mimeBytes)).toEqual(new Uint8Array(fixture('plain.eml')));
  });
  it('rejects a tampered signature', async () => {
    const signed = decode(fixture(`${algorithm}-opaque.der`));
    signed.signerInfos[0].signature.valueBlock.valueHexView[0] ^= 1;
    expect((await smimeVerify(encode(signed), FROM, trust())).status.cryptoValid).toBe(false);
  });
  it('rejects changed content despite intact signed attributes', async () => {
    const signed = decode(fixture(`${algorithm}-opaque.der`));
    signed.encapContentInfo.eContent.valueBlock.valueHexView[0] ^= 1;
    expect((await smimeVerify(encode(signed), FROM, trust())).status.cryptoValid).toBe(false);
  });
  it('rejects an issuer signature with a changed byte', async () => {
    const signed = decode(fixture(`${algorithm}-opaque.der`));
    const leaf = signed.certificates.find((c) => c.serialNumber.valueBlock.valueDec === 42);
    leaf.signatureValue.valueBlock.valueHexView[0] ^= 1;
    expect((await vouchedFor(leaf, { trust: trust() })).via).toBeUndefined();
  });
  it('rejects signature parameters where the algorithm requires them to be absent', async () => {
    const signed = decode(fixture(`${algorithm}-opaque.der`));
    signed.signerInfos[0].signatureAlgorithm.algorithmParams = new asn1js.Null();
    expect((await smimeVerify(encode(signed), FROM, trust())).status.cryptoValid).toBe(false);
  });
  it('rejects a different signature OID even when the certificate key is supported', async () => {
    const signed = decode(fixture(`${algorithm}-opaque.der`));
    signed.signerInfos[0].signatureAlgorithm.algorithmId = '1.2.840.113549.1.1.1';
    expect((await smimeVerify(encode(signed), FROM, trust())).status.cryptoValid).toBe(false);
  });
});

it.each(['sha256', 'sha384', 'sha512'])('verifies OpenSSL RSA-PSS %s', async (hash) => {
  const cert = pemToDer(fixture('cert.pem').toString());
  const { computeFingerprint } = await import('../src/certificate-utils.js');
  const trust = makeTrust({ pinned: [await computeFingerprint(cert)] });
  expect((await smimeVerify(fixture(`pss-${hash}.der`), FROM, trust)).status.signerVerified).toBe(true);
});

it.each(['sha256', 'sha384', 'sha512'])('rejects a tampered RSA-PSS %s signature', async (hash) => {
  const signed = decode(fixture(`pss-${hash}.der`));
  signed.signerInfos[0].signature.valueBlock.valueHexView[0] ^= 1;
  expect((await smimeVerify(encode(signed), FROM)).status.cryptoValid).toBe(false);
});

it('requires the RFC 8419 SHAKE256 output length for Ed448 signed attributes', async () => {
  const signed = decode(fixture('ed448-opaque.der'));
  signed.signerInfos[0].digestAlgorithm.algorithmParams = new asn1js.Integer({ value: 256 });
  expect((await smimeVerify(encode(signed), FROM)).status.cryptoValid).toBe(false);
});

it('requires SHA-512 for Ed25519 signed attributes', async () => {
  const signed = decode(fixture('ed25519-opaque.der'));
  signed.signerInfos[0].digestAlgorithm.algorithmId = '2.16.840.1.101.3.4.2.1';
  expect((await smimeVerify(encode(signed), FROM)).status.cryptoValid).toBe(false);
});
