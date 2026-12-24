// OpenSSL's CMS layer cannot encode SHAKE256-LEN. Sign the RFC 8419 input
// with OpenSSL pkeyutl and assemble the CMS envelope here.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { shake256 } from '@noble/hashes/sha3.js';
import { parseCertificatePemOrDer } from '../../src/certificate-utils.js';

const tmp = process.argv[2];
const cert = parseCertificatePemOrDer(readFileSync('ed448-signer.pem').toString());
const ca = parseCertificatePemOrDer(readFileSync('ed448-ca.pem').toString());
const message = readFileSync('plain.eml');
for (const mode of ['opaque', 'detached', 'direct']) {
  const attrs = new pkijs.SignedAndUnsignedAttributes({
    type: 0,
    attributes: [
      new pkijs.Attribute({ type: '1.2.840.113549.1.9.3', values: [new asn1js.ObjectIdentifier({ value: '1.2.840.113549.1.7.1' })] }),
      new pkijs.Attribute({ type: '1.2.840.113549.1.9.4', values: [new asn1js.OctetString({ valueHex: shake256(message, { dkLen: 64 }) })] }),
    ],
  });
  const digest = new pkijs.AlgorithmIdentifier({
    algorithmId: mode === 'direct' ? '2.16.840.1.101.3.4.2.12' : '2.16.840.1.101.3.4.2.18',
    ...(mode === 'direct' ? {} : { algorithmParams: new asn1js.Integer({ value: 512 }) }),
  });
  const input = mode === 'direct' ? message : new Uint8Array(attrs.toSchema().toBER(false));
  if (mode !== 'direct') input[0] = 0x31;
  writeFileSync(`${tmp}/input`, input);
  const signature = execFileSync(process.env.OPENSSL || 'openssl', ['pkeyutl', '-sign', '-rawin', '-inkey', `${tmp}/leaf.key`, '-in', `${tmp}/input`]);
  const encap = new pkijs.EncapsulatedContentInfo({ eContentType: '1.2.840.113549.1.7.1' });
  if (mode !== 'detached') encap.eContent = new asn1js.OctetString({ valueHex: message });
  const signed = new pkijs.SignedData({
    version: 1, digestAlgorithms: [digest], encapContentInfo: encap, certificates: [cert, ca],
    signerInfos: [new pkijs.SignerInfo({
      version: 1, sid: new pkijs.IssuerAndSerialNumber({ issuer: cert.issuer, serialNumber: cert.serialNumber }),
      digestAlgorithm: digest, signatureAlgorithm: new pkijs.AlgorithmIdentifier({ algorithmId: '1.3.101.113' }),
      signature: new asn1js.OctetString({ valueHex: signature }),
      ...(mode === 'direct' ? {} : { signedAttrs: attrs }),
    })],
  });
  writeFileSync(`ed448-${mode}.der`, new Uint8Array(new pkijs.ContentInfo({
    contentType: '1.2.840.113549.1.7.2', content: signed.toSchema(true),
  }).toSchema().toBER(false)));
}
