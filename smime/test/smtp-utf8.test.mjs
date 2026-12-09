import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import * as asn1js from 'asn1js';
import { certificateAddresses, extractCertificateInfo, parseCertificatePemOrDer, computeFingerprint } from '../src/certificate-utils.js';
import { smimeVerify } from '../src/smime-verify.js';
import { makeTrust } from '../src/trust.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const EMAIL = 'δοκιμή@example.com';

it('extracts SmtpUTF8Mailbox from an OpenSSL certificate, including the unparsed SAN path', async () => {
  const cert = parseCertificatePemOrDer(fixture('smtp-utf8.pem').toString());
  const der = cert.toSchema(true).toBER(false);
  expect(certificateAddresses(cert)).toEqual([EMAIL]);
  expect((await extractCertificateInfo(cert, der)).emailAddresses).toEqual([EMAIL]);
  const san = cert.extensions.find((e) => e.extnID === '2.5.29.17');
  cert.extensions = [{ extnID: san.extnID, extnValue: san.extnValue }];
  expect(certificateAddresses(cert)).toEqual([EMAIL]);
});

it('matches the From address against SmtpUTF8Mailbox', async () => {
  const cert = parseCertificatePemOrDer(fixture('smtp-utf8.pem').toString());
  const trust = makeTrust({ pinned: [await computeFingerprint(cert.toSchema(true).toBER(false))] });
  const cms = fixture('smtp-utf8.der');
  expect((await smimeVerify(cms, EMAIL, trust)).status.signerVerified).toBe(true);
  expect((await smimeVerify(cms, 'other@example.com', trust)).status.trustReasons).toEqual(['from']);
});

it('does not read an unrelated otherName as a mailbox', () => {
  const cert = parseCertificatePemOrDer(fixture('smtp-utf8.pem').toString());
  const san = cert.extensions.find((e) => e.extnID === '2.5.29.17');
  const schema = asn1js.fromBER(san.extnValue.valueBlock.valueHexView).result;
  schema.valueBlock.value[0].valueBlock.value[0] = new asn1js.ObjectIdentifier({ value: '1.2.3.4' });
  cert.extensions = [{ extnID: san.extnID, extnValue: new asn1js.OctetString({ valueHex: schema.toBER(false) }) }];
  expect(certificateAddresses(cert)).toEqual([]);
});
