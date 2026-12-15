/**
 * Keys WebCrypto can't hold everywhere: X25519 and X448 (RFC 8410) for ECDH
 * mail, ML-KEM (FIPS 203, RFC 9935) for post-quantum mail, and Ed448 (RFC 8419)
 * and ML-DSA (FIPS 204, RFC 9881) for signing. Stalwart encrypts to the first three
 * and verifies the last two. Their private keys stay sealed in the session store,
 * like the RSA PKCS#1 key (session-keys.js), and are opened into raw bytes here only
 * for the one agreement, decapsulation or signature a message needs.
 */

import * as asn1js from 'asn1js';
import { x25519 } from '@noble/curves/ed25519.js';
import { ed448, x448 } from '@noble/curves/ed448.js';
import { ml_kem512, ml_kem768, ml_kem1024 } from '@noble/post-quantum/ml-kem.js';
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';

export const OID_X25519 = '1.3.101.110';
export const OID_X448 = '1.3.101.111';
export const OID_ED25519 = '1.3.101.112';
export const OID_ED448 = '1.3.101.113';
export const OID_ML_KEM_512 = '2.16.840.1.101.3.4.4.1';
export const OID_ML_KEM_768 = '2.16.840.1.101.3.4.4.2';
export const OID_ML_KEM_1024 = '2.16.840.1.101.3.4.4.3';
export const OID_ML_DSA_44 = '2.16.840.1.101.3.4.3.17';
export const OID_ML_DSA_65 = '2.16.840.1.101.3.4.3.18';
export const OID_ML_DSA_87 = '2.16.840.1.101.3.4.3.19';

export const MONTGOMERY = {
  [OID_X25519]: { name: 'X25519', curve: x25519, length: 32 },
  [OID_X448]: { name: 'X448', curve: x448, length: 56 },
};

export const ML_KEM = {
  [OID_ML_KEM_512]: { name: 'ML-KEM-512', kem: ml_kem512 },
  [OID_ML_KEM_768]: { name: 'ML-KEM-768', kem: ml_kem768 },
  [OID_ML_KEM_1024]: { name: 'ML-KEM-1024', kem: ml_kem1024 },
};

const ML_DSA = {
  [OID_ML_DSA_44]: { name: 'ML-DSA-44', dsa: ml_dsa44 },
  [OID_ML_DSA_65]: { name: 'ML-DSA-65', dsa: ml_dsa65 },
  [OID_ML_DSA_87]: { name: 'ML-DSA-87', dsa: ml_dsa87 },
};

/** Pure signers WebCrypto lacks: sign(message, rawKey) over the DER signed attributes. */
export const RAW_SIGNERS = {
  [OID_ED448]: { name: 'Ed448', sign: (message, key) => ed448.sign(message, key) },
  ...Object.fromEntries(Object.entries(ML_DSA).map(([oid, { name, dsa }]) => [
    oid, { name, sign: (message, key) => dsa.sign(message, key) },
  ])),
};

export function isRawKeyAlgorithm(oid) {
  return oid in MONTGOMERY || oid in ML_KEM || oid in RAW_SIGNERS;
}

export function pkcs8Algorithm(pkcs8) {
  const asn1 = asn1js.fromBER(pkcs8);
  if (asn1.offset === -1) throw new Error('Invalid private key');
  const algorithm = asn1.result.valueBlock.value[1];
  return algorithm.valueBlock.value[0].valueBlock.toString();
}

/**
 * The private key bytes of a PKCS#8 PrivateKeyInfo: the scalar for X25519, X448 and
 * Ed448 (CurvePrivateKey, RFC 8410), the decapsulation key for ML-KEM, the signing
 * key for ML-DSA. RFC 9935 and RFC 9881 let those come as their seed (64 bytes for
 * ML-KEM, 32 for ML-DSA), their expanded form, or both; with both, the expanded key
 * must be the one the seed makes, or the file is lying about one of them.
 */
export function rawPrivateKey(pkcs8) {
  const asn1 = asn1js.fromBER(pkcs8);
  if (asn1.offset === -1) throw new Error('Invalid private key');
  const [, algorithm, privateKey] = asn1.result.valueBlock.value;
  const oid = algorithm.valueBlock.value[0].valueBlock.toString();
  const inner = asn1js.fromBER(privateKey.valueBlock.valueHexView);
  if (inner.offset === -1) throw new Error('Invalid private key');
  const value = inner.result;

  const curve = MONTGOMERY[oid] ?? (oid === OID_ED448 ? { name: 'Ed448', length: 57 } : undefined);
  if (curve) {
    const scalar = new Uint8Array(value.valueBlock.valueHexView);
    if (!(value instanceof asn1js.OctetString) || scalar.byteLength !== curve.length) {
      throw new Error(`Invalid ${curve.name} private key`);
    }
    return { oid, key: scalar };
  }

  const params = ML_KEM[oid]
    ? { name: ML_KEM[oid].name, seedLength: 64, keygen: ML_KEM[oid].kem.keygen }
    : ML_DSA[oid] && { name: ML_DSA[oid].name, seedLength: 32, keygen: ML_DSA[oid].dsa.keygen };
  if (!params) throw new Error(`Unsupported private key algorithm ${oid}`);
  const fromSeed = (seed) => {
    if (seed.byteLength !== params.seedLength) throw new Error(`Invalid ${params.name} seed`);
    return params.keygen(seed).secretKey;
  };
  // seed [0] IMPLICIT OCTET STRING | expandedKey OCTET STRING | both SEQUENCE { seed, expandedKey }
  if (value.idBlock.tagClass === 3 && value.idBlock.tagNumber === 0) {
    return { oid, key: fromSeed(new Uint8Array(value.valueBlock.valueHexView)) };
  }
  if (value instanceof asn1js.OctetString) return { oid, key: new Uint8Array(value.valueBlock.valueHexView) };
  if (value instanceof asn1js.Sequence) {
    const [seed, expanded] = value.valueBlock.value;
    const key = fromSeed(new Uint8Array(seed.valueBlock.valueHexView));
    const given = new Uint8Array(expanded.valueBlock.valueHexView);
    if (given.byteLength !== key.byteLength || given.some((b, i) => b !== key[i])) {
      throw new Error(`${params.name} private key: seed and expanded key disagree`);
    }
    return { oid, key };
  }
  throw new Error(`Invalid ${params.name} private key`);
}

/** X25519 / X448: the shared secret with a peer's public key. An all-zero result means a low-order point. */
export function montgomeryAgree(oid, privateKey, peerPublic) {
  const { name, curve, length } = MONTGOMERY[oid];
  if (peerPublic.byteLength !== length) throw new Error(`Invalid ${name} public key`);
  const shared = curve.getSharedSecret(privateKey, peerPublic);
  if (shared.every((b) => b === 0)) throw new Error(`Invalid ${name} public key`);
  return shared;
}

export function montgomeryEphemeral(oid, peerPublic) {
  const { curve } = MONTGOMERY[oid];
  const secret = curve.utils.randomSecretKey();
  return { publicKey: curve.getPublicKey(secret), shared: montgomeryAgree(oid, secret, peerPublic) };
}
