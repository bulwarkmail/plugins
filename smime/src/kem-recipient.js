/**
 * Post-quantum mail: KEMRecipientInfo (RFC 9629), carried as an OtherRecipientInfo of
 * type id-ori-kem, with ML-KEM (RFC 9936). Stalwart encrypts to an ML-KEM certificate
 * this way, with HKDF-SHA256 and AES key wrap.
 *
 *   KEMRecipientInfo ::= SEQUENCE {
 *     version CMSVersion,  -- 0
 *     rid RecipientIdentifier,
 *     kem KEMAlgorithmIdentifier,
 *     kemct OCTET STRING,
 *     kdf KeyDerivationAlgorithmIdentifier,
 *     kekLength INTEGER (1..65535),
 *     ukm [0] EXPLICIT UserKeyingMaterial OPTIONAL,
 *     wrap KeyEncryptionAlgorithmIdentifier,
 *     encryptedKey EncryptedKey }
 *
 * The key-encryption key is KDF(shared secret, kekLength, DER of
 *   CMSORIforKEMOtherInfo ::= SEQUENCE { wrap, kekLength, ukm [0] EXPLICIT OPTIONAL }).
 */

import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { aeskw } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import { UnsupportedAlgorithmError } from './auth-enveloped.js';
import { ML_KEM } from './raw-keys.js';

export const OID_ORI_KEM = '1.2.840.113549.1.9.16.13.3';

// id-alg-hkdf-with-sha256/384/512 (RFC 8619): no parameters, no salt.
const KDFS = {
  '1.2.840.113549.1.9.16.3.28': sha256,
  '1.2.840.113549.1.9.16.3.29': sha384,
  '1.2.840.113549.1.9.16.3.30': sha512,
};
const WRAP_BYTES = {
  '2.16.840.1.101.3.4.1.5': 16,
  '2.16.840.1.101.3.4.1.25': 24,
  '2.16.840.1.101.3.4.1.45': 32,
};
const OID_AES128_WRAP = '2.16.840.1.101.3.4.1.5';
const OID_AES256_WRAP = '2.16.840.1.101.3.4.1.45';
const OID_HKDF_SHA256 = '1.2.840.113549.1.9.16.3.28';

const isContext = (el, n) => el && el.idBlock.tagClass === 3 && el.idBlock.tagNumber === n;

export function kemRecipient(ri) {
  const other = ri?.value;
  if (!(other instanceof pkijs.OtherRecipientInfo) || other.oriType !== OID_ORI_KEM) return null;
  const fields = other.oriValue instanceof asn1js.Sequence ? other.oriValue.valueBlock.value : [];
  let i = 0;
  if (!(fields[i++] instanceof asn1js.Integer)) throw new Error('Invalid KEMRecipientInfo: no version');
  const ridField = fields[i++];
  const rid = isContext(ridField, 0)
    ? new asn1js.OctetString({ valueHex: ridField.valueBlock.valueHexView })
    : new pkijs.IssuerAndSerialNumber({ schema: ridField });
  const kem = new pkijs.AlgorithmIdentifier({ schema: fields[i++] });
  const kemct = fields[i++];
  if (!(kemct instanceof asn1js.OctetString)) throw new Error('Invalid KEMRecipientInfo: no kemct');
  const kdf = new pkijs.AlgorithmIdentifier({ schema: fields[i++] });
  const kekLength = fields[i++];
  if (!(kekLength instanceof asn1js.Integer)) throw new Error('Invalid KEMRecipientInfo: no kekLength');
  let ukm;
  if (isContext(fields[i], 0)) ukm = fields[i++].valueBlock.value[0];
  const wrapSchema = fields[i++];
  const encryptedKey = fields[i++];
  if (!(encryptedKey instanceof asn1js.OctetString)) throw new Error('Invalid KEMRecipientInfo: no encryptedKey');
  return {
    rid,
    kem: kem.algorithmId,
    kemct: new Uint8Array(kemct.valueBlock.valueHexView),
    kdf: kdf.algorithmId,
    kekLength: kekLength.valueBlock.valueDec,
    ukm,
    wrapSchema,
    wrap: new pkijs.AlgorithmIdentifier({ schema: wrapSchema }).algorithmId,
    encryptedKey: new Uint8Array(encryptedKey.valueBlock.valueHexView),
  };
}

function otherInfo(wrapSchema, kekLength, ukm) {
  return new Uint8Array(new asn1js.Sequence({
    value: [
      wrapSchema,
      new asn1js.Integer({ value: kekLength }),
      ...(ukm ? [new asn1js.Constructed({ idBlock: { tagClass: 3, tagNumber: 0 }, value: [ukm] })] : []),
    ],
  }).toBER(false));
}

/**
 * The content key. `privateKey` is the raw ML-KEM key from session-keys.js, and
 * `certificate` the recipient's: the message's KEM has to be the certificate's.
 */
export function unwrapKem(kemri, privateKey, certificate) {
  const params = ML_KEM[kemri.kem];
  if (!params) throw new UnsupportedAlgorithmError(`KEM ${kemri.kem}`);
  const hash = KDFS[kemri.kdf];
  if (!hash) throw new UnsupportedAlgorithmError(`KEM with key derivation ${kemri.kdf}`);
  const wrapBytes = WRAP_BYTES[kemri.wrap];
  if (!wrapBytes) throw new UnsupportedAlgorithmError(`KEM with key wrap ${kemri.wrap}`);
  // RFC 9629 s3: kekLength must match the wrap algorithm's key.
  if (kemri.kekLength !== wrapBytes) throw new Error('KEMRecipientInfo kekLength does not fit its key wrap');
  if (certificate.subjectPublicKeyInfo.algorithm.algorithmId !== kemri.kem
    || !privateKey?.raw || privateKey.oid !== kemri.kem) {
    throw new Error('No key for this KEM recipient');
  }
  const shared = params.kem.decapsulate(kemri.kemct, privateKey.key);
  const kek = hkdf(hash, shared, undefined, otherInfo(kemri.wrapSchema, kemri.kekLength, kemri.ukm), kemri.kekLength);
  return aeskw(kek).decrypt(kemri.encryptedKey);
}

/**
 * A RecipientInfo for an ML-KEM certificate, as Stalwart and OpenSSL write one: HKDF-SHA256,
 * AES-128 key wrap for ML-KEM-512 and AES-256 for the larger two (RFC 9936 s4).
 */
export function buildKemRecipient(certificate, rid, cek) {
  const kemOid = certificate.subjectPublicKeyInfo.algorithm.algorithmId;
  const params = ML_KEM[kemOid];
  if (!params) throw new Error(`Not an ML-KEM certificate: ${kemOid}`);
  const publicKey = new Uint8Array(certificate.subjectPublicKeyInfo.subjectPublicKey.valueBlock.valueHexView);
  const { cipherText, sharedSecret } = params.kem.encapsulate(publicKey);
  const wrapOid = kemOid === '2.16.840.1.101.3.4.4.1' ? OID_AES128_WRAP : OID_AES256_WRAP;
  const kekLength = WRAP_BYTES[wrapOid];
  const wrapSchema = new pkijs.AlgorithmIdentifier({ algorithmId: wrapOid }).toSchema();
  const kek = hkdf(sha256, sharedSecret, undefined, otherInfo(wrapSchema, kekLength), kekLength);
  const kemri = new asn1js.Sequence({
    value: [
      new asn1js.Integer({ value: 0 }),
      rid.toSchema(),
      new pkijs.AlgorithmIdentifier({ algorithmId: kemOid }).toSchema(),
      new asn1js.OctetString({ valueHex: cipherText }),
      new pkijs.AlgorithmIdentifier({ algorithmId: OID_HKDF_SHA256 }).toSchema(),
      new asn1js.Integer({ value: kekLength }),
      wrapSchema,
      new asn1js.OctetString({ valueHex: aeskw(kek).encrypt(new Uint8Array(cek)) }),
    ],
  });
  return new pkijs.OtherRecipientInfo({ oriType: OID_ORI_KEM, oriValue: kemri });
}
