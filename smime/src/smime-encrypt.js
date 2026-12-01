import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { parseCertificateDer } from './certificate-utils.js';
import { getLinerCrypto } from './crypto-engine.js';
import { buildEcKari, buildMontgomeryKari } from './key-agree.js';
import { buildKemRecipient } from './kem-recipient.js';
import { MONTGOMERY, ML_KEM } from './raw-keys.js';
import { toHex } from './util.js';

const OID_DATA = '1.2.840.113549.1.7.1';
const OID_ENVELOPED_DATA = '1.2.840.113549.1.7.3';
const OID_AUTH_ENVELOPED_DATA = '1.2.840.113549.1.9.16.1.23';
const OID_RSA_ENCRYPTION = '1.2.840.113549.1.1.1';
const OID_RSAES_OAEP = '1.2.840.113549.1.1.7';
const OID_EC_PUBLIC_KEY = '1.2.840.10045.2.1';
const OID_MGF1 = '1.2.840.113549.1.1.8';
const OAEP_HASHES = {
  '1.3.14.3.2.26': 'SHA-1',
  '2.16.840.1.101.3.4.2.1': 'SHA-256',
  '2.16.840.1.101.3.4.2.2': 'SHA-384',
  '2.16.840.1.101.3.4.2.3': 'SHA-512',
};
const GCM_CAPABILITIES = new Set(['2.16.840.1.101.3.4.1.6', '2.16.840.1.101.3.4.1.26', '2.16.840.1.101.3.4.1.46']);
const OID_SMIME_CAPABILITIES = '1.2.840.113549.1.9.15';

const CONTENT = {
  'cbc-128': { oid: '2.16.840.1.101.3.4.1.2', bytes: 16 },
  'cbc-256': { oid: '2.16.840.1.101.3.4.1.42', bytes: 32 },
  'gcm-128': { oid: '2.16.840.1.101.3.4.1.6', bytes: 16 },
  'gcm-256': { oid: '2.16.840.1.101.3.4.1.46', bytes: 32 },
};

/**
 * CMS for the given MIME content, to every recipient and the sender (for their Sent
 * copy). `recipients` holds certificate DERs, or { certificate, smimeCapabilities } with
 * the capability OIDs the recipient advertised in a signed message (RFC 8551 s2.5.2).
 *
 * When every certificate, the sender's too (other clients of the sender's open the Sent
 * copy), is known to read AES-GCM (its signed mail or the certificate's SMIMECapabilities
 * extension, RFC 4262, says so) the content goes into AuthEnvelopedData
 * with AES-GCM (RFC 5083/5084), which an attacker can't reshape (EFAIL). Otherwise it's
 * EnvelopedData with AES-CBC, which every S/MIME client reads (RFC 8551 s2.7). Stalwart
 * makes the same choice.
 *
 * The content key goes to each certificate the way its key calls for: RSA key transport
 * (RSAES-PKCS1-v1_5, which every client reads, or RSAES-OAEP when the certificate's key is
 * an OAEP key, RFC 4055, or the recipient advertised OAEP in authenticated mode), ECDH on
 * the NIST curves (RFC 5753), X25519 / X448 (RFC 8418), ML-KEM (RFC 9629, RFC 9936).
 *
 * @returns Blob of the DER ContentInfo, with its smime-type parameter as `smimeType`
 */
export async function smimeEncrypt(mimeBytes, recipients, senderCertDer, useAes128) {
  const entries = deduplicate([
    ...recipients.map((r) => (r instanceof ArrayBuffer || ArrayBuffer.isView(r) ? { certificate: r } : r)),
    { certificate: senderCertDer },
  ].filter((e) => e.certificate));
  if (entries.length === 0) throw new Error('No recipient certificates provided');

  const parsed = entries.map((e) => ({ ...e, cert: parseCertificateDer(e.certificate) }));
  const authenticated = parsed.every(advertisesGcm);
  const content = CONTENT[`${authenticated ? 'gcm' : 'cbc'}-${useAes128 ? 128 : 256}`];

  const cek = crypto.getRandomValues(new Uint8Array(content.bytes));
  const recipientInfos = [];
  for (const entry of parsed) {
    recipientInfos.push(await recipientInfo(entry, cek, authenticated));
  }

  const { algorithm, ciphertext, mac } = await encryptContent(content, cek, mimeBytes);
  const encryptedContentInfo = new asn1js.Sequence({
    value: [
      new asn1js.ObjectIdentifier({ value: OID_DATA }),
      algorithm,
      new asn1js.Primitive({ idBlock: { tagClass: 3, tagNumber: 0 }, valueHex: ciphertext }),
    ],
  });
  const recipientSet = new asn1js.Set({ value: recipientInfos.map((ri) => ri.schema) });

  let contentType;
  let body;
  if (authenticated) {
    // RFC 5083: version 0, whatever the recipients.
    contentType = OID_AUTH_ENVELOPED_DATA;
    body = [new asn1js.Integer({ value: 0 }), recipientSet, encryptedContentInfo, new asn1js.OctetString({ valueHex: mac })];
  } else {
    contentType = OID_ENVELOPED_DATA;
    body = [new asn1js.Integer({ value: envelopedVersion(recipientInfos) }), recipientSet, encryptedContentInfo];
  }
  const der = new asn1js.Sequence({
    value: [
      new asn1js.ObjectIdentifier({ value: contentType }),
      new asn1js.Constructed({ idBlock: { tagClass: 3, tagNumber: 0 }, value: [new asn1js.Sequence({ value: body })] }),
    ],
  }).toBER(false);
  const smimeType = authenticated ? 'authEnveloped-data' : 'enveloped-data';
  // Blob lowercases its type, and RFC 8551 s3.2.2 spells the parameter authEnveloped-data.
  return Object.assign(new Blob([der], { type: `application/pkcs7-mime; smime-type=${smimeType}` }), { smimeType });
}

// RFC 5652 s6.1: 3 with an OtherRecipientInfo (KEM), 2 with any RecipientInfo of a
// version other than 0 (key agreement is version 3), else 0.
function envelopedVersion(recipientInfos) {
  if (recipientInfos.some((ri) => ri.kind === 'ori')) return 3;
  if (recipientInfos.some((ri) => ri.kind === 'kari')) return 2;
  return 0;
}

function advertisesGcm({ smimeCapabilities, cert }) {
  const listed = smimeCapabilities?.length ? smimeCapabilities : certificateCapabilities(cert);
  return listed.some((oid) => GCM_CAPABILITIES.has(oid));
}

// SMIMECapabilities as a certificate extension (RFC 4262): a SEQUENCE OF SMIMECapability.
function certificateCapabilities(cert) {
  const ext = cert.extensions?.find((e) => e.extnID === OID_SMIME_CAPABILITIES);
  if (!ext) return [];
  try {
    const asn1 = asn1js.fromBER(ext.extnValue.valueBlock.valueHexView);
    return asn1.result.valueBlock.value.map((cap) => cap.valueBlock.value[0].valueBlock.toString());
  } catch {
    return [];
  }
}

function issuerAndSerial(cert) {
  return new pkijs.IssuerAndSerialNumber({ issuer: cert.issuer, serialNumber: cert.serialNumber });
}

async function recipientInfo(entry, cek, authenticated) {
  const { cert } = entry;
  const keyOid = cert.subjectPublicKeyInfo.algorithm.algorithmId;
  const rid = issuerAndSerial(cert);

  if (keyOid === OID_RSA_ENCRYPTION || keyOid === OID_RSAES_OAEP) {
    const oaepHash = keyOid === OID_RSAES_OAEP
      ? certificateOaepHash(cert)
      : authenticated && (entry.smimeCapabilities || certificateCapabilities(cert)).includes(OID_RSAES_OAEP) ? 'SHA-256' : null;
    const ktri = new pkijs.KeyTransRecipientInfo({
      version: 0,
      rid,
      keyEncryptionAlgorithm: oaepHash
        ? oaepAlgorithm(oaepHash)
        : new pkijs.AlgorithmIdentifier({ algorithmId: OID_RSA_ENCRYPTION, algorithmParams: new asn1js.Null() }),
      encryptedKey: new asn1js.OctetString({ valueHex: await rsaEncrypt(cert, cek, oaepHash) }),
    });
    return { kind: 'ktri', schema: ktri.toSchema() };
  }
  if (keyOid === OID_EC_PUBLIC_KEY) {
    return { kind: 'kari', schema: taggedKari(await buildEcKari(cert, rid, cek)) };
  }
  if (MONTGOMERY[keyOid]) {
    const point = new Uint8Array(cert.subjectPublicKeyInfo.subjectPublicKey.valueBlock.valueHexView);
    return { kind: 'kari', schema: taggedKari(buildMontgomeryKari(keyOid, point, rid, cek)) };
  }
  if (ML_KEM[keyOid]) {
    const ori = buildKemRecipient(cert, rid, cek);
    // RecipientInfo ori [4] IMPLICIT OtherRecipientInfo.
    return {
      kind: 'ori',
      schema: new asn1js.Constructed({
        idBlock: { tagClass: 3, tagNumber: 4 },
        value: [new asn1js.ObjectIdentifier({ value: ori.oriType }), ori.oriValue],
      }),
    };
  }
  throw new Error(`Can't encrypt to a certificate with key algorithm ${keyOid}`);
}

// RecipientInfo kari [1] IMPLICIT KeyAgreeRecipientInfo.
function taggedKari(kari) {
  return new pkijs.RecipientInfo({ variant: 2, value: kari }).toSchema();
}

// RSAES-OAEP with one hash for the digest and MGF1, no label (RFC 4055 s4.1). SHA-1 is
// the default, written as empty parameters.
function oaepAlgorithm(hash) {
  const hashOid = Object.keys(OAEP_HASHES).find((oid) => OAEP_HASHES[oid] === hash);
  if (hash === 'SHA-1') return new pkijs.AlgorithmIdentifier({ algorithmId: OID_RSAES_OAEP, algorithmParams: new asn1js.Sequence() });
  const digest = new pkijs.AlgorithmIdentifier({ algorithmId: hashOid });
  return new pkijs.AlgorithmIdentifier({
    algorithmId: OID_RSAES_OAEP,
    algorithmParams: new asn1js.Sequence({
      value: [
        new asn1js.Constructed({ idBlock: { tagClass: 3, tagNumber: 0 }, value: [digest.toSchema()] }),
        new asn1js.Constructed({
          idBlock: { tagClass: 3, tagNumber: 1 },
          value: [new pkijs.AlgorithmIdentifier({ algorithmId: OID_MGF1, algorithmParams: digest.toSchema() }).toSchema()],
        }),
      ],
    }),
  });
}

// RFC 4055 s1.2: a certificate whose key is id-RSAES-OAEP with parameters may only be
// used with those. One hash for both, as WebCrypto needs; absent fields mean SHA-1.
function certificateOaepHash(cert) {
  const params = cert.subjectPublicKeyInfo.algorithm.algorithmParams;
  const fields = params instanceof asn1js.Sequence ? params.valueBlock.value : [];
  let hash = 'SHA-1';
  let mgfHash = 'SHA-1';
  for (const field of fields) {
    const alg = new pkijs.AlgorithmIdentifier({ schema: field.valueBlock.value[0] });
    if (field.idBlock.tagNumber === 0) hash = OAEP_HASHES[alg.algorithmId];
    if (field.idBlock.tagNumber === 1) mgfHash = OAEP_HASHES[new pkijs.AlgorithmIdentifier({ schema: alg.algorithmParams }).algorithmId];
    if (field.idBlock.tagNumber === 2) throw new Error('Can\'t encrypt to an RSA-OAEP key bound to a label');
  }
  if (!hash || hash !== mgfHash) throw new Error('Can\'t encrypt to this RSA-OAEP key: unsupported hash');
  return hash;
}

// Native WebCrypto has no RSAES-PKCS1-v1_5, so that runs on webcrypto-liner.
async function rsaEncrypt(cert, cek, oaepHash) {
  const spki = new pkijs.PublicKeyInfo({
    algorithm: new pkijs.AlgorithmIdentifier({ algorithmId: OID_RSA_ENCRYPTION, algorithmParams: new asn1js.Null() }),
    subjectPublicKey: cert.subjectPublicKeyInfo.subjectPublicKey,
  }).toSchema().toBER(false);
  if (oaepHash) {
    const key = await crypto.subtle.importKey('spki', spki, { name: 'RSA-OAEP', hash: oaepHash }, false, ['encrypt']);
    return crypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, cek);
  }
  const liner = getLinerCrypto();
  const key = await liner.subtle.importKey('spki', spki, { name: 'RSAES-PKCS1-v1_5' }, true, ['encrypt']);
  return liner.subtle.encrypt({ name: 'RSAES-PKCS1-v1_5' }, key, cek);
}

async function encryptContent(content, cek, mimeBytes) {
  const plaintext = new Uint8Array(mimeBytes);
  if (content.oid === CONTENT['gcm-128'].oid || content.oid === CONTENT['gcm-256'].oid) {
    // GCMParameters (RFC 5084): a 12-byte nonce and a 16-byte tag.
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const key = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, key, plaintext));
    return {
      algorithm: new pkijs.AlgorithmIdentifier({
        algorithmId: content.oid,
        algorithmParams: new asn1js.Sequence({
          value: [new asn1js.OctetString({ valueHex: nonce }), new asn1js.Integer({ value: 16 })],
        }),
      }).toSchema(),
      ciphertext: sealed.slice(0, -16),
      mac: sealed.slice(-16),
    };
  }
  const iv = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', cek, { name: 'AES-CBC' }, false, ['encrypt']);
  return {
    algorithm: new pkijs.AlgorithmIdentifier({ algorithmId: content.oid, algorithmParams: new asn1js.OctetString({ valueHex: iv }) }).toSchema(),
    ciphertext: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, key, plaintext)),
  };
}

function deduplicate(entries) {
  const seen = new Map();
  for (const entry of entries) {
    const key = toHex(entry.certificate);
    const before = seen.get(key);
    if (!before) seen.set(key, entry);
  }
  return [...seen.values()];
}
