// Pure signatures used by both CMS and X.509; Web Crypto/pkijs lacks these algorithms.
import { ed25519 } from '@noble/curves/ed25519.js';
import { ed448 } from '@noble/curves/ed448.js';
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { shake256 } from '@noble/hashes/sha3.js';
import * as asn1js from 'asn1js';
import { arraysEqual } from './util.js';

const ALGORITHMS = {
  '1.3.101.112': ed25519,
  '1.3.101.113': ed448,
  '2.16.840.1.101.3.4.3.17': ml_dsa44,
  '2.16.840.1.101.3.4.3.18': ml_dsa65,
  '2.16.840.1.101.3.4.3.19': ml_dsa87,
};
const SHA512 = '2.16.840.1.101.3.4.2.3';
const SHAKE256 = '2.16.840.1.101.3.4.2.12';
const SHAKE256_LEN = '2.16.840.1.101.3.4.2.18';

export const pureSignatureAlgorithm = (oid) => Object.hasOwn(ALGORITHMS, oid);

export function verifyPureSignature({ algorithm, spki, signature }, message) {
  const oid = algorithm.algorithmId;
  if (!pureSignatureAlgorithm(oid) || oid !== spki.algorithm.algorithmId
    || algorithm.algorithmParams !== undefined || spki.algorithm.algorithmParams !== undefined
    || spki.subjectPublicKey.valueBlock.unusedBits !== 0) return false;
  const key = spki.subjectPublicKey.valueBlock.valueHexView;
  // RFC 8032 verification, rather than ZIP215's permissive point decoding.
  return oid === '1.3.101.112'
    ? ed25519.verify(signature, message, key, { zip215: false })
    : ALGORITHMS[oid].verify(signature, message, key);
}

async function contentDigest(algorithm, bytes) {
  const oid = algorithm.algorithmId;
  if (oid === SHAKE256 || oid === SHAKE256_LEN) {
    if (oid === SHAKE256 ? algorithm.algorithmParams !== undefined
      : !(algorithm.algorithmParams instanceof asn1js.Integer) || algorithm.algorithmParams.valueBlock.valueDec !== 512) {
      throw new Error('Invalid SHAKE256 digest parameters');
    }
    return shake256(bytes, { dkLen: 64 });
  }
  const hashes = {
    '2.16.840.1.101.3.4.2.1': 'SHA-256',
    '2.16.840.1.101.3.4.2.2': 'SHA-384',
    [SHA512]: 'SHA-512',
  };
  if (!hashes[oid]) throw new Error(`Unsupported CMS digest: ${oid}`);
  return new Uint8Array(await crypto.subtle.digest(hashes[oid], bytes));
}

export async function verifyPureCms(signed, cert, detached) {
  const si = signed.signerInfos[0];
  const oid = si.signatureAlgorithm.algorithmId;
  const digest = si.digestAlgorithm;
  const attrs = si.signedAttrs;
  // RFC 8419 fixes the digest and its parameters for EdDSA.
  if (oid === '1.3.101.112' && (digest.algorithmId !== SHA512 || digest.algorithmParams !== undefined)) return false;
  if (oid === '1.3.101.113' && (attrs
    ? digest.algorithmId !== SHAKE256_LEN
    : digest.algorithmId !== SHAKE256 || digest.algorithmParams !== undefined)) return false;
  if (oid.startsWith('2.16.840.1.101.3.4.3.') && attrs
    && digest.algorithmId === SHA512 && digest.algorithmParams !== undefined) return false;
  const content = signed.encapContentInfo.eContent;
  let message = new Uint8Array(content ? content.getValue() : detached);
  if (attrs) {
    const types = attrs.attributes.filter((a) => a.type === '1.2.840.113549.1.9.3');
    const digests = attrs.attributes.filter((a) => a.type === '1.2.840.113549.1.9.4');
    if (types.length !== 1 || digests.length !== 1 || types[0].values.length !== 1 || digests[0].values.length !== 1
      || !(types[0].values[0] instanceof asn1js.ObjectIdentifier)
      || types[0].values[0].valueBlock.toString() !== signed.encapContentInfo.eContentType
      || !(digests[0].values[0] instanceof asn1js.OctetString)) return false;
    if (!arraysEqual(await contentDigest(digest, message), digests[0].values[0].valueBlock.valueHexView)) return false;
    // The signature covers the SET tag, never the implicit [0] on the wire.
    message = new Uint8Array(attrs.encodedValue);
    const encoded = attrs.attributes.map((a) => new Uint8Array(a.toSchema().toBER(false)));
    encoded.sort((a, b) => {
      for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
      return a.length - b.length;
    });
    const canonical = new asn1js.Set({ value: encoded.map((a) => asn1js.fromBER(a).result) }).toBER(false);
    if (!arraysEqual(message, new Uint8Array(canonical))) return false;
  }
  return verifyPureSignature({
    algorithm: si.signatureAlgorithm, spki: cert.subjectPublicKeyInfo,
    signature: si.signature.valueBlock.valueHexView,
  }, message);
}
