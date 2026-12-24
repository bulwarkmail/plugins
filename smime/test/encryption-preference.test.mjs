import { beforeAll, beforeEach, expect, it } from 'vitest';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import * as kit from '../../test-utils/ui-kit.mjs';
import { fakeIndexedDB } from './helpers/fake-indexeddb.mjs';
import { makeCa, makeLeaf, rsaKey, signedCms, opaqueMessage, OPAQUE_SIGNED, pem } from './helpers/test-certificates.mjs';
import { smimeVerify } from '../src/smime-verify.js';
import { makeTrust } from '../src/trust.js';
import { computeFingerprint } from '../src/certificate-utils.js';
import { listPublicCerts } from '../src/key-storage.js';

const FROM = 'bob@example.org';
const MESSAGE = new TextEncoder().encode('Content-Type: text/plain\r\n\r\nEncryption preference.\r\n');
const CAP = ['2.16.840.1.101.3.4.1.46', '1.2.840.113549.1.1.7'];
const require = createRequire(import.meta.url);
let ca, signer, recipient, code;
beforeAll(async () => {
  ca = await makeCa('Preference CA');
  signer = await makeLeaf(ca, { emails: [FROM], keyUsage: ['digitalSignature'] });
  recipient = await makeLeaf(ca, { emails: [FROM], keyUsage: ['keyEncipherment'], algorithm: rsaKey(2048) });
  recipient.cert.extensions.push(new pkijs.Extension({
    extnID: '2.5.29.14', extnValue: new asn1js.OctetString({ valueHex: new Uint8Array([1, 2, 3, 4]) }).toBER(false),
  }));
  await recipient.cert.sign(ca.key.privateKey, 'SHA-256');
  recipient.der = new Uint8Array(recipient.cert.toSchema(true).toBER(false));
  recipient.cert = pkijs.Certificate.fromBER(recipient.der);
  const out = await build({
    entryPoints: [new URL('../src/index.js', import.meta.url).pathname],
    bundle: true, format: 'cjs', platform: 'browser', target: 'es2020', write: false, logLevel: 'silent',
    alias: { crypto: new URL('../src/node-crypto-shim.js', import.meta.url).pathname },
    external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', '@plugin-host', '@plugin-host/ui'],
  });
  code = out.outputFiles[0].text;
});
beforeEach(() => { globalThis.indexedDB = fakeIndexedDB(); });

async function message(choice, { include = true, named = recipient, badSignature = false, advertised = CAP } = {}) {
  const cms = await signedCms(MESSAGE, signer, include ? [(named === signer ? recipient : named).der] : []);
  const signed = new pkijs.SignedData({ schema: pkijs.ContentInfo.fromBER(cms).content });
  const si = signed.signerInfos[0];
  si.signedAttrs.attributes = si.signedAttrs.attributes.filter((a) => !['1.2.840.113549.1.9.15', '1.2.840.113549.1.9.16.2.11'].includes(a.type));
  const issuerSerial = [named.cert.issuer.toSchema(), named.cert.serialNumber];
  const ski = recipient.cert.extensions.find((e) => e.extnID === '2.5.29.14').parsedValue.valueBlock.valueHexView;
  const values = {
    issuer: new asn1js.Constructed({ idBlock: { tagClass: 3, tagNumber: 0 }, value: issuerSerial }),
    rkey: new asn1js.Constructed({ idBlock: { tagClass: 3, tagNumber: 1 }, value: [new asn1js.OctetString({ valueHex: ski })] }),
    ski: new asn1js.Primitive({ idBlock: { tagClass: 3, tagNumber: 2 }, valueHex: ski }),
    microsoft: new asn1js.Sequence({ value: issuerSerial }),
  };
  si.signedAttrs.attributes.push(new pkijs.Attribute({
    type: choice === 'microsoft' ? '1.3.6.1.4.1.311.16.4' : '1.2.840.113549.1.9.16.2.11', values: [values[choice]],
  }), new pkijs.Attribute({
    type: '1.2.840.113549.1.9.15',
    values: [new asn1js.Sequence({ value: advertised.map((oid) => new asn1js.Sequence({ value: [new asn1js.ObjectIdentifier({ value: oid })] })) })],
  }));
  si.signedAttrs.encodedValue = new ArrayBuffer(0);
  await signed.sign(signer.key.privateKey, 0, 'SHA-256');
  if (badSignature) si.signature.valueBlock.valueHexView[0] ^= 1;
  return new Uint8Array(new pkijs.ContentInfo({
    contentType: '1.2.840.113549.1.7.2', content: signed.toSchema(true),
  }).toSchema().toBER(false));
}

async function open(cms, trusted = true) {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  const api = fakeApi({
    id: 'smime', translations: manifest.locales,
    handlers: {
      'jmap.fetchBlob': async () => opaqueMessage(cms, FROM),
      'config.get': async () => ({ trustedIssuers: trusted ? pem(ca.der) : '' }),
      'ui.rerenderEmail': async () => {}, 'ui.setActions': async () => {},
    },
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, (id) =>
    id === '@plugin-host' ? api : id === '@plugin-host/ui' ? kit : require(id));
  await mod.exports.hooks.onRenderEmailBody({ html: '', text: '' }, {
    id: 'mail', contentType: OPAQUE_SIGNED, blobId: 'raw', from: [{ email: FROM }],
  });
  return api.storage.get('verify:mail');
}

it.each(['issuer', 'rkey', 'ski', 'microsoft'])('auto-saves the separate encryption certificate named by %s and its capabilities', async (choice) => {
  const status = await open(await message(choice));
  expect(status.signerVerified).toBe(true);
  const stored = await listPublicCerts();
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({
    email: FROM, fingerprint: await computeFingerprint(recipient.der), source: 'signed-email', smimeCapabilities: CAP,
  });
  expect(stored[0].chain.map((der) => Buffer.from(der).toString('hex'))).toContain(Buffer.from(signer.der).toString('hex'));
});

it('does not import a preferred certificate for an untrusted signer', async () => {
  await open(await message('issuer'), false);
  expect(await listPublicCerts()).toEqual([]);
});

it('does not import preferences or capabilities with a broken signature', async () => {
  const status = await open(await message('issuer', { badSignature: true }));
  expect(status.cryptoValid).toBe(false);
  expect(status.smimeCapabilities).toBeUndefined();
  expect(await listPublicCerts()).toEqual([]);
});

it('does not select a certificate absent from the CMS set', async () => {
  const { status } = await smimeVerify(await message('issuer', { include: false }), FROM, makeTrust({ issuers: [ca.der] }));
  expect(status.encryptionCert.fingerprint).toBe(await computeFingerprint(signer.der));
  expect(status.encryptionCert.canEncrypt).toBe(false);
});

it('does not select a certificate whose key usage forbids encryption', async () => {
  await open(await message('issuer', { named: signer }));
  expect(await listPublicCerts()).toEqual([]);
});

it('retains capability order when reading verified signed attributes', async () => {
  const { status } = await smimeVerify(await message('ski'), FROM, makeTrust({ issuers: [ca.der] }));
  expect(status.smimeCapabilities).toEqual(CAP);
});

it('refreshes capabilities on an already stored certificate', async () => {
  await open(await message('issuer'));
  await open(await message('issuer', { advertised: [...CAP].reverse() }));
  const stored = await listPublicCerts();
  expect(stored).toHaveLength(1);
  expect(stored[0].smimeCapabilities).toEqual([...CAP].reverse());
});

it.each([
  ['has expired', { notBefore: new Date(Date.now() - 2 * 86_400_000), notAfter: new Date(Date.now() - 86_400_000) }],
  ['names another address', { emails: ['mallory@example.org'] }],
  ['nobody vouches for', { selfSigned: true }],
])('does not hand on a preferred certificate that %s', async (_, { selfSigned, ...options }) => {
  const named = await makeLeaf(selfSigned ? null : ca, {
    emails: [FROM], keyUsage: ['keyEncipherment'], algorithm: rsaKey(2048), ...options,
  });
  const status = await open(await message('issuer', { named }));
  expect(status.signerVerified).toBe(true);
  expect(status.encryptionCert.fingerprint).toBe(await computeFingerprint(signer.der));
  expect(await listPublicCerts()).toEqual([]);
});
