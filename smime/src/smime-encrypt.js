import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { OID_AUTH_ENVELOPED_DATA } from './auth-enveloped.js';
import { parseCertificateDer } from './certificate-utils.js';
import { getLinerCryptoEngine, withLinerEngine } from './crypto-engine.js';
import { toHex } from './util.js';

const OID_DATA = '1.2.840.113549.1.7.1';
const OID_AES_128_GCM = '2.16.840.1.101.3.4.1.6';
const OID_AES_256_GCM = '2.16.840.1.101.3.4.1.46';
const GCM_TAG_LENGTH = 16;

/**
 * Produce CMS EnvelopedData for the given MIME content.
 * Content type: application/pkcs7-mime; smime-type=enveloped-data.
 * Always includes the sender's cert so the sender can decrypt their Sent mail.
 * Ported from lib/smime/smime-encrypt.ts.
 */
export async function smimeEncrypt(mimeBytes, recipientCertsDer, senderCertDer, useAes128) {
  const allCertDers = deduplicateCerts([...recipientCertsDer, senderCertDer]);
  if (allCertDers.length === 0) throw new Error('No recipient certificates provided');

  const recipientCerts = allCertDers.map((der) => parseCertificateDer(der));
  const cmsEnveloped = new pkijs.EnvelopedData();

  // RFC 8551 s2.7: AES-CBC is the content-encryption baseline for EnvelopedData.
  // An AEAD cipher such as AES-GCM belongs in AuthEnvelopedData (RFC 5083/5084),
  // and a reader that meets its parameter block inside EnvelopedData stops at the
  // cipher before any key is tried.
  const contentEncryptionAlgorithm = useAes128
    ? { name: 'AES-CBC', length: 128 }
    : { name: 'AES-CBC', length: 256 };

  await withLinerEngine(async () => {
    const engine = getLinerCryptoEngine();
    await encryptForRecipients(cmsEnveloped, recipientCerts, contentEncryptionAlgorithm, arrayBuffer(mimeBytes), engine);
  });

  const cms = new pkijs.ContentInfo({
    contentType: '1.2.840.113549.1.7.3', // id-envelopedData
    content: cmsEnveloped.toSchema(),
  });

  const cmsBytes = cms.toSchema().toBER(false);
  return new Blob([cmsBytes], { type: 'application/pkcs7-mime; smime-type=enveloped-data' });
}

/**
 * Produce CMS AuthEnvelopedData (RFC 5083) with AES-GCM (RFC 5084): a 12-byte nonce and
 * a 16-byte tag. For what the plugin keeps for itself (drafts), where opening it has to
 * show that nobody changed it on the server. OpenSSL's `cms -decrypt` opens it too.
 *
 * pkijs has no AuthEnvelopedData, but the RecipientInfos are the ones EnvelopedData has.
 * So pkijs's EnvelopedData wraps the content key generated here for every recipient
 * (it encrypts an empty content with it, which is dropped), and the content is sealed here.
 */
export async function smimeAuthEncrypt(contentBytes, recipientCertsDer, useAes128) {
  const allCertDers = deduplicateCerts(recipientCertsDer);
  if (allCertDers.length === 0) throw new Error('No recipient certificates provided');

  const recipientCerts = allCertDers.map((der) => parseCertificateDer(der));
  const cmsEnveloped = new pkijs.EnvelopedData();
  const contentEncryptionAlgorithm = { name: 'AES-GCM', length: useAes128 ? 128 : 256 };
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  let sealed;

  await withLinerEngine(async () => {
    const engine = getLinerCryptoEngine();
    const contentKey = await engine.generateKey(contentEncryptionAlgorithm, true, ['encrypt']);
    sealed = new Uint8Array(await engine.encrypt(
      { name: 'AES-GCM', iv: nonce, tagLength: GCM_TAG_LENGTH * 8 },
      contentKey,
      arrayBuffer(contentBytes),
    ));
    // The key agreement for an EC recipient generates an ECDH key through the same call.
    const keyEngine = Object.create(engine, {
      generateKey: {
        value: (algorithm, ...rest) => (algorithm?.name === 'AES-GCM' ? Promise.resolve(contentKey) : engine.generateKey(algorithm, ...rest)),
      },
    });
    await encryptForRecipients(cmsEnveloped, recipientCerts, contentEncryptionAlgorithm, new ArrayBuffer(0), keyEngine);
  });

  const encryptedContentInfo = new pkijs.EncryptedContentInfo({
    contentType: OID_DATA,
    contentEncryptionAlgorithm: new pkijs.AlgorithmIdentifier({
      algorithmId: useAes128 ? OID_AES_128_GCM : OID_AES_256_GCM,
      // GCMParameters ::= SEQUENCE { aes-nonce OCTET STRING, aes-ICVlen INTEGER DEFAULT 12 }
      algorithmParams: new asn1js.Sequence({
        value: [new asn1js.OctetString({ valueHex: nonce }), new asn1js.Integer({ value: GCM_TAG_LENGTH })],
      }),
    }),
    encryptedContent: new asn1js.OctetString({ valueHex: sealed.slice(0, -GCM_TAG_LENGTH) }),
    disableSplit: true,
  });

  // AuthEnvelopedData ::= SEQUENCE { version 0, recipientInfos, authEncryptedContentInfo,
  // mac }; no authAttrs, so GCM authenticates no additional data.
  const authEnveloped = new asn1js.Sequence({
    value: [
      new asn1js.Integer({ value: 0 }),
      new asn1js.Set({ value: cmsEnveloped.recipientInfos.map((info) => info.toSchema()) }),
      encryptedContentInfo.toSchema(),
      new asn1js.OctetString({ valueHex: sealed.slice(-GCM_TAG_LENGTH) }),
    ],
  });

  const cms = new pkijs.ContentInfo({ contentType: OID_AUTH_ENVELOPED_DATA, content: authEnveloped });
  return new Blob([cms.toSchema().toBER(false)], { type: 'application/pkcs7-mime; smime-type=authenticated-enveloped-data' });
}

// Native WebCrypto has no RSAES-PKCS1-v1_5, so both steps run on the liner
// engine, which hands everything else to native WebCrypto. useOAEP: false picks
// RSAES-PKCS1-v1_5 for an RSA certificate; pkijs picks OAEP otherwise, which
// far fewer clients accept (RFC 8551 s2.3). pkijs takes the recipient type from
// the certificate: key transport for RSA, ECDH key agreement for EC.
async function encryptForRecipients(cmsEnveloped, recipientCerts, contentEncryptionAlgorithm, content, engine) {
  for (const cert of recipientCerts) {
    cmsEnveloped.addRecipientByCertificate(cert, { useOAEP: false }, undefined, engine);
  }
  await cmsEnveloped.encrypt(contentEncryptionAlgorithm, content, engine);

  // pkijs swallows a failed key transport and leaves that recipient's key empty,
  // which would send mail that recipient can never open.
  for (const { variant, value } of cmsEnveloped.recipientInfos) {
    if (variant === 1 && value.encryptedKey.valueBlock.valueHexView.byteLength === 0) {
      throw new Error('Could not encrypt the message key for every recipient');
    }
  }
}

function arrayBuffer(bytes) {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function deduplicateCerts(certs) {
  const seen = new Set();
  const result = [];
  for (const cert of certs) {
    const key = toHex(cert);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(cert);
    }
  }
  return result;
}
