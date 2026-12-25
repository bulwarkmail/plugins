/**
 * Verify CMS SignedData (opaque or detached) and extract the signed content.
 * Ported from lib/smime/smime-verify.ts.
 */

import * as pkijs from 'pkijs';
import * as asn1js from 'asn1js';
import { extractCertificateInfo, rdnToString } from './certificate-utils.js';
import { nativeEngine } from './crypto-engine.js';
import { evaluateSigner } from './trust.js';
import { arraysEqual, toArrayBuffer, toHex } from './util.js';

/**
 * Verify a CMS SignedData structure and extract the encapsulated content.
 * `trust` (trust.js makeTrust) decides whether the signer is verified; without it
 * nobody is. `chain` holds the message's other certificates (DER), which a stored signer
 * certificate keeps for building its path again later. `receivedAt` gives the Date the
 * message arrived, or null: asked for a certificate that has expired, which counts when
 * it was valid then.
 * @returns { mimeBytes: Uint8Array, status: SmimeStatus, chain: ArrayBuffer[] }
 */
export async function smimeVerify(cmsBytes, fromHeader, trust, receivedAt) {
  const contentInfo = parseContentInfo(cmsBytes);
  const signedData = extractSignedData(contentInfo);

  const innerContent = extractInnerContent(signedData);
  const status = await verifyStatus(signedData, { signer: 0, checkChain: false }, fromHeader, trust, receivedAt);

  return { mimeBytes: innerContent, status, chain: await otherCertificates(signedData) };
}

/**
 * Verify a detached signature over the signed entity's raw bytes.
 * @returns { mimeBytes: Uint8Array, status: SmimeStatus, chain: ArrayBuffer[] }
 */
export async function smimeVerifyDetached(signatureDer, entityBytes, fromHeader, trust, receivedAt) {
  const signedData = extractSignedData(parseContentInfo(signatureDer));
  // pkijs checks embedded eContent in preference to the data we pass, so a
  // CMS carrying its own content would vouch for that, not the shown part.
  if (signedData.encapContentInfo?.eContent) throw new Error('Detached signature carries its own content');

  // Retry with CRLF line endings in case a relay stripped the CRs.
  let status = await verifyStatus(signedData, { signer: 0, checkChain: false, data: toArrayBuffer(entityBytes) }, fromHeader, trust, receivedAt);
  const canonical = toCrlf(entityBytes);
  // Compare the digest result alone: with an expired certificate signatureValid
  // is false either way, and the LF attempt would report changed content.
  if (!status.cryptoValid && canonical) {
    const retry = await verifyStatus(signedData, { signer: 0, checkChain: false, data: toArrayBuffer(canonical) }, fromHeader, trust, receivedAt);
    if (retry.cryptoValid) status = retry;
  }

  return { mimeBytes: entityBytes, status, chain: await otherCertificates(signedData) };
}

// The DER of the message's certificates other than the signer's.
async function otherCertificates(signedData) {
  const signer = await extractSignerCertificate(signedData);
  return (signedData.certificates || [])
    .filter((c) => c instanceof pkijs.Certificate && c !== signer)
    .map((c) => c.toSchema(true).toBER(false));
}

// When the signer's certificate has to be valid: now, or once it has expired, when the
// message arrived.
async function checkTime(cert, receivedAt) {
  const now = new Date();
  if (!receivedAt || !(now > cert.notAfter.value)) return now;
  const at = await receivedAt();
  return at && !(at < cert.notBefore.value) && !(at > cert.notAfter.value) ? at : now;
}

async function verifyStatus(signedData, verifyParams, fromHeader, trust, receivedAt) {
  const signerCert = await extractSignerCertificate(signedData);
  if (!signerCert) {
    return {
      isSigned: true,
      isEncrypted: false,
      signatureValid: false,
      signatureError: 'Signer certificate not found in CMS structure',
    };
  }

  let signatureValid = false;
  let signatureError;
  let verifyError;

  // pkijs looks the signer's certificate up again in the message, by a looser comparison
  // than extractSignerCertificate (case and spacing of the issuer's name don't count),
  // and takes the first match. With another certificate ahead of the signer's it checked
  // the signature against that one's key, while trust, the From address and the details
  // are read from signerCert. So it is handed the one certificate the verdict is about.
  const messageCertificates = signedData.certificates;
  signedData.certificates = [signerCert];
  try {
    // checkChain:false: this checks the signature and digest against the certificate in
    // the message. Who vouches for that certificate is trust.js's question, answered
    // below, so an unknown issuer reads as "signer not verified", not as a broken signature.
    signatureValid = await signedData.verify(verifyParams, nativeEngine());
  } catch (err) {
    signatureError = err instanceof Error ? err.message : 'Signature verification failed';
    verifyError = signatureError;
  } finally {
    // The path to a trusted issuer is built from all of them.
    signedData.certificates = messageCertificates;
  }

  const certDer = signerCert.toSchema(true).toBER(false);
  const certInfo = await extractCertificateInfo(signerCert, certDer);

  const now = await checkTime(signerCert, receivedAt);
  const notBefore = new Date(certInfo.notBefore);
  const notAfter = new Date(certInfo.notAfter);
  const certExpired = now > notAfter;
  const certNotYetValid = now < notBefore;

  // pkijs returns false (no throw) on a digest mismatch.
  if (!signatureValid && !signatureError) signatureError = 'Signature does not match the message content';
  if (certExpired && !signatureError) signatureError = 'Signer certificate has expired';
  if (certNotYetValid && !signatureError) signatureError = 'Signer certificate is not yet valid';

  // Every address the certificate names (subject and alternative names), in lower case.
  const addresses = [...new Set(certInfo.emailAddresses.map((e) => String(e).toLowerCase()))];
  const signerEmail = addresses[0] ?? '';
  const signerPublicCert = {
    id: `signer-${certInfo.fingerprint}`,
    email: signerEmail,
    emails: addresses,
    certificate: certDer,
    issuer: certInfo.issuer,
    subject: certInfo.subject,
    notBefore: certInfo.notBefore,
    notAfter: certInfo.notAfter,
    fingerprint: certInfo.fingerprint,
    serialNumber: certInfo.serialNumber,
    algorithm: certInfo.algorithm,
    canEncrypt: certInfo.capabilities.canEncrypt,
    source: 'signed-email',
  };

  // A certificate without an address matches no From.
  let signerEmailMatch;
  if (fromHeader) signerEmailMatch = addresses.includes(fromHeader.toLowerCase());

  const issuerDer = new Uint8Array(signerCert.issuer.toSchema().toBER(false));
  const subjectDer = new Uint8Array(signerCert.subject.toSchema().toBER(false));
  const selfSigned = arraysEqual(issuerDer, subjectDer);

  const intact = signatureValid && !certExpired && !certNotYetValid;
  const trusted = intact
    ? await evaluateSigner({ signedData, signerCert, fingerprint: certInfo.fingerprint, addresses, fromEmail: fromHeader, trust, now })
    : { verified: false, reasons: [] };

  return {
    isSigned: true,
    isEncrypted: false,
    signatureValid: intact,
    signatureError,
    signerCert: signerPublicCert,
    signerEmailMatch,
    selfSigned,
    // Only a signer trust.js verified gets the trusted verdict; the rest reads "signer not verified".
    signerVerified: trusted.verified,
    trustedVia: trusted.via,
    trustAnchor: trusted.anchor ? rdnToString(trusted.anchor.subject) : undefined,
    trustReasons: trusted.reasons,
    // The individual checks behind signatureValid, for the details view.
    cryptoValid: signatureValid,
    verifyError,
    certExpired,
    certNotYetValid,
    // Valid when the message arrived, but not any more.
    certExpiredSince: !certExpired && new Date() > notAfter,
    fromEmail: fromHeader || undefined,
  };
}

/** Bare LF → CRLF, or null if there are none. */
function toCrlf(bytes) {
  let bare = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x0a && (i === 0 || bytes[i - 1] !== 0x0d)) bare++;
  }
  if (bare === 0) return null;
  const out = new Uint8Array(bytes.length + bare);
  let j = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x0a && (i === 0 || bytes[i - 1] !== 0x0d)) out[j++] = 0x0d;
    out[j++] = bytes[i];
  }
  return out;
}

// --- Internal helpers ---

function parseContentInfo(der) {
  const asn1 = asn1js.fromBER(der);
  if (asn1.offset === -1) throw new Error('Invalid ASN.1 data - cannot parse CMS structure');
  return new pkijs.ContentInfo({ schema: asn1.result });
}

function extractSignedData(contentInfo) {
  if (contentInfo.contentType !== '1.2.840.113549.1.7.2') {
    throw new Error(`Unexpected CMS content type: ${contentInfo.contentType}`);
  }
  return new pkijs.SignedData({ schema: contentInfo.content });
}

function extractInnerContent(signedData) {
  const eContent = signedData.encapContentInfo?.eContent;
  if (!eContent) {
    throw new Error('No encapsulated content in SignedData (detached signature not supported)');
  }

  // getValue() is what pkijs verifies: the chunks of a constructed string joined, else the
  // bytes as they are, also where they happen to parse as ASN.1 themselves.
  if (eContent instanceof asn1js.OctetString) return new Uint8Array(eContent.getValue());

  throw new Error('Unable to extract content from SignedData');
}

// The bytes of a SignerIdentifier's subjectKeyIdentifier, the [0] alternative, or null.
function subjectKeyIdentifier(sid) {
  if (!sid?.idBlock || sid.idBlock.tagClass !== 3 || sid.idBlock.tagNumber !== 0) return null;
  const block = sid.idBlock.isConstructed ? sid.valueBlock.value?.[0]?.valueBlock : sid.valueBlock;
  return block?.valueHexView ? new Uint8Array(block.valueHexView) : null;
}

/**
 * The certificate the first SignerInfo names: by issuer and serial number, or by subject
 * key identifier (RFC 5652 §5.3; `openssl cms -sign -keyid` writes that).
 * A key identifier is matched the way pkijs matches it when it checks the signature: it
 * is the SHA-1 of the certificate's public key (RFC 5280 §4.2.1.2, method 1).
 */
async function extractSignerCertificate(signedData) {
  if (!signedData.signerInfos?.length || !signedData.certificates?.length) return null;

  const signerInfo = signedData.signerInfos[0];
  const sid = signerInfo.sid;

  if (sid instanceof pkijs.IssuerAndSerialNumber) {
    for (const certItem of signedData.certificates) {
      if (!(certItem instanceof pkijs.Certificate)) continue;
      const cert = certItem;

      const sidSerial = toHex(sid.serialNumber.valueBlock.valueHexView);
      const certSerial = toHex(cert.serialNumber.valueBlock.valueHexView);
      if (sidSerial !== certSerial) continue;

      const sidIssuerDer = new Uint8Array(sid.issuer.toSchema().toBER(false));
      const certIssuerDer = new Uint8Array(cert.issuer.toSchema().toBER(false));
      if (arraysEqual(sidIssuerDer, certIssuerDer)) return cert;
    }
  } else {
    const keyId = subjectKeyIdentifier(sid);
    for (const cert of keyId ? signedData.certificates : []) {
      if (!(cert instanceof pkijs.Certificate)) continue;
      const digest = await crypto.subtle.digest('SHA-1', cert.subjectPublicKeyInfo.subjectPublicKey.valueBlock.valueHexView);
      if (arraysEqual(new Uint8Array(digest), keyId)) return cert;
    }
  }

  if (signedData.certificates.length === 1) {
    const cert = signedData.certificates[0];
    if (cert instanceof pkijs.Certificate) return cert;
  }

  return null;
}
