// Recipient hints are read only from the attributes covered by a valid signature.
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { extractCertificateInfo } from './certificate-utils.js';
import { arraysEqual } from './util.js';
import { pureSignatureAlgorithm } from './signature-algorithms.js';

export async function publicCertificate(cert) {
  const der = cert.toSchema(true).toBER(false);
  const info = await extractCertificateInfo(cert, der);
  const emails = [...new Set(info.emailAddresses.map((e) => String(e).toLowerCase()))];
  return {
    id: `signer-${info.fingerprint}`, email: emails[0] ?? '', emails, certificate: der,
    issuer: info.issuer, subject: info.subject, notBefore: info.notBefore, notAfter: info.notAfter,
    fingerprint: info.fingerprint, serialNumber: info.serialNumber, algorithm: info.algorithm,
    canEncrypt: info.capabilities.canEncrypt && !pureSignatureAlgorithm(cert.subjectPublicKeyInfo.algorithm.algorithmId),
    source: 'signed-email',
  };
}

function preferenceMatches(value, cert, microsoft) {
  if (!value) return false;
  const tag = value.idBlock;
  if ((microsoft && value instanceof asn1js.Sequence) || (!microsoft && tag.tagClass === 3 && tag.tagNumber === 0)) {
    const parts = value.valueBlock.value;
    if (parts?.length !== 2 || !(parts[0] instanceof asn1js.Sequence) || !(parts[1] instanceof asn1js.Integer)) return false;
    return arraysEqual(new Uint8Array(parts[0].toBER(false)), new Uint8Array(cert.issuer.toSchema().toBER(false)))
      && parts[1].isEqual(cert.serialNumber);
  }
  if (microsoft || tag.tagClass !== 3) return false;
  const ski = cert.extensions?.find((e) => e.extnID === '2.5.29.14')?.parsedValue;
  if (!(ski instanceof asn1js.OctetString)) return false;
  // RecipientKeyIdentifier is implicitly tagged and starts with an OCTET STRING.
  const keyId = tag.tagNumber === 1 && tag.isConstructed
    ? value.valueBlock.value?.[0] : value;
  if (tag.tagNumber !== 1 && tag.tagNumber !== 2) return false;
  if (tag.tagNumber === 1 && !(keyId instanceof asn1js.OctetString)) return false;
  if (tag.tagNumber === 2 && tag.isConstructed) return false;
  return arraysEqual(keyId.valueBlock.valueHexView, ski.valueBlock.valueHexView);
}

/** `accepts(cert, info)` says whether a preferred certificate other than the signer's may be used. */
export async function recipientHints(signedData, signer, accepts) {
  const attrs = signedData.signerInfos[0].signedAttrs?.attributes || [];
  const single = (oid) => {
    const matching = attrs.filter((a) => a.type === oid);
    return matching.length === 1 && matching[0].values.length === 1 ? matching[0].values[0] : undefined;
  };
  const caps = single('1.2.840.113549.1.9.15');
  const smimeCapabilities = caps instanceof asn1js.Sequence
    ? caps.valueBlock.value.filter((c) => c instanceof asn1js.Sequence && c.valueBlock.value[0] instanceof asn1js.ObjectIdentifier)
      .map((c) => c.valueBlock.value[0].valueBlock.toString())
    : [];
  const standard = single('1.2.840.113549.1.9.16.2.11');
  const ms = single('1.3.6.1.4.1.311.16.4');
  const preference = standard || ms;
  for (const cert of preference ? signedData.certificates || [] : []) {
    if (!(cert instanceof pkijs.Certificate) || !preferenceMatches(preference, cert, !standard)) continue;
    const selected = await publicCertificate(cert);
    if (selected.canEncrypt && (selected.fingerprint === signer.fingerprint || await accepts(cert, selected))) {
      return { smimeCapabilities, encryptionCert: selected };
    }
  }
  return { smimeCapabilities, encryptionCert: signer };
}
