/**
 * ECDH mail: the content key from a KeyAgreeRecipientInfo, ephemeral-static with AES key
 * wrap. On the NIST curves (RFC 5753) with the ANSI X9.63 KDF; on X25519 and X448
 * (RFC 8418) with that KDF or HKDF, which is what Stalwart writes for them.
 *
 * Not pkijs' own path, for two reasons. Its ECC-CMS-SharedInfo always carries an
 * entityUInfo, empty without a UKM, so the key it derives doesn't match mail from
 * OpenSSL. And an imported key is non-extractable, which webcrypto-liner refuses.
 */

import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { aeskw } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import { UnsupportedAlgorithmError } from './auth-enveloped.js';
import { MONTGOMERY, montgomeryAgree, montgomeryEphemeral } from './raw-keys.js';

const OID_EC_PUBLIC_KEY = '1.2.840.10045.2.1';

// dhSinglePass-stdDH and -cofactorDH. The NIST curves have cofactor 1, so they're the same.
const KDF_HASHES = {
  '1.3.133.16.840.63.0.2': 'SHA-1',
  '1.3.132.1.11.1': 'SHA-256',
  '1.3.132.1.11.2': 'SHA-384',
  '1.3.132.1.11.3': 'SHA-512',
  '1.3.133.16.840.63.0.3': 'SHA-1',
  '1.3.132.1.14.1': 'SHA-256',
  '1.3.132.1.14.2': 'SHA-384',
  '1.3.132.1.14.3': 'SHA-512',
};
// dhSinglePass-stdDH-hkdf-sha256/384/512-scheme (RFC 8418): the UKM is the HKDF salt.
const HKDF_HASHES = {
  '1.2.840.113549.1.9.16.3.19': sha256,
  '1.2.840.113549.1.9.16.3.20': sha384,
  '1.2.840.113549.1.9.16.3.21': sha512,
};
const WRAP_BITS = {
  '2.16.840.1.101.3.4.1.5': 128,
  '2.16.840.1.101.3.4.1.25': 192,
  '2.16.840.1.101.3.4.1.45': 256,
};
const CURVES = {
  '1.2.840.10045.3.1.7': { name: 'P-256', bits: 256 },
  '1.3.132.0.34': { name: 'P-384', bits: 384 },
  '1.3.132.0.35': { name: 'P-521', bits: 528 }, // 521 bits, in whole bytes
};

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    out.set(new Uint8Array(part), at);
    at += part.byteLength;
  }
  return out;
}

// The sender's one-time key as a SubjectPublicKeyInfo. Senders leave the curve out, as
// RFC 5753 allows: it's the recipient certificate's. A key that names another one can't
// agree with this certificate.
function originatorSpki(kari, curveOid) {
  if (kari.originator.variant !== 3) throw new UnsupportedAlgorithmError('static ECDH');
  const named = kari.originator.value.algorithm.algorithmParams;
  if (named instanceof asn1js.ObjectIdentifier && named.valueBlock.toString() !== curveOid) {
    throw new Error('ECDH key on another curve than the certificate');
  }
  const algorithm = new pkijs.AlgorithmIdentifier({
    algorithmId: OID_EC_PUBLIC_KEY,
    algorithmParams: new asn1js.ObjectIdentifier({ value: curveOid }),
  });
  return new asn1js.Sequence({
    value: [algorithm.toSchema(), new asn1js.BitString({ valueHex: kari.originator.value.publicKey.valueBlock.valueHexView })],
  }).toBER(false);
}

async function x963Kdf(hash, secret, sharedInfo, bytes) {
  const blocks = [];
  let have = 0;
  for (let counter = 1; have < bytes; counter++) {
    const block = await crypto.subtle.digest(hash, concat(secret, new Uint8Array([0, 0, 0, counter]), sharedInfo));
    blocks.push(block);
    have += block.byteLength;
  }
  return concat(...blocks).slice(0, bytes);
}

function sharedInfo(wrapOid, wrapBits, ukm, withNullParams) {
  const length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, wrapBits);
  return new pkijs.ECCCMSSharedInfo({
    keyInfo: new pkijs.AlgorithmIdentifier({
      algorithmId: wrapOid,
      ...(withNullParams ? { algorithmParams: new asn1js.Null() } : {}),
    }),
    ...(ukm ? { entityUInfo: ukm } : {}),
    suppPubInfo: new asn1js.OctetString({ valueHex: length.buffer }),
  }).toSchema().toBER(false);
}

/**
 * The content key. `privateKey` is an imported ECDH CryptoKey, or an OS key's handle,
 * which asks api.keystore.agree. `certificate` is the recipient's, parsed.
 */
export async function unwrapKeyAgree(kari, encryptedKey, privateKey, certificate) {
  const { algorithmId, algorithmParams } = kari.keyEncryptionAlgorithm;
  const hash = KDF_HASHES[algorithmId];
  const hkdfHash = HKDF_HASHES[algorithmId];
  if (!hash && !hkdfHash) throw new UnsupportedAlgorithmError(`ECDH ${algorithmId}`);
  const wrapOid = new pkijs.AlgorithmIdentifier({ schema: algorithmParams }).algorithmId;
  const wrapBits = WRAP_BITS[wrapOid];
  if (!wrapBits) throw new UnsupportedAlgorithmError(`ECDH with key wrap ${wrapOid}`);
  const wrapped = new Uint8Array(encryptedKey.encryptedKey.valueBlock.valueHexView);
  const kdf = (secret, info) => (hkdfHash
    ? hkdf(hkdfHash, new Uint8Array(secret), ukmBytes(kari.ukm), new Uint8Array(info), wrapBits / 8)
    : x963Kdf(hash, secret, info, wrapBits / 8));

  const keyOid = certificate.subjectPublicKeyInfo.algorithm.algorithmId;
  if (MONTGOMERY[keyOid]) {
    if (!privateKey.raw || privateKey.oid !== keyOid) throw new Error('No key for this ECDH recipient');
    const peer = montgomeryOriginator(kari, keyOid);
    const secret = montgomeryAgree(keyOid, privateKey.key, peer);
    return unwrapEither(kdf, secret, wrapOid, wrapBits, kari.ukm, wrapped);
  }
  if (hkdfHash) throw new UnsupportedAlgorithmError(`ECDH ${algorithmId} on ${keyOid}`);

  const curveOid = certificate.subjectPublicKeyInfo.algorithm.algorithmParams?.valueBlock?.toString();
  const curve = CURVES[curveOid];
  if (!curve) throw new UnsupportedAlgorithmError(`ECDH on curve ${curveOid}`);

  const spki = originatorSpki(kari, curveOid);
  // Refuses a point off the curve. Also before an OS key: its provider is whatever the
  // card came with, and a bad point is how a key gets leaked through its answers.
  const peer = await crypto.subtle.importKey('spki', spki, { name: 'ECDH', namedCurve: curve.name }, false, []);
  const secret = privateKey.keystore
    ? await privateKey.keystore.agree(new Uint8Array(spki))
    : await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, privateKey, curve.bits);
  return unwrapEither(kdf, secret, wrapOid, wrapBits, kari.ukm, wrapped);
}

// RFC 5753 has no parameters for the key wrap algorithm, and some senders write NULL
// (Stalwart does when it adds a UKM). The KDF input differs, so both are tried.
async function unwrapEither(kdf, secret, wrapOid, wrapBits, ukm, wrapped) {
  try {
    return aeskw(await kdf(secret, sharedInfo(wrapOid, wrapBits, ukm, false))).decrypt(wrapped);
  } catch {
    return aeskw(await kdf(secret, sharedInfo(wrapOid, wrapBits, ukm, true))).decrypt(wrapped);
  }
}

function ukmBytes(ukm) {
  return ukm ? new Uint8Array(ukm.valueBlock.valueHexView) : undefined;
}

// RFC 8418: the sender's one-time key names id-X25519 or id-X448 with no parameters.
function montgomeryOriginator(kari, keyOid) {
  if (kari.originator.variant !== 3) throw new UnsupportedAlgorithmError('static ECDH');
  const { algorithm, publicKey } = kari.originator.value;
  if (algorithm.algorithmId !== keyOid) throw new Error('ECDH key of another type than the certificate');
  return new Uint8Array(publicKey.valueBlock.valueHexView);
}

const KARI_SCHEMES = {
  'P-256': { scheme: '1.3.132.1.11.1', hash: 'SHA-256' },
  'P-384': { scheme: '1.3.132.1.11.2', hash: 'SHA-384' },
  'P-521': { scheme: '1.3.132.1.11.3', hash: 'SHA-512' },
};

function kari(originatorOid, publicKey, ukm, scheme, wrapOid, rid, wrappedKey) {
  return new pkijs.KeyAgreeRecipientInfo({
    version: 3,
    originator: new pkijs.OriginatorIdentifierOrKey({
      variant: 3,
      value: new pkijs.OriginatorPublicKey({
        algorithm: new pkijs.AlgorithmIdentifier({ algorithmId: originatorOid }),
        publicKey: new asn1js.BitString({ valueHex: publicKey }),
      }),
    }),
    ...(ukm ? { ukm } : {}),
    keyEncryptionAlgorithm: new pkijs.AlgorithmIdentifier({
      algorithmId: scheme,
      algorithmParams: new pkijs.AlgorithmIdentifier({ algorithmId: wrapOid }).toSchema(),
    }),
    recipientEncryptedKeys: new pkijs.RecipientEncryptedKeys({
      encryptedKeys: [new pkijs.RecipientEncryptedKey({
        rid: new pkijs.KeyAgreeRecipientIdentifier({ variant: 1, value: rid }),
        encryptedKey: new asn1js.OctetString({ valueHex: wrappedKey }),
      })],
    }),
  });
}

/**
 * A KeyAgreeRecipientInfo for a P-256, P-384 or P-521 certificate (RFC 5753): an ephemeral
 * key, the X9.63 KDF with the hash of the curve's size, and AES-256 key wrap, as Stalwart
 * writes it, plus a random UKM so the derived key never repeats.
 */
export async function buildEcKari(certificate, rid, cek) {
  const curveOid = certificate.subjectPublicKeyInfo.algorithm.algorithmParams?.valueBlock?.toString();
  const curve = CURVES[curveOid];
  if (!curve) throw new UnsupportedAlgorithmError(`ECDH on curve ${curveOid}`);
  const { scheme, hash } = KARI_SCHEMES[curve.name];
  const wrapOid = '2.16.840.1.101.3.4.1.45';
  const peer = await crypto.subtle.importKey(
    'spki', certificate.subjectPublicKeyInfo.toSchema().toBER(false), { name: 'ECDH', namedCurve: curve.name }, false, [],
  );
  const ephemeral = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: curve.name }, true, ['deriveBits']);
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, ephemeral.privateKey, curve.bits);
  const ukm = new asn1js.OctetString({ valueHex: crypto.getRandomValues(new Uint8Array(64)) });
  const kek = await x963Kdf(hash, secret, sharedInfo(wrapOid, 256, ukm, false), 32);
  const point = await crypto.subtle.exportKey('raw', ephemeral.publicKey);
  return kari(OID_EC_PUBLIC_KEY, point, ukm, scheme, wrapOid, rid, aeskw(kek).encrypt(new Uint8Array(cek)));
}

/**
 * A KeyAgreeRecipientInfo for an X25519 or X448 certificate, as Stalwart writes one:
 * HKDF-SHA256 with a random 64-byte UKM as its salt, and AES-256 key wrap. `rid` is the
 * recipient's IssuerAndSerialNumber.
 */
export function buildMontgomeryKari(keyOid, peerPublic, rid, cek) {
  const wrapOid = '2.16.840.1.101.3.4.1.45';
  const ukm = new asn1js.OctetString({ valueHex: crypto.getRandomValues(new Uint8Array(64)) });
  const { publicKey, shared } = montgomeryEphemeral(keyOid, peerPublic);
  const kek = hkdf(sha256, shared, ukmBytes(ukm), new Uint8Array(sharedInfo(wrapOid, 256, ukm, false)), 32);
  return kari(keyOid, publicKey, ukm, '1.2.840.113549.1.9.16.3.19', wrapOid, rid, aeskw(kek).encrypt(new Uint8Array(cek)));
}
