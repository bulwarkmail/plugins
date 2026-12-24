import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { classifyCapabilities, parseCertificateDer } from './certificate-utils.js';
import { pureSignatureAlgorithm } from './signature-algorithms.js';
import { signingEngine } from './crypto-engine.js';
import { OID_ED448, RAW_SIGNERS } from './raw-keys.js';
import { shake256 } from '@noble/hashes/sha3.js';

const OID_SHA512 = '2.16.840.1.101.3.4.2.3';
const OID_SHAKE256_LEN = '2.16.840.1.101.3.4.2.18';

/**
 * Produce an opaque CMS SignedData wrapping the given MIME content.
 * Content type: application/pkcs7-mime; smime-type=signed-data.
 * Ported from lib/smime/smime-sign.ts.
 */
export async function smimeSign(mimeBytes, privateKey, signerCertDer, chainCertsDer = [], encryption) {
  const encap = new pkijs.EncapsulatedContentInfo({ eContentType: '1.2.840.113549.1.7.1' }); // id-data
  // pkijs' constructor wraps eContent in a BER *constructed* OCTET STRING
  // (OCTET STRING inside OCTET STRING). Outlook/CryptoAPI is picky, so assign a
  // plain primitive OCTET STRING, as OpenSSL and Outlook themselves emit.
  encap.eContent = new asn1js.OctetString({ valueHex: copyBytes(mimeBytes) });
  const cmsSigned = newSignedData(
    encap,
    signerCertDer,
    chainCertsDer,
    await contentDigest(mimeBytes, privateKey),
    encryption,
  );

  await sign(cmsSigned, privateKey);

  const cmsBytes = contentInfoDer(cmsSigned);
  return new Blob([cmsBytes], { type: 'application/pkcs7-mime; smime-type=signed-data' });
}

/** Detached CMS SignedData over a CRLF MIME entity. Returns the DER bytes. */
export async function smimeSignDetached(entityBytes, privateKey, signerCertDer, chainCertsDer = [], encryption) {
  const cmsSigned = newSignedData(
    // No eContent = detached.
    new pkijs.EncapsulatedContentInfo({ eContentType: '1.2.840.113549.1.7.1' }),
    signerCertDer,
    chainCertsDer,
    await contentDigest(entityBytes, privateKey),
    encryption,
  );

  await sign(cmsSigned, privateKey, copyBytes(entityBytes));

  return new Uint8Array(contentInfoDer(cmsSigned));
}

// A key from raw-keys.js (Ed448, ML-DSA) is { raw, oid, key }; the rest are CryptoKeys.
const isPure = (key) => key.raw || key.algorithm.name === 'Ed25519';

async function contentDigest(u8, key) {
  // RFC 8419: SHAKE256 with 512-bit output for Ed448, SHA-512 for Ed25519.
  // RFC 9882: SHA-512 for ML-DSA.
  if (key.raw && key.oid === OID_ED448) return shake256(copyBytes(u8), { dkLen: 64 });
  return crypto.subtle.digest(isPure(key) ? 'SHA-512' : 'SHA-256', copyBytes(u8));
}

async function sign(cms, key, detached) {
  if (!isPure(key)) {
    await cms.sign(key, 0, 'SHA-256', detached, signingEngine(key));
    return;
  }
  // Pure signatures over the DER signed attributes (RFC 8419, RFC 9882), parameters absent.
  const si = cms.signerInfos[0];
  si.digestAlgorithm = key.raw && key.oid === OID_ED448
    ? new pkijs.AlgorithmIdentifier({ algorithmId: OID_SHAKE256_LEN, algorithmParams: new asn1js.Integer({ value: 512 }) })
    : new pkijs.AlgorithmIdentifier({ algorithmId: OID_SHA512 });
  cms.digestAlgorithms = [si.digestAlgorithm];
  si.signatureAlgorithm = new pkijs.AlgorithmIdentifier({ algorithmId: key.raw ? key.oid : '1.3.101.112' });
  const attrs = new Uint8Array(si.signedAttrs.toSchema().toBER(false));
  attrs[0] = 0x31;
  if (key.raw && !RAW_SIGNERS[key.oid]) throw new Error('This key cannot sign');
  const signature = key.raw
    ? RAW_SIGNERS[key.oid].sign(attrs, key.key)
    : await crypto.subtle.sign('Ed25519', key, attrs);
  si.signature = new asn1js.OctetString({ valueHex: signature });
}

/** Content ciphers in preference order, followed by key transport. */
function smimeCapabilities() {
  const cap = (oid) => new asn1js.Sequence({ value: [new asn1js.ObjectIdentifier({ value: oid })] });
  return new asn1js.Sequence({
    value: [
      cap('2.16.840.1.101.3.4.1.46'), cap('2.16.840.1.101.3.4.1.6'),
      cap('1.2.840.113549.1.9.16.3.18'), cap('2.16.840.1.101.3.4.1.42'),
      cap('2.16.840.1.101.3.4.1.22'), cap('2.16.840.1.101.3.4.1.2'),
      cap('1.2.840.113549.1.1.7'),
    ],
  });
}

/**
 * `encryption` is the sender's certificate for replies, { certificate, certificateChain }:
 * the signer's own when not given, none when null. It is named in the encryption key
 * preference and sent along only if it can be encrypted to (RFC 8551 §2.5.3).
 */
function newSignedData(encapContentInfo, signerCertDer, chainCertsDer, contentDigest,
  encryption = { certificate: signerCertDer }) {
  const signerCert = parseCertificateDer(signerCertDer);
  let preferred = encryption && parseCertificateDer(encryption.certificate);
  if (preferred && (!classifyCapabilities(preferred).canEncrypt
    || pureSignatureAlgorithm(preferred.subjectPublicKeyInfo.algorithm.algorithmId))) preferred = null;
  const sent = new Map();
  const along = preferred ? [encryption.certificate, ...(encryption.certificateChain || [])] : [];
  for (const der of [signerCertDer, ...chainCertsDer, ...along]) {
    sent.set(new Uint8Array(der).join(), parseCertificateDer(der));
  }

  return new pkijs.SignedData({
    version: 1,
    encapContentInfo,
    signerInfos: [
      new pkijs.SignerInfo({
        version: 1,
        sid: new pkijs.IssuerAndSerialNumber({
          issuer: signerCert.issuer,
          serialNumber: signerCert.serialNumber,
        }),
        // Signed attributes (RFC 5652 §11 / RFC 8551 §2.5). Without them Outlook
        // finds no signing time (shows 01.01.1601) and reports the message as
        // modified.
        signedAttrs: new pkijs.SignedAndUnsignedAttributes({
          type: 0,
          attributes: derSorted([
            new pkijs.Attribute({
              type: '1.2.840.113549.1.9.3', // contentType
              values: [new asn1js.ObjectIdentifier({ value: '1.2.840.113549.1.7.1' })],
            }),
            new pkijs.Attribute({
              type: '1.2.840.113549.1.9.4', // messageDigest
              values: [new asn1js.OctetString({ valueHex: contentDigest })],
            }),
            new pkijs.Attribute({
              type: '1.2.840.113549.1.9.5', // signingTime
              values: [new asn1js.UTCTime({ valueDate: new Date() })],
            }),
            new pkijs.Attribute({
              type: '1.2.840.113549.1.9.15', // smimeCapabilities
              values: [smimeCapabilities()],
            }),
            ...(preferred ? [new pkijs.Attribute({
              type: '1.2.840.113549.1.9.16.2.11', // encryptionKeyPreference, implicit [0]
              values: [new asn1js.Constructed({
                idBlock: { tagClass: 3, tagNumber: 0 },
                value: [preferred.issuer.toSchema(), preferred.serialNumber],
              })],
            })] : []),
          ]),
        }),
      }),
    ],
    certificates: [...sent.values()],
  });
}

/**
 * The signature covers the DER encoding of signedAttrs (RFC 5652 §5.4), and DER
 * sorts a SET OF by the encoded bytes, not by OID. pkijs encodes the attributes
 * in array order, so a verifier that re-encodes them as DER would otherwise
 * hash a different order than the one that was signed.
 */
function derSorted(attributes) {
  const enc = (a) => new Uint8Array(a.toSchema().toBER(false));
  const cmp = (x, y) => {
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
    return x.length - y.length;
  };
  return attributes
    .map((a) => ({ a, der: enc(a) }))
    .sort((p, q) => cmp(p.der, q.der))
    .map((p) => p.a);
}

/**
 * pkijs emits sha256WithRSAEncryption WITHOUT the NULL parameters. RFC 4055 /
 * RFC 5754 require them and Windows CryptoAPI (Outlook) rejects the signature
 * as "possibly modified". Use rsaEncryption + NULL, the form Outlook itself
 * and OpenSSL produce (RFC 5754 §3.2). Other key types (ECDSA) stay untouched.
 */
function fixRsaSignatureAlgorithm(cmsSigned) {
  const si = cmsSigned.signerInfos[0];
  const oid = si.signatureAlgorithm.algorithmId;
  const RSA_WITH_SHA = ['1.2.840.113549.1.1.11', '1.2.840.113549.1.1.12', '1.2.840.113549.1.1.13', '1.2.840.113549.1.1.5'];
  if (RSA_WITH_SHA.includes(oid)) {
    si.signatureAlgorithm = new pkijs.AlgorithmIdentifier({
      algorithmId: '1.2.840.113549.1.1.1', // rsaEncryption
      algorithmParams: new asn1js.Null(),
    });
  }
}

function contentInfoDer(cmsSigned) {
  fixRsaSignatureAlgorithm(cmsSigned);
  const cms = new pkijs.ContentInfo({
    contentType: '1.2.840.113549.1.7.2', // id-signedData
    content: cmsSigned.toSchema(true),
  });
  return cms.toSchema().toBER(false);
}

function copyBytes(u8) {
  return new Uint8Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
}
