/**
 * PKCS#12 (.p12/.pfx) import + private-key encryption-at-rest / unlock.
 * Ported from lib/smime/pkcs12-import.ts.
 *
 * Private keys are wrapped with AES-GCM under a PBKDF2(600k, SHA-256) key
 * derived from a user passphrase. Unlocked keys are imported NON-EXTRACTABLE.
 */

import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { generateUUID, toHex } from './util.js';
import { extractCertificateInfo, classifyCapabilities, issuerCapabilities } from './certificate-utils.js';
import { withLinerEngine } from './crypto-engine.js';
import { sealPkcs8 } from './session-keys.js';

const KDF_ITERATIONS = 600_000;
const AES_KEY_LENGTH = 256;

/**
 * The bytes a passphrase may stand for, in the order to try them. PBES2 derives its key from
 * the bytes as they are: UTF-8, or Latin-1 with some older programs. The MAC and the older
 * ciphers use the text, which pkijs and crypto-engine.js read from either.
 */
function passphraseBytes(passphrase) {
  const forms = [new TextEncoder().encode(passphrase).buffer];
  if (/[\x80-\xff]/.test(passphrase) && !/[^\x00-\xff]/.test(passphrase)) {
    forms.push(Uint8Array.from(passphrase, (c) => c.charCodeAt(0)).buffer);
  }
  return forms;
}

const LOCAL_KEY_ID = '1.2.840.113549.1.9.21';

// The localKeyId attribute of a bag as hex, '' without one: programs give a key and its
// certificate the same one.
function localKeyId(safeBag) {
  const value = safeBag.bagAttributes?.find((a) => a.type === LOCAL_KEY_ID)?.values?.[0];
  return value ? toHex(value.valueBlock.valueHexView) : '';
}

/** The certificates ({ cert, der, keyId }) and private keys ({ info, keyId }) in a PKCS#12 file. */
async function readPkcs12(p12Bytes, password) {
  const asn1 = asn1js.fromBER(p12Bytes);
  if (asn1.offset === -1) throw new Error('Invalid PKCS#12 file: ASN.1 parsing failed');

  const pfx = new pkijs.PFX({ schema: asn1.result });

  await withLinerEngine(async () => {
    await pfx.parseInternalValues({ password });
  });

  const certs = [];
  const keys = [];

  if (!pfx.parsedValue?.authenticatedSafe) {
    throw new Error('PKCS#12 file does not contain an authenticated safe');
  }

  const authSafe = pfx.parsedValue.authenticatedSafe;
  const safeContentsParams = authSafe.safeContents.map((ci) =>
    ci.contentType === '1.2.840.113549.1.7.6' ? { password } : {},
  );
  await withLinerEngine(async () => {
    await authSafe.parseInternalValues({ safeContents: safeContentsParams });
  });

  for (const safeContent of authSafe.parsedValue.safeContents) {
    const sc = safeContent.value ?? safeContent.parsedValue;
    if (!sc) continue;

    for (const safeBag of sc.safeBags) {
      switch (safeBag.bagId) {
        case '1.2.840.113549.1.12.10.1.3': { // CertBag
          const certBag = safeBag.bagValue;
          let cert = null;
          let der = null;

          if (certBag.parsedValue instanceof pkijs.Certificate) {
            cert = certBag.parsedValue;
            der = cert.toSchema(true).toBER(false);
          } else if (certBag.certId === '1.2.840.113549.1.9.22.1' && certBag.certValue) {
            const certDerBytes = certBag.certValue.valueBlock.valueHexView;
            const certAsn1 = asn1js.fromBER(certDerBytes);
            if (certAsn1.offset !== -1) {
              cert = new pkijs.Certificate({ schema: certAsn1.result });
              der = new Uint8Array(certDerBytes).buffer;
            }
          }

          if (cert && der && !certs.some((c) => toHex(c.der) === toHex(der))) certs.push({ cert, der, keyId: localKeyId(safeBag) });
          break;
        }
        case '1.2.840.113549.1.12.10.1.1': { // KeyBag (unencrypted)
          keys.push({ info: safeBag.bagValue, keyId: localKeyId(safeBag) });
          break;
        }
        case '1.2.840.113549.1.12.10.1.2': { // PKCS8ShroudedKeyBag (encrypted)
          const shroudedBag = safeBag.bagValue;
          if (!shroudedBag.parsedValue) {
            await withLinerEngine(async () => {
              await shroudedBag.parseInternalValues({ password });
            });
          }
          if (shroudedBag.parsedValue) keys.push({ info: shroudedBag.parsedValue, keyId: localKeyId(safeBag) });
          break;
        }
      }
    }
  }

  return { certs, keys };
}

const RSA = '1.2.840.113549.1.1.1';
const EC = '1.2.840.10045.2.1';
const CURVES = { '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384', '1.3.132.0.35': 'P-521' };

// The public key of a private key ('pkcs8') or a certificate's key ('spki') as text to
// compare, null for a key WebCrypto doesn't read.
async function publicPart(format, der, algorithm) {
  const curve = algorithm.algorithmId === EC && CURVES[algorithm.algorithmParams?.valueBlock?.toString()];
  const params = algorithm.algorithmId === RSA ? { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
    : curve ? { name: 'ECDSA', namedCurve: curve } : null;
  if (!params) return null;
  try {
    const key = await crypto.subtle.importKey(format, der, params, true, [format === 'pkcs8' ? 'sign' : 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', key);
    return jwk.n || jwk.x || null;
  } catch {
    return null;
  }
}

// Whether a key can belong to a certificate by their algorithms: the same one, or both RSA.
function sameKind(info, cert) {
  const [key, spki] = [info.privateKeyAlgorithm.algorithmId, cert.subjectPublicKeyInfo.algorithm.algorithmId];
  return key === spki || (key === RSA && spki.startsWith('1.2.840.113549.1.1.'));
}

/**
 * Each private key with its certificate, as { info, cert, der }: the certificate with the
 * key's public key, wherever it stands in the file. Where the two can't be compared, one for
 * the same algorithm: the one with the key's localKeyId, else the first that is no CA's, else
 * the first.
 */
async function pairKeys({ certs, keys }) {
  for (const c of certs) {
    const spki = c.cert.subjectPublicKeyInfo;
    c.publicPart = await publicPart('spki', spki.toSchema().toBER(false), spki.algorithm);
  }
  const pairs = [];
  for (const { info, keyId } of keys) {
    const own = await publicPart('pkcs8', info.toSchema().toBER(false), info.privateKeyAlgorithm);
    let found = own ? certs.filter((c) => c.publicPart === own) : [];
    if (!found.length) {
      const open = certs.filter((c) => (!own || !c.publicPart) && sameKind(info, c.cert));
      const guess = open.find((c) => keyId && c.keyId === keyId) ?? open.find((c) => !issuerCapabilities(c.cert).isCa) ?? open[0];
      found = guess ? [guess] : [];
    }
    pairs.push(...found.map(({ cert, der }) => ({ info, cert, der })));
  }
  return pairs;
}

/**
 * Parse a PKCS#12 file and produce the encrypted-at-rest key records: one for each private
 * key and certificate that belong together. `keyRecord` and `certInfo` are the first one's.
 */
export async function importPkcs12(p12Bytes, p12Passphrase, storagePassphrase) {
  const [utf8, latin1] = passphraseBytes(p12Passphrase);
  const contents = await readPkcs12(p12Bytes, utf8)
    .catch((err) => (latin1 ? readPkcs12(p12Bytes, latin1).catch(() => { throw err; }) : Promise.reject(err)));
  if (!contents.certs.length) throw new Error('No certificate found in PKCS#12 file');
  if (!contents.keys.length) throw new Error('No private key found in PKCS#12 file');
  const pairs = await pairKeys(contents);
  if (!pairs.length) throw new Error('No certificate fits the private key in the PKCS#12 file');

  const imported = [];
  for (const pair of pairs) {
    const chain = contents.certs.filter((c) => c.der !== pair.der).map((c) => c.der);
    imported.push(await sealedRecord(pair, chain, storagePassphrase));
  }
  return { ...imported[0], keyRecords: imported.map((i) => i.keyRecord) };
}

async function sealedRecord({ info, cert, der }, chain, storagePassphrase) {
  const pkcs8Bytes = info.toSchema().toBER(false);
  const { encrypted, salt, iv } = await encryptPrivateKey(pkcs8Bytes, storagePassphrase);

  const certInfo = await extractCertificateInfo(cert, der);
  const capabilities = classifyCapabilities(cert);
  const email = certInfo.emailAddresses[0] ?? '';

  const keyRecord = {
    id: generateUUID(),
    email: email.toLowerCase(),
    certificate: der,
    certificateChain: chain,
    encryptedPrivateKey: encrypted,
    salt,
    iv,
    kdfIterations: KDF_ITERATIONS,
    issuer: certInfo.issuer,
    subject: certInfo.subject,
    serialNumber: certInfo.serialNumber,
    notBefore: certInfo.notBefore,
    notAfter: certInfo.notAfter,
    fingerprint: certInfo.fingerprint,
    algorithm: certInfo.algorithm,
    capabilities,
  };

  return { keyRecord, certInfo };
}

// ── Private key encryption / decryption ──────────────────────────────

async function deriveWrappingKey(passphrase, salt, iterations) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: AES_KEY_LENGTH },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function encryptPrivateKey(pkcs8Bytes, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(32)).buffer;
  const iv = crypto.getRandomValues(new Uint8Array(12)).buffer;
  const wrappingKey = await deriveWrappingKey(passphrase, salt, KDF_ITERATIONS);
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrappingKey, pkcs8Bytes);
  return { encrypted, salt, iv };
}

function ecdsaCurveFromAlg(alg) {
  if (alg.includes('P256') || alg.includes('P-256')) return 'P-256';
  if (alg.includes('P384') || alg.includes('P-384')) return 'P-384';
  if (alg.includes('P521') || alg.includes('P-521')) return 'P-521';
  return 'P-256';
}

/**
 * Decrypt stored PKCS#8 bytes and import as non-extractable CryptoKeys.
 * RSA keys also get the PKCS#8 bytes sealed for the session, from which the
 * decrypt path builds the RSAES-PKCS1-v1_5 key (session-keys.js).
 * @returns { signingKey, decryptionKey?, sealedPkcs8? }
 */
export async function unlockPrivateKey(record, passphrase) {
  const wrappingKey = await deriveWrappingKey(passphrase, record.salt, record.kdfIterations);

  let pkcs8Bytes;
  try {
    pkcs8Bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv }, wrappingKey, record.encryptedPrivateKey);
  } catch {
    throw new Error('Incorrect passphrase');
  }

  const isEcdsa = record.algorithm.startsWith('ECDSA');
  const signAlg = isEcdsa
    ? { name: 'ECDSA', namedCurve: ecdsaCurveFromAlg(record.algorithm) }
    : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const decryptAlg = isEcdsa
    ? { name: 'ECDH', namedCurve: ecdsaCurveFromAlg(record.algorithm) }
    : { name: 'RSA-OAEP', hash: 'SHA-256' };
  const decryptUsages = isEcdsa ? ['deriveBits'] : ['decrypt'];

  let signingKey;
  try {
    signingKey = await crypto.subtle.importKey('pkcs8', pkcs8Bytes, signAlg, false, ['sign']);
  } catch {
    // Key may only support decryption (key-encipherment-only cert)
    const decryptionKey = await crypto.subtle.importKey('pkcs8', pkcs8Bytes, decryptAlg, false, decryptUsages);
    const sealedPkcs8 = isEcdsa ? undefined : await sealPkcs8(pkcs8Bytes);
    return { signingKey: decryptionKey, decryptionKey, sealedPkcs8 };
  }

  let decryptionKey;
  try {
    decryptionKey = await crypto.subtle.importKey('pkcs8', pkcs8Bytes, decryptAlg, false, decryptUsages);
  } catch { /* signing-only cert */ }

  const sealedPkcs8 = isEcdsa ? undefined : await sealPkcs8(pkcs8Bytes);

  return { signingKey, decryptionKey, sealedPkcs8 };
}
