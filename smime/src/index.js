/**
 * S/MIME — privileged (same-origin) webmail plugin.
 *
 * Replaces the former native S/MIME pipeline with a sandboxed plugin that
 * runs all cryptography locally (bundled pkijs/asn1js/webcrypto-liner):
 *
 *   • onComposeSend   (intercept)  → build MIME, sign/encrypt, api.jmap.sendRaw
 *   • onRenderEmailBody (transform) → api.jmap.fetchBlob, decrypt/verify, replace body
 *   • onBeforeDraftAutoSave / onBeforeEditDraft → drafts encrypted to the user's own
 *                                     certificate (drafts.js)
 *   • composer Options menu         → per-message Sign / Encrypt check items
 *                                     (api.ui.setActions, src/compose-actions.js)
 *   • email-banner slot             → signature / encryption status
 *   • settings-section slot         → key import, unlock/lock, recipient certs
 *
 * Private keys are imported from PKCS#12, AES-GCM-wrapped under PBKDF2(600k),
 * and unlocked into NON-EXTRACTABLE WebCrypto keys held in a same-origin
 * IndexedDB session store shared between the background and slot iframes
 * (see session-keys.js for the RSA PKCS#1 v1.5 key). In the desktop app, keys
 * in the OS's store work too and stay there (os-keys.js).
 */

const host = require('@plugin-host');

import {
  buildMimeMessage, buildMimeEntity, wrapCmsAsSmimeMessage, wrapDetachedSignedMessage, base64Encode, parseAddress, newMessageId,
} from './mime-builder.js';
import { smimeSign, smimeSignDetached } from './smime-sign.js';
import { smimeEncrypt, smimeAuthEncrypt } from './smime-encrypt.js';
import { smimeVerify, smimeVerifyDetached } from './smime-verify.js';
import {
  smimeDecrypt, findDecryptionCandidates, normalizeCmsBytes, isSignedData, SmimeKeyLockedError, SmimeNoKeyError,
} from './smime-decrypt.js';
import {
  detectSmime, serverReadsSignedWhole, serverReadsPkcs7Mime, serverPartIsEntity, serverPartIsMessage,
} from './smime-detect.js';
import { parseMime, extractDetachedSigned, opaqueBody, entityContentType } from './mime-parse.js';
import { importPkcs12, unlockPrivateKey } from './pkcs12.js';
import {
  parseCertificatePemOrDer, parseCertificateDer, extractCertificateInfo, computeFingerprint, issuerCapabilities,
  pemCertificates, classifyCapabilities, rdnToString, certificateAddresses,
} from './certificate-utils.js';
import { makeTrust, vouchedFor, weakKey } from './trust.js';
import { generateUUID, toHex } from './util.js';
import { rawSendOptions } from './send-options.js';
import { planCopies, newProgress, nothingSent, sendCopies, stillOpen } from './bcc-copies.js';
import { makeUi, fmtDate } from './ui.js';
import { guessFromHeaders, noticesFor } from './notices.js';
import { errorMessage, localeOf, translator } from './i18n.js';
import {
  INTENT_KEY, publishComposeActions, handleComposeAction, intentFor, forgetComposer, hasChoice, tickEncrypt,
} from './compose-actions.js';
import {
  saveKeyRecord, listKeyRecords, deleteKeyRecord,
  savePublicCert, listPublicCerts, deletePublicCert,
  saveSessionKeys, getSessionKeys, deleteSessionKeys, clearSessionKeys, markSessionKeysUsed, lockIdleSessionKeys,
  saveTrusted, listTrusted, deleteTrusted, getChoice, saveChoice, setAccountResolver, getCertificateAnswer, saveCertificateAnswer, forgetCertificateAnswers,
} from './key-storage.js';
import { unlockedDecryptMaps, forgetRebuiltKeys } from './session-keys.js';
import { certValidNow, createOsKeys, keystoreCode, keystoreStops, senderKeys } from './os-keys.js';
import {
  PART_TYPE, draftContent, sealedDraft, draftCms, draftNote, parseDraftContent, openedDraft, armoredCms, holdsSealedDraft,
  writtenBeside,
} from './drafts.js';

const t = translator(host);
const osKeys = createOsKeys(host);

// ─── The open account (key-storage.js scopes the stores by it) ────────

// The host's id for the active account (user and server host) together with the
// server's address, from api.user.getAccounts (permission account:read, webmail 1.15.0
// and later). Without an answer the stores stay shared (key-storage.js). Asked again
// after a second, and after an account switch.
const ACCOUNT_MS = 1000;
let accountCache = null;

async function activeAccount() {
  if (accountCache && Date.now() - accountCache.at < ACCOUNT_MS) return accountCache.promise;
  const promise = (async () => {
    if (typeof host.user?.getAccounts !== 'function') return null;
    const accounts = await host.user.getAccounts();
    const active = Array.isArray(accounts) ? accounts.find((a) => a && a.isActive) : null;
    return active && active.id ? `${active.id} ${active.serverUrl || ''}`.trim() : null;
  })().catch(() => null);
  accountCache = { at: Date.now(), promise };
  return promise;
}

function forgetAccount() {
  accountCache = null;
}

setAccountResolver(activeAccount);

// ─── Shared preferences (api.storage; shared across iframes) ──────────

const PREFS_KEY = 'prefs.v1';
const VERIFY_PREFIX = 'verify:';
// Set by the banner before it asks for a render that has to run afresh: see shareRender.
const FRESH_PREFIX = 'fresh:';

const DEFAULT_PREFS = { defaultSign: false, defaultEncrypt: false };

async function getPrefs() {
  try {
    const p = await host.storage.get(PREFS_KEY);
    return { ...DEFAULT_PREFS, ...(p || {}) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}
async function setPrefs(next) {
  await host.storage.set(PREFS_KEY, next);
}

function settings() {
  return host.plugin?.settings || {};
}
function useAes128() {
  return settings().encryptionStrength === 'aes-128';
}
function useDetachedSignature() {
  // Also detached for installs that predate the setting.
  return settings().signatureFormat !== 'opaque';
}

// ─── Trust (trust.js) ─────────────────────────────────────────────────

// The admin's trusted issuers: PEM text in the plugin's admin setting `trustedIssuers`,
// read with api.config.get (the admin's settings that aren't secrets, webmail 1.15.0 and
// later). Read again after a few minutes, not for every message.
const ADMIN_ISSUERS_MS = 5 * 60_000;
let adminIssuerCache = null;

async function adminIssuers() {
  if (adminIssuerCache && Date.now() - adminIssuerCache.at < ADMIN_ISSUERS_MS) return adminIssuerCache.ders;
  let config;
  try {
    config = typeof host.config?.get === 'function' ? await host.config.get() : null;
  } catch (err) {
    // No answer is no change: the issuers read last stay, and the next message asks again.
    // With none read yet, nobody is trusted because of them.
    host.log.warn('S/MIME: could not read the trusted issuers of the admin settings', err);
    return adminIssuerCache?.ders ?? [];
  }
  const text = typeof config?.trustedIssuers === 'string' ? config.trustedIssuers : '';
  const ders = pemCertificates(text, (err) => host.log.warn('S/MIME: skipping a damaged certificate in the trusted issuers', err));
  adminIssuerCache = { at: Date.now(), ders };
  return ders;
}

// A recipient certificate counts as hand-imported unless it came from a signed message.
const fromSignedMail = (cert) => cert.source === 'signed-email';

/**
 * What a verification trusts: the user's and the admin's trusted issuers, and as single
 * certificates the ones the user trusted from a signed mail and the recipient
 * certificates the user imported by hand.
 */
async function loadTrust() {
  const [trusted, certs, admin] = await Promise.all([
    listTrusted().catch(() => []),
    listPublicCerts().catch(() => []),
    adminIssuers(),
  ]);
  const handImported = await Promise.all(certs.filter((c) => !fromSignedMail(c) && c.certificate)
    .map((c) => computeFingerprint(c.certificate).catch(() => null)));
  return makeTrust({
    issuers: [...trusted.filter((r) => r.kind === 'issuer' && r.certificate).map((r) => r.certificate), ...admin],
    pinned: [...trusted.filter((r) => r.kind === 'signer').map((r) => r.fingerprint), ...handImported].filter(Boolean),
  });
}

// ─── Privileged-tier capability probe ─────────────────────────────────
// S/MIME needs in-frame `crypto.subtle` + IndexedDB, which exist only in the
// privileged (same-origin) tier. In the untrusted (null-origin) sandbox,
// `indexedDB.open` throws "The operation is insecure" and `crypto.subtle` is
// absent. We probe once and degrade with a clear message instead of letting a
// raw IndexedDB error crash activate() (which would trip the circuit breaker).
// This English text goes to the plugin log; users see settings.notPrivileged.

const NOT_PRIVILEGED_MSG =
  'S/MIME could not start: it is running in the restricted (untrusted) plugin ' +
  'sandbox, where in-browser cryptography and key storage are unavailable. ' +
  'This plugin must be delivered as a signed, admin-approved bundle with ' +
  '"tier": "privileged" so it loads in the same-origin tier. Contact your ' +
  'administrator.';

let _capable = null;
async function isCapable() {
  if (_capable !== null) return _capable;
  try {
    if (typeof indexedDB === 'undefined' || !(crypto && crypto.subtle)) throw new Error('missing apis');
    await new Promise((resolve, reject) => {
      let req;
      try { req = indexedDB.open('smime-capability-probe'); }
      catch (e) { reject(e); return; }
      req.onsuccess = () => { try { req.result.close(); } catch { /* ignore */ } resolve(); };
      req.onerror = () => reject(req.error || new Error('indexedDB open failed'));
      req.onblocked = () => resolve();
    });
    _capable = true;
  } catch {
    _capable = false;
  }
  return _capable;
}

// ─── Address helpers ──────────────────────────────────────────────────

function parseAddr(value) {
  return parseAddress(value);
}
function addrList(arr) {
  if (!arr) return [];
  return (Array.isArray(arr) ? arr : [arr]).map(parseAddr).filter((a) => a.email);
}
function emailsOf(arr) {
  return addrList(arr).map((a) => a.email.toLowerCase());
}

// ─── Blob/bytes helpers ────────────────────────────────────────────────

async function blobToBytes(blob) {
  return new Uint8Array(await blob.arrayBuffer());
}
function bytesArrayBuffer(u8) {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
}

// What the banner shows for a signed message whose structure the plugin can't rely on
// (i18n.js translates it).
const MALFORMED_SIGNED = 'Malformed multipart/signed message';

class MalformedMessageError extends Error {
  constructor() {
    super(MALFORMED_SIGNED);
    this.name = 'MalformedMessageError';
  }
}

// The message couldn't be fetched: says nothing about the message itself.
class FetchFailedError extends Error {
  constructor(cause) {
    super(cause && cause.message ? cause.message : String(cause));
    this.name = 'FetchFailedError';
  }
}

/**
 * The CMS of a message that is application/pkcs7-mime as a whole, as DER. It is read
 * from the raw message, whose header has to read one way and say pkcs7-mime, and which
 * the server has to read as that one part (ctx's body structure and attachments); throws
 * MalformedMessageError when it doesn't, FetchFailedError when it can't be fetched.
 */
async function fetchCms(blobId, ctx) {
  let raw;
  try {
    raw = await host.jmap.fetchBlob(blobId);
  } catch (err) {
    throw new FetchFailedError(err);
  }
  const message = opaqueBody(raw instanceof Uint8Array ? raw : new Uint8Array(raw));
  if (!message || !serverPartIsMessage(ctx.bodyStructure, ctx.attachments, message.shape)) throw new MalformedMessageError();
  return normalizeCmsBytes(bytesArrayBuffer(message.body));
}

/** Wrap a CMS blob as a nested MIME entity (for sign-then-encrypt). */
function cmsInnerEntity(cmsBytes, smimeType) {
  const header = [
    `Content-Type: application/pkcs7-mime; smime-type=${smimeType}; name="smime.p7m"`,
    'Content-Transfer-Encoding: base64',
    'Content-Disposition: attachment; filename="smime.p7m"',
    '',
  ].join('\r\n');
  const b64 = base64Encode(bytesArrayBuffer(cmsBytes));
  return new TextEncoder().encode(header + '\r\n' + b64 + '\r\n');
}

// ─── Key resolution ────────────────────────────────────────────────────

// This is where a send first needs the OS's list, which can ask the user.
async function senderKeyRecords(fromEmail) {
  const { records, state } = await osKeys.loadPatiently();
  return { ...senderKeys(fromEmail, await listKeyRecords(), records, osKeys.signCancelled), listState: state };
}

// Ensure a key's private material is unlocked in the session store. If it's
// locked, ask for the storage passphrase in a host dialog that tries it before
// it closes: a wrong one is said under the field and the dialog stays.
// Returns the unlocked session keys, or null if the user cancels. `texts` replaces the
// dialog's words, which are about a send.
async function ensureKeyUnlocked(keyRecord, texts = {}) {
  if (keyRecord.source === 'os') return { signingKey: osKeys.signingHandle(keyRecord) };

  const existing = await getSessionKeys(keyRecord.id);
  if (existing && existing.signingKey) return existing;

  let unlocked = false;
  const answers = await host.ui.prompt({
    title: t('unlock.title'),
    message: keyRecord.email ? t('unlock.sendMessage', { email: keyRecord.email }) : t('unlock.sendMessageNoEmail'),
    confirmLabel: t('unlock.confirmSend'),
    ...texts,
    fields: [
      { name: 'pass', label: t('unlock.passphrase'), type: 'password', required: true },
    ],
    validate: async ({ pass }) => {
      const problem = await unlockWith(keyRecord, pass);
      unlocked = !problem;
      return problem ? { pass: problem } : null;
    },
  });
  if (!answers || !unlocked) return null; // cancelled
  return getSessionKeys(keyRecord.id);
}

/** Unlock a key into the session store: null, or what to say under the passphrase field. */
async function unlockWith(keyRecord, pass) {
  if (!pass) return t('unlock.failedWrongPassphrase');
  try {
    const { signingKey, decryptionKey, sealedPkcs8 } = await unlockPrivateKey(keyRecord, pass);
    await saveSessionKeys({ id: keyRecord.id, signingKey, decryptionKey, sealedPkcs8 });
    return null;
  } catch (err) {
    return err && err.message ? errorMessage(t, err) : t('unlock.failedWrongPassphrase');
  }
}

// Runs `sign(key, record)` with the first key that works. An OS key that can't do
// this falls back to the next one, in the end the imported key. Returns null to
// refuse the send, once the user has been told why. A No from the user, a busy
// store and our own bad input don't fall back: they end here, without a throw.
async function withSigningKey(records, sign) {
  for (const [i, record] of records.entries()) {
    const session = await ensureKeyUnlocked(record);
    if (!session || !session.signingKey) {
      host.toast.error(t('send.keyLocked'));
      return null; // refuse rather than send unsigned
    }
    try {
      const signed = await sign(session.signingKey, record);
      if (record.source !== 'os') await markSessionKeysUsed(record.id).catch(() => {});
      if (!certValidNow(record)) host.toast.warning(t('send.signingCertInvalid'));
      // Not the key this send would have asked for first: say why.
      if (record.source !== 'os' && records.some((r) => r.source === 'os' && osKeys.signCancelled(r.id))) {
        host.toast.info(t('send.usedImportedKey'));
      }
      return signed;
    } catch (err) {
      const code = keystoreCode(err);
      if (code === null) throw err;
      if (!keystoreStops(code) && i < records.length - 1) continue;
      if (code === 'invalid') host.log.error('S/MIME: keystore refused our input', err);
      host.toast.error(t(code === 'cancelled' ? 'send.osCancelled' : code === 'locked' ? 'send.osBusy' : 'send.osFailed'));
      return null;
    }
  }
  return null;
}

// ─── Recipient certificates ────────────────────────────────────────────

/**
 * A stored recipient certificate as the send path needs it: parsed, with its
 * fingerprint, and whether it may be used today: in its dates, may encrypt, names
 * `email` (the record's address unless given) among all its addresses, has a key at or
 * above the floor (trust.js weakKey), and, when it came from a signed message, a trusted
 * issuer or a certificate the user trusts vouches for it now. A certificate the user imported that names other
 * addresses only, or has a short key, is usable after the user agreed for this address
 * (`concerns`: 'address', 'key'). Null when it doesn't parse.
 */
async function describeRecipientCert(record, trust, email = record.email) {
  try {
    const cert = parseCertificateDer(record.certificate);
    const fingerprint = await computeFingerprint(record.certificate);
    const now = new Date();
    const inDates = !(cert.notBefore.value > now) && !(cert.notAfter.value < now);
    let vouched = true;
    if (fromSignedMail(record)) {
      const pool = (record.chain || []).map((der) => { try { return parseCertificateDer(der); } catch { return null; } }).filter(Boolean);
      vouched = !!(await vouchedFor(cert, { fingerprint, pool, trust, now })).via;
    }
    const addresses = certificateAddresses(cert);
    const named = addresses.includes(String(email || '').toLowerCase());
    const shortKey = weakKey(cert);
    const handImported = !fromSignedMail(record);
    return {
      record,
      fingerprint,
      addresses,
      concerns: handImported ? [...(named ? [] : ['address']), ...(shortKey ? ['key'] : [])] : [],
      issuer: rdnToString(cert.issuer),
      notAfter: cert.notAfter.value.toISOString(),
      usable: inDates && classifyCapabilities(cert).canEncrypt && vouched
        && (named || (handImported && addresses.length > 0))
        && (!shortKey || handImported),
      vouched,
    };
  } catch {
    return null;
  }
}

/**
 * The addresses a stored certificate is for: the one it was stored for, and for one the
 * user imported every other address it names.
 */
function recipientAddresses(record) {
  let named = [];
  if (!fromSignedMail(record)) {
    try { named = certificateAddresses(parseCertificateDer(record.certificate)); } catch { /* the stored address alone */ }
  }
  return [...new Set([String(record.email || '').toLowerCase(), ...named])].filter(Boolean);
}

/** The ids of certificates from signed messages that nobody the user trusts vouches for now. */
async function unverifiedFromMail(certs) {
  const trust = await loadTrust();
  const out = new Set();
  for (const c of certs.filter(fromSignedMail)) {
    const d = await describeRecipientCert(c, trust);
    if (!d || !d.vouched) out.add(c.id);
  }
  return out;
}

const certDetails = (d) => t('send.certDetails', {
  issuer: d.issuer,
  fingerprint: d.fingerprint,
  date: fmtDate(d.notAfter, localeOf(host)),
  source: t(fromSignedMail(d.record) ? 'certificates.sourceSignedEmail' : 'certificates.sourceManual'),
});

/**
 * The certificate to encrypt to for `email`, out of `candidates` (usable ones, hand-imported
 * first). One certificate the user imported is used as it is. Otherwise the user
 * decides: a certificate from a signed message is shown before its first use, and with
 * several candidates each is offered in turn with issuer, fingerprint, validity and
 * source. The answer is kept per address and stands while no other candidate appears.
 * Null when the user picked none.
 */
async function pickRecipientCert(email, candidates) {
  if (candidates.length === 1 && !fromSignedMail(candidates[0].record)) return candidates[0];
  const fingerprints = candidates.map((d) => d.fingerprint);
  const choice = await getChoice(email).catch(() => null);
  if (choice && fingerprints.includes(choice.fingerprint) && fingerprints.every((fp) => (choice.among || []).includes(fp))) {
    return candidates.find((d) => d.fingerprint === choice.fingerprint);
  }
  // A fixed order to offer them in, so the list looks the same each time: the one valid
  // longest first.
  const offered = [...candidates].sort((a, b) => b.notAfter.localeCompare(a.notAfter) || a.fingerprint.localeCompare(b.fingerprint));
  for (const [i, d] of offered.entries()) {
    const lead = offered.length > 1
      ? t('send.chooseMany', { email, count: offered.length, position: i + 1 })
      : t('send.chooseFromMail', { email });
    const yes = await host.ui.confirm({
      title: t('send.chooseTitle', { email }),
      message: `${lead}\n\n${certDetails(d)}`,
      confirmLabel: t('send.chooseConfirm'),
      ...(i < offered.length - 1 ? { cancelLabel: t('send.chooseNext') } : {}),
    });
    if (yes) {
      await saveChoice(email, d.fingerprint, fingerprints).catch((err) => host.log.warn('saving the certificate choice failed', err));
      return d;
    }
  }
  return null;
}

/**
 * The certificates to encrypt to, by recipient, or null when the send has to stop
 * (the user has been told why). The sender's own addresses need none: the sender's
 * certificate goes into every encrypted message for their own copy.
 */
async function recipientCertsFor(emails, ownAddresses) {
  const certs = (await listPublicCerts()).map((record) => ({ record, addresses: recipientAddresses(record) }));
  const trust = await loadTrust();
  const missing = [];
  const unusable = [];
  // Addresses whose only usable certificates the user declined (it names other addresses or
  // its key is short): the message says so rather than call them unusable.
  const declined = [];
  const pending = [];
  for (const email of [...new Set(emails.map((e) => e.toLowerCase()))]) {
    if (ownAddresses.has(email)) continue;
    const stored = certs.filter((c) => c.addresses.includes(email)).map((c) => c.record);
    if (stored.length === 0) { missing.push(email); continue; }
    const usable = [];
    // The same certificate imported twice counts once.
    const imported = new Set();
    let refused = 0;
    for (const d of await Promise.all(stored.map((c) => describeRecipientCert(c, trust, email)))) {
      if (!d || !d.usable) continue;
      if (!fromSignedMail(d.record)) {
        if (imported.has(d.fingerprint)) continue;
        imported.add(d.fingerprint);
      }
      if (d.concerns.length) {
        // The user answered for this address and certificate before, about the same concerns.
        const answer = await getCertificateAnswer(email, d.fingerprint).catch(() => null);
        const covered = answer && d.concerns.every((c) => (answer.covers || ['address']).includes(c));
        if (covered && answer.accepted === false) { refused++; continue; }
        if (covered && answer.accepted === true) d.concerns = [];
      }
      usable.push(d);
    }
    if (usable.length === 0) { (refused ? declined : unusable).push(email); continue; }
    pending.push([email, usable]);
  }
  if (missing.length > 0) {
    host.toast.error(t('send.missingCertificates', { emails: missing.join(', ') }));
    return null;
  }
  if (unusable.length > 0 || declined.length > 0) {
    if (unusable.length > 0) host.toast.error(t('send.noUsableCertificate', { emails: unusable.join(', ') }));
    if (declined.length > 0) host.toast.error(t('send.declinedCertificate', { emails: declined.join(', ') }));
    return null;
  }
  const found = new Map();
  for (const [email, usable] of pending) {
    // A certificate imported for this address that names other addresses only, or whose key
    // is short: the user says once, told which of the two (or both), whether it may be used
    // for this address.
    const agreed = [];
    for (const d of usable) {
      if (d.concerns.length) {
        const lead = d.concerns.map((concern) => (concern === 'address'
          ? t('send.addressMismatch', { email, addresses: d.addresses.join(', ') }) : t('send.shortKey', { email }))).join('\n\n');
        const yes = await host.ui.confirm({
          title: t('send.chooseTitle', { email }),
          message: `${lead}\n\n${certDetails(d)}`,
          confirmLabel: t('send.chooseConfirm'),
        });
        await saveCertificateAnswer(email, d.fingerprint, !!yes, d.concerns)
          .catch((err) => host.log.warn('saving the certificate answer failed', err));
        if (!yes) continue;
      }
      agreed.push(d);
    }
    if (agreed.length === 0) {
      host.toast.error(t('send.declinedCertificate', { emails: email }));
      return null;
    }
    // A certificate the user imported always comes before one from a signed message.
    const imported = agreed.filter((d) => !fromSignedMail(d.record));
    const picked = await pickRecipientCert(email, imported.length ? imported : agreed);
    if (!picked) {
      host.toast.error(t('send.notChosen', { email }));
      return null;
    }
    found.set(email, picked.record.certificate);
  }
  return found;
}

// ─── Compose-send takeover ─────────────────────────────────────────────

async function resolveIntent(req) {
  const pick = (...vals) => {
    for (const v of vals) if (typeof v === 'boolean') return v;
    return undefined;
  };
  let sign = pick(req.sign, req.smimeSign, req.intent && req.intent.sign, req.smime && req.smime.sign);
  let encrypt = pick(req.encrypt, req.smimeEncrypt, req.intent && req.intent.encrypt, req.smime && req.smime.encrypt);

  if (sign === undefined && encrypt === undefined) {
    // What the user ticked in this composer's Options menu, else the defaults.
    ({ sign, encrypt } = await intentFor(req.composerId, composeDeps));
  }
  return { sign: !!sign, encrypt: !!encrypt };
}

// A cid as the webmail reads one out of an HTML body (lib/attachment-visibility.ts).
const CID_REFERENCE = /\bcid:([^"'\s)<>]+)/gi;

/**
 * The cid to send an attachment under, or '' to send it as an ordinary attachment. An
 * attachment is an image in the text only when the HTML body shows it by that cid. A
 * forwarded attachment can carry a Content-ID of the message it came from, which nothing
 * in the new text refers to: it is not sent inline, in multipart/related, as an image
 * the text shows would be. The cid goes into a header line
 * as it is, so one with a blank, a control character or an angle bracket is not taken.
 */
function inlineCid(att, shown) {
  const cid = typeof att.cid === 'string' ? att.cid.trim().replace(/^<|>$/g, '') : '';
  return cid && !/[\s<>"'()\x00-\x1f\x7f]/.test(cid) && shown.has(cid) ? cid : '';
}

async function fetchAttachments(req) {
  const list = req.attachments || [];
  const out = [];
  const shown = new Set(Array.from(String(req.htmlBody || req.html || '').matchAll(CID_REFERENCE), (m) => m[1]));
  for (const att of list) {
    if (!att || !att.blobId) continue;
    try {
      const bytes = await attachmentBytes(att);
      // An image the HTML body shows with a cid: URL keeps its Content-ID.
      const cid = inlineCid(att, shown);
      out.push({
        filename: att.name || 'attachment',
        contentType: att.type || 'application/octet-stream',
        content: bytesArrayBuffer(bytes),
        ...(cid ? { cid } : {}),
      });
    } catch (err) {
      host.log.warn('attachment fetch failed', att.name, err);
      throw new Error(t('send.attachmentFailed', { name: att.name || '' }));
    }
  }
  return out;
}

// onComposeSend outcomes: `false` tells the host "I sent it" (it deletes the
// draft and closes the composer); ABORT tells it nothing was sent, so it
// keeps the message open with its draft. Every refusal below shows the user
// why before returning ABORT.
const ABORT = { abort: true };

// Sends that didn't end, by message (messageKey): how far each is (bcc-copies.js), the
// composer it came from and whether it was encrypted. The host knows a repeat by its
// Message-ID, so the same message sent again keeps the one it had. A changed message is a
// new one.
const unfinished = new Map();
const MAX_UNFINISHED = 50;
const isUnconfirmed = (err) => err?.name === 'SendUnconfirmedError';

// The files by their content: a draft save gives them other blob ids.
async function messageKey(req, attachments) {
  const digest = async (bytes) => toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  const files = [];
  for (const a of attachments) files.push([a.filename, a.contentType, await digest(a.content)]);
  return digest(new TextEncoder().encode(JSON.stringify([
    req.identityId || req.identity, req.fromEmail || req.from, req.to, req.cc, req.bcc, req.subject, req.textBody || req.text,
    req.htmlBody || req.html, req.inReplyTo, req.references, files,
  ])));
}

// With copies already out, the message goes on from there also in another composer. Without
// any, only a repeat in the same composer is one.
function progressFor(key, { composerId, encrypt, separate, from }) {
  const known = unfinished.get(key);
  const repeated = !!known && !!composerId && known.composerId === composerId;
  if (known && known.encrypt === encrypt && (separate || (repeated && known.main !== 'sent'))) return known;
  return { ...newProgress(repeated ? known.messageId : newMessageId(from)), composerId, encrypt };
}

function rememberProgress(key, progress) {
  unfinished.delete(key);
  unfinished.set(key, progress);
  if (unfinished.size > MAX_UNFINISHED) unfinished.delete(unfinished.keys().next().value);
}

// The longest Undo time the webmail has is a minute. It comes as a scheduled time.
const UNDO_MS = 61_000;

/**
 * Whether a message in separate copies may go now although `delayedUntil` asks for later.
 * It can't wait: Undo, and Cancel for a scheduled message, take back only the copy that is
 * kept, and the webmail shows none of the others. `asked`: the user agreed before.
 */
async function goesAtOnce(delayedUntil, asked) {
  if (!delayedUntil) return true;
  if (Date.parse(delayedUntil) - Date.now() > UNDO_MS) {
    host.toast.error(t('bcc.schedule'));
    return false;
  }
  return asked || !!(await host.ui.confirm({ title: t('compose.encrypt'), message: t('bcc.now'), confirmLabel: t('bcc.sendNow') }));
}

const refusedText = (refused) => t('bcc.failed', { emails: refused.map(([email]) => email).join(', '), error: errorMessage(t, refused[0][1]) });

async function onComposeSend(req) {
  if (!req || typeof req !== 'object') return undefined;

  const { sign, encrypt } = await resolveIntent(req);
  if (!sign && !encrypt) return undefined; // not our job — host sends normally

  if (!(await isCapable())) {
    host.toast.error(t('send.notPrivileged'));
    return ABORT; // refuse rather than send plaintext when sign/encrypt was requested
  }

  let key;
  let progress;
  let separate = [];
  try {
    const identityId = req.identityId || req.identity || '';
    if (!identityId) throw new Error(t('send.noIdentity'));

    const from = parseAddr(req.fromEmail || req.from || (addrList(req.from)[0] || {}).email || '');
    if (!from.email) throw new Error(t('send.noSender'));
    // The host passes the identity's display name separately (fromName). Without
    // it the From header is the bare address and recipients see only the local part.
    if (!from.name && typeof req.fromName === 'string' && req.fromName.trim()) from.name = req.fromName.trim();

    const to = addrList(req.to);
    const cc = addrList(req.cc);
    const allRecipientEmails = [...emailsOf(req.to), ...emailsOf(req.cc), ...emailsOf(req.bcc)];

    const keys = await senderKeyRecords(from.email);
    if (sign ? keys.signing.length === 0 : !keys.encrypting) {
      host.toast.error(t(keys.listState === 'denied' ? 'send.osDenied' : 'send.noKey', { email: from.email }));
      return ABORT;
    }

    // The sender's own address is covered by the own copy when one of their certificates
    // can decrypt.
    const own = new Set(encrypt && keys.ownCopyReadable ? [from.email.toLowerCase()] : []);
    let main = allRecipientEmails;
    if (encrypt) ({ main, separate } = planCopies({ to: emailsOf(req.to), cc: emailsOf(req.cc), bcc: emailsOf(req.bcc) }, own));

    const attachments = await fetchAttachments(req);
    key = await messageKey(req, attachments);
    progress = progressFor(key, { composerId: req.composerId, encrypt, separate: separate.length > 0, from });
    if (separate.length > 0 && !(await goesAtOnce(req.delayedUntil, !nothingSent(progress)))) return ABORT;

    // Build the inner MIME message from the draft.
    const mimeInput = {
      messageId: progress.messageId,
      from,
      to,
      cc,
      subject: req.subject || '',
      textBody: req.textBody || req.text || '',
      htmlBody: req.htmlBody || req.html || '',
      inReplyTo: req.inReplyTo,
      references: req.references,
      attachments,
    };

    let build;
    if (sign && !encrypt && useDetachedSignature()) {
      // multipart/signed stays readable in clients without S/MIME.
      const entityBytes = buildMimeEntity(mimeInput);
      const signatureDer = await withSigningKey(keys.signing, (key, record) => smimeSignDetached(
        entityBytes,
        key,
        record.certificate,
        record.certificateChain || [],
      ));
      if (!signatureDer) return ABORT;
      build = () => wrapDetachedSignedMessage(entityBytes, signatureDer, mimeInput);
    } else {
      build = await opaqueMessageBuilder(mimeInput, { sign, encrypt, keys, own, emails: allRecipientEmails });
      if (!build) return ABORT; // opaqueMessageBuilder already told the user why
    }
    const rawBytes = async (...args) => bytesArrayBuffer(await blobToBytes(await build(...args)));

    // A scheduled send's time and the host's label token go back with it.
    const atOnce = separate.length > 0;
    const send = () => sendCopies(progress, separate, {
      isUnconfirmed,
      // Without a Bcc field, also in Sent: the server has to take it out of what it delivers
      // (RFC 8621 §7.5), older ones don't, and the webmail doesn't say which server this is.
      sendMain: async () => {
        const bytes = await rawBytes(main);
        await host.jmap.sendRaw(bytes, identityId, rawSendOptions(req, main, { atOnce }));
      },
      // Its own Message-ID, by which the host tells a repeat from the first copy; the
      // References keep the answers to it in the conversation.
      sendCopy: async (email) => {
        if (!progress.ids.has(email)) progress.ids.set(email, newMessageId(from));
        const references = [...[mimeInput.references ?? []].flat(), progress.messageId];
        const bytes = await rawBytes([email], { messageId: progress.ids.get(email), references });
        await host.jmap.submitRaw(bytes, identityId, rawSendOptions(req, [email], { atOnce }));
      },
    });
    rememberProgress(key, progress);
    let refused = await send();
    while (refused.length > 0 && await host.ui.confirm({
      title: t('compose.encrypt'), message: refusedText(refused), confirmLabel: t('banner.tryAgain'),
    })) refused = await send();

    const how = encrypt && sign ? 'signedEncrypted'
      : encrypt ? 'encrypted'
        : useDetachedSignature() ? 'signedDetached' : 'signedOpaque';
    if (refused.length > 0) host.toast.error(refusedText(refused));
    if (progress.unknown.size > 0) host.toast.warning(t('bcc.unknown', { emails: [...progress.unknown].join(', ') }));
    if (refused.length === 0 && progress.unknown.size === 0) {
      host.toast.success(t(`${req.delayedUntil && !atOnce ? 'scheduled' : 'sent'}.${how}`));
    }
    // The composer is done; the next one starts from the defaults.
    forgetComposer(req.composerId);
    unfinished.delete(key);
    return false; // we handled the send
  } catch (err) {
    host.log.error('onComposeSend failed', err);
    if (progress && nothingSent(progress)) unfinished.delete(key);
    else if (progress && separate.length > 0) {
      const open = stillOpen(progress, separate);
      if (progress.unknown.size > 0) host.toast.warning(t('bcc.unknown', { emails: [...progress.unknown].join(', ') }));
      if (open.length > 0) host.toast.error(t('bcc.open', { emails: open.join(', ') }));
    }
    // It may have gone out: the host says so in the composer.
    if (isUnconfirmed(err)) return ABORT;
    host.toast.error(t('send.failed', { error: errorMessage(t, err) }));
    return ABORT; // nothing was sent: keep the draft, and never fall back to plaintext
  }
}

/**
 * Opaque sign and/or encrypt. Returns what makes the message Blob for some of the recipients
 * (each time encrypted anew, to their certificates only) with other header fields, or null to
 * refuse the send. The signature is made once.
 */
async function opaqueMessageBuilder(mimeInput, { sign, encrypt, keys, own, emails }) {
  let payloadBytes = buildMimeMessage(mimeInput);

  // 0. Whom to encrypt to, before anything asks for a key: a send that stops here asks
  // for no signature.
  let certificates = new Map();
  if (encrypt) {
    certificates = await recipientCertsFor(emails, own);
    if (!certificates) return null;
  }

  // 1. Sign (opaque). If we'll also encrypt, nest the signed CMS as a MIME entity.
  if (sign) {
    // Locked keys are normally unlocked in onBeforeEmailSend. This is a
    // fallback for that path not having run; cancelling here keeps the draft.
    const signedBlob = await withSigningKey(keys.signing, (key, record) => smimeSign(
      payloadBytes,
      key,
      record.certificate,
      record.certificateChain || [],
    ));
    if (!signedBlob) return null;
    const signedBytes = await blobToBytes(signedBlob);
    payloadBytes = encrypt ? cmsInnerEntity(signedBytes, 'signed-data') : signedBytes;
  }

  if (!encrypt) return () => wrapCmsAsSmimeMessage(payloadBytes, { ...mimeInput, smimeType: 'signed-data' });

  // 2. Encrypt (envelope) and wrap as RFC822. Always includes the sender cert so Sent is readable.
  if (!keys.ownCopyReadable) host.toast.warning(t('send.ownCopyUnreadable'));
  return async (to, headers) => {
    const recipients = to.map((email) => certificates.get(email)).filter(Boolean);
    const envBlob = await smimeEncrypt(payloadBytes, recipients, keys.encrypting.certificate, useAes128());
    return wrapCmsAsSmimeMessage(await blobToBytes(envBlob), { ...mimeInput, ...headers, smimeType: 'enveloped-data' });
  };
}

// ─── Render-body takeover (verify / decrypt) ───────────────────────────

// The signer's certificate becomes the From address's recipient certificate only for a
// verified signer (which includes that From is one of the certificate's addresses), and
// only when the certificate may encrypt and hasn't expired. `chain` (the message's other certificates) is
// kept so its path can be checked again at send time. A certificate the user imported
// still comes first there.
async function maybeAutoImportSigner(status, chain = []) {
  if (settings().autoImportSignerCerts === false) return;
  const cert = status && status.signerCert;
  const email = String((status && status.fromEmail) || '').toLowerCase();
  if (!cert || !status.signatureValid || status.signerVerified !== true || cert.canEncrypt !== true || !email || status.certExpiredSince) return;
  try {
    const existing = (await listPublicCerts()).some((c) => c.fingerprint === cert.fingerprint && String(c.email).toLowerCase() === email);
    if (!existing) {
      await savePublicCert({
        id: generateUUID(),
        email,
        certificate: cert.certificate,
        chain,
        issuer: cert.issuer,
        subject: cert.subject,
        notBefore: cert.notBefore,
        notAfter: cert.notAfter,
        fingerprint: cert.fingerprint,
        source: 'signed-email',
      });
    }
  } catch (err) {
    host.log.warn('auto-import signer cert failed', err);
  }
}

// The verdicts of this page's openings, by message id, and the account of each
// message the reader showed (the render hook gets the id only).
const verdicts = new Map();
const accounts = new Map();
const REMEMBERED_VERDICTS = 300;
// The blob id of the message each id was last rendered for. Ids repeat across accounts, and
// the host names no account for the messages of a shared folder that is open.
const rendered = new Map();

/** The blob id of a message's last attachment: the render hook and the reader's view both have it. */
const partOf = (attachments) => (attachments || []).map((a) => a?.blobId).filter(Boolean).pop();
// The host gives the plugin 1 MB per account: this many verdicts of at most this length
// (as JSON) leave room for the rest.
const STORED_VERDICTS = 300;
const STORED_VERDICT_LENGTH = 3000;

/** The reader notices for a message, drawn by the host, replaced with each new verdict. */
function pushNotices(emailId, status) {
  const accountId = accounts.get(emailId);
  void Promise.resolve(host.ui.setReaderNotices({ id: emailId, ...(accountId ? { accountId } : {}) }, noticesFor(status, t)))
    .catch((err) => host.log.warn('S/MIME: could not show the verdict', err));
}

// Stored too, so a message opened again shows its last verdict at once. Message ids repeat
// across the login's accounts, so a verdict carries the account of its message (''
// for the login's own) once the reader named it, and one of its parts.
async function persistVerifyStatus(ctx, status) {
  const emailId = ctx.id;
  // Another message with this id was opened meanwhile: the verdict isn't about that one.
  if (!emailId || rendered.get(emailId) !== ctx.blobId) return;
  const part = partOf(ctx.attachments);
  const kept = {
    ...status,
    ...(accounts.has(emailId) ? { accountId: accounts.get(emailId) || '' } : {}),
    ...(part ? { part } : {}),
  };
  verdicts.delete(emailId);
  verdicts.set(emailId, kept);
  while (verdicts.size > REMEMBERED_VERDICTS) verdicts.delete(verdicts.keys().next().value);
  pushNotices(emailId, status);
  const key = VERIFY_PREFIX + emailId;
  const entry = { ...kept, at: Date.now() };
  try {
    if (JSON.stringify(entry).length > STORED_VERDICT_LENGTH) await host.storage.remove(key);
    else await host.storage.set(key, entry);
  } catch { /* ignore */ }
  void pruneVerdicts();
}

let pruning = false;

/** Keeps the newest stored verdicts. Removes a few more than needed, so it isn't due after each message. */
async function pruneVerdicts() {
  if (pruning) return;
  pruning = true;
  try {
    const keys = ((await host.storage.keys()) || []).filter((k) => k.startsWith(VERIFY_PREFIX));
    if (keys.length <= STORED_VERDICTS) return;
    const dated = await Promise.all(keys.map(async (key) => [key, (await host.storage.get(key))?.at || 0]));
    dated.sort((a, b) => a[1] - b[1]);
    for (const [key] of dated.slice(0, keys.length - STORED_VERDICTS + 50)) await host.storage.remove(key);
  } catch (err) {
    host.log.warn('S/MIME: clearing old verdicts failed', err);
  } finally {
    pruning = false;
  }
}

/** The flags of an earlier page (see shareRender). */
async function clearFreshFlags() {
  for (const key of (await host.storage.keys()) || []) if (key.startsWith(FRESH_PREFIX)) await host.storage.remove(key);
}

/** Another login's messages: their ids can be the same as the last one's. */
function forgetVerdicts() {
  verdicts.clear();
  accounts.clear();
  rendered.clear();
}

// For a message the plugin leaves alone: a verdict stored for it before must not stay
// above it. It becomes an empty one first, so a banner already showing it stops
// waiting, and goes the next time.
async function clearVerifyStatus(ctx) {
  const emailId = ctx.id;
  if (!emailId) return;
  if (verdicts.has(emailId)) {
    verdicts.delete(emailId);
    pushNotices(emailId, null);
  }
  const key = VERIFY_PREFIX + emailId;
  try {
    const stored = await host.storage.get(key);
    if (!stored) return;
    if (Object.keys(stored).some((k) => !['at', 'accountId', 'part'].includes(k))) await persistVerifyStatus(ctx, {});
    else await host.storage.remove(key);
  } catch { /* ignore */ }
}

// Of the hook's 5 s. Listing holds no timer, so what's left here has to cover the rest of the hook.
const RENDER_LIST_BUDGET_MS = 3500;

// The decrypt keys for a message, with the OS's when they're needed: not when an
// unlocked imported key fits, as the list may ask the user. listState 'pending' means
// the consent dialog is up: the hook can't wait for it, so it renders again once it's
// answered.
//
// Opening a message asks nobody: mail can come from anyone, and a dialog for each stranger's
// message teaches people to click yes. Without `asked` all OS calls are quiet and work on
// what's already allowed. The banner offers a button for the rest, which comes back with `asked`.
async function decryptKeysFor(der, started, asked) {
  const keys = await unlockedDecryptMaps();
  if (!osKeys.available()) return { keys, listState: 'off' };
  const unlockedFits = findDecryptionCandidates(der, keys.keyRecords)
    .some((id) => keys.unlockedKeys.has(id) || keys.legacyUnlockedKeys.has(id));
  if (unlockedFits) return { keys: osKeys.addDecryptKeys(keys, osKeys.known(), { quiet: true }), listState: 'ready' };
  const { records, state } = await osKeys.loadWithin(
    Math.max(0, RENDER_LIST_BUDGET_MS - (Date.now() - started)),
    () => { void Promise.resolve(host.ui.rerenderEmail()).catch(() => {}); },
    { quiet: !asked },
  );
  return { keys: osKeys.addDecryptKeys(keys, records, { quiet: !asked }), listState: state };
}

// What the banner says when no key fits and the OS's list is why that may be. No key
// fitting says nothing while the store couldn't be read.
const LIST_FAILURES = { denied: 'os-list-denied', busy: 'os-busy', failed: 'os-busy', 'ask-first': 'os-ask' };

// A render can run twice for one opening: an older webmail renders again when mark-read
// replaces the message object, and a conversation has a body of its own. Each run asks
// the OS, which can be a dialog per use, and two PIN cancels in a row lock the key. So
// a run shares the one in flight, and one that used the OS for a little after. What the
// user asks for (Open, Try again, Unlock) sets the fresh flag, which goes past this and
// is the only thing that may ask the OS. Holds plain text, so it's short and dropped on
// sign-out.
const RENDER_SHARE_MS = 15_000;
const renderShares = new Map();

// Also in memory, for when the storage takes no more.
const fresh = new Set();

async function shareRender(key, ctx, run) {
  let wantsFresh = fresh.delete(ctx.id);
  try { wantsFresh = !!(await host.storage.get(FRESH_PREFIX + ctx.id)) || wantsFresh; } catch { /* no flag */ }
  if (wantsFresh) {
    renderShares.delete(key);
    try { await host.storage.remove(FRESH_PREFIX + ctx.id); } catch { /* it's only read here */ }
  }
  const existing = renderShares.get(key);
  if (existing) {
    const result = await existing.promise;
    // Stamped again, so a banner mounted for this opening counts it as this opening's.
    if (result?.verification) await persistVerifyStatus(ctx, result.verification);
    return result;
  }

  const share = {};
  share.promise = (async () => {
    const { result, keep } = await run(wantsFresh);
    if (!keep) renderShares.delete(key);
    else setTimeout(() => { if (renderShares.get(key) === share) renderShares.delete(key); }, RENDER_SHARE_MS);
    return result;
  })();
  renderShares.set(key, share);
  return share.promise;
}

function forgetRenders() {
  renderShares.clear();
  fresh.clear();
}

/** Gives the Date the server received a message, or null where the host doesn't say. */
const arrivalOf = (ctx) => async () => {
  try {
    const email = await host.email.get(ctx.id, accounts.get(ctx.id) || undefined);
    // Another account's message with this id says nothing about this one.
    const part = partOf(ctx.attachments);
    if (part && partOf(email?.attachments) !== part) return null;
    const at = new Date(email?.receivedAt);
    return Number.isNaN(at.getTime()) ? null : at;
  } catch {
    return null;
  }
};

/** What decrypted content is, as detectSmime names it. Without a smime-type the CMS inside says it. */
function innerSmimeType(bytes) {
  const { type } = detectSmime(entityContentType(bytes));
  if (type !== 'pkcs7-mime') return type;
  try { return isSignedData(normalizeCmsBytes(bytesArrayBuffer(bytes))) ? 'signed-data' : type; } catch { return type; }
}

/** Verifies the signature on decrypted content; `type` as innerSmimeType names it. Throws when it can't. */
async function verifyInner(bytes, type, fromEmail, receivedAt) {
  const trust = await loadTrust();
  if (type === 'detached-sig') {
    const signed = extractDetachedSigned(bytes);
    if (!signed) throw new MalformedMessageError();
    const v = await smimeVerifyDetached(signed.signatureDer, signed.entityBytes, fromEmail, trust, receivedAt);
    v.status.format = 'detached';
    return v;
  }
  const v = await smimeVerify(normalizeCmsBytes(bytesArrayBuffer(bytes)), fromEmail, trust, receivedAt);
  v.status.format = 'opaque';
  return v;
}

async function renderEncrypted(body, ctx, loadCms, fromEmail, started, asked) {
  const failed = (decryptionError) => {
    const status = { isEncrypted: true, decryptionSuccess: false, decryptionError };
    return persistVerifyStatus(ctx, status).then(() => ({ ...body, handledBy: 'smime', html: '', text: '', attachments: [], verification: status }));
  };

  // Before anything can ask the user: a banner must not show the last opening's verdict meanwhile.
  await persistVerifyStatus(ctx, { isEncrypted: true, inProgress: true });

  let der;
  try {
    der = await loadCms();
  } catch (err) {
    host.log.error('onRenderEmailBody failed', err);
    // A message whose structure can't be relied on is not opened, and the banner says it is
    // damaged rather than sending the reader to look for a key that fits.
    const decryptionError = err instanceof MalformedMessageError ? 'damaged' : err && err.message ? err.message : String(err);
    await persistVerifyStatus(ctx, { isEncrypted: true, decryptionSuccess: false, decryptionError });
    return { result: undefined, keep: false }; // fall back to host rendering on unexpected failure
  }

  try {
    const { keys, listState } = await decryptKeysFor(der, started, asked);
    if (listState === 'pending') return { result: await failed('os-pending'), keep: false };

    let result;
    try {
      result = await smimeDecrypt({ cmsBytes: der, ...keys });
    } catch (err) {
      // Single-banner UX: on failure we surface the status ONLY through the
      // email-banner slot (which reads the persisted verification), and leave
      // the body empty rather than stacking a second in-body notice box.
      const code = keystoreCode(err);
      if (code === 'ask-first') return { result: await failed('os-ask'), keep: false };
      if (code === 'cancelled') return { result: await failed('os-cancelled'), keep: true };
      if (code === 'locked') return { result: await failed('os-busy'), keep: true };
      if (err instanceof SmimeKeyLockedError) return { result: await failed('locked'), keep: false };
      if (err instanceof SmimeNoKeyError && LIST_FAILURES[listState]) {
        return { result: await failed(LIST_FAILURES[listState]), keep: false };
      }
      host.log.warn('S/MIME decrypt failed', err);
      return { result: await failed(err && err.message ? err.message : String(err)), keep: false };
    }

    if (result.keyRecordId) await markSessionKeysUsed(result.keyRecordId).catch(() => {});

    // Decrypted inner content may itself be signed (RFC 8551 §3.7): as a nested MIME
    // entity, multipart/signed or application/pkcs7-mime, or, more rarely, as raw CMS DER.
    let innerBytes = result.mimeBytes;
    const verification = { isEncrypted: true, decryptionSuccess: true };
    const innerType = innerSmimeType(innerBytes);
    if (innerType === 'detached-sig' || innerType === 'signed-data' || innerBytes[0] === 0x30) {
      try {
        const v = await verifyInner(innerBytes, innerType, fromEmail, arrivalOf(ctx));
        innerBytes = v.mimeBytes;
        Object.assign(verification, v.status, { isEncrypted: true, decryptionSuccess: true });
        await maybeAutoImportSigner(v.status, v.chain);
      } catch (err) {
        // Content that says it is signed and can't be verified reads as invalid, as an
        // unencrypted message does. Anything else is not signed: shown as it is.
        if (innerType) {
          host.log.warn('verifying the signature inside an encrypted message failed', err);
          Object.assign(verification, { isSigned: true, signatureValid: false, signatureError: err && err.message ? err.message : String(err) });
        }
      }
    }

    // EFAIL: CBC lets whoever holds the ciphertext reshape the plaintext without the key, for
    // instance into an image URL that carries the rest of the mail away. Only an intact
    // signature shows nobody did. External content stays off whatever the user trusts, and
    // the note is only there if this webmail can do as the plugin asks. This depends on the
    // intact signature alone, not on whether the signer is verified: whoever reshapes the
    // ciphertext doesn't know the plaintext, so can't sign the result, trusted or not.
    const unprotected = !result.integrity && verification.cryptoValid !== true;
    if (unprotected && host.host?.features?.blockExternalContent === true) verification.noIntegrity = true;

    const parsed = parseMime(innerBytes);
    await persistVerifyStatus(ctx, verification);
    return {
      result: {
        ...body,
        handledBy: 'smime',
        html: parsed.html || '',
        text: parsed.text || '',
        attachments: parsed.attachments,
        verification,
        ...(unprotected ? { blockExternalContent: true } : {}),
      },
      keep: !!keys.keystoreKeys?.has(result.keyRecordId),
    };
  } catch (err) {
    host.log.error('onRenderEmailBody failed', err);
    await persistVerifyStatus(ctx, { isEncrypted: true, decryptionSuccess: false, decryptionError: err && err.message ? err.message : String(err) });
    return { result: undefined, keep: false }; // fall back to host rendering on unexpected failure
  }
}

async function onRenderEmailBody(body, ctx) {
  if (!ctx) return undefined;
  const started = Date.now();
  rendered.delete(ctx.id);
  rendered.set(ctx.id, ctx.blobId);
  if (rendered.size > REMEMBERED_VERDICTS) rendered.delete(rendered.keys().next().value);
  if (!(await isCapable())) return undefined; // can't decrypt/verify without the privileged tier

  const detection = detectSmime(ctx.contentType, ctx.bodyStructure);
  if (!detection.type) {
    await clearVerifyStatus(ctx);
    return undefined;
  }

  if (detection.type === 'partly-signed') {
    // A signed part below the top level covers only itself: the message is shown as
    // it is, with a note, and nothing from that part is verified or kept.
    await persistVerifyStatus(ctx, { partlySigned: true });
    return undefined;
  }

  if (detection.type === 'malformed-signed') {
    await persistVerifyStatus(ctx, { isSigned: true, isEncrypted: false, signatureValid: false, signatureError: MALFORMED_SIGNED });
    return undefined;
  }

  if (!detection.supported) {
    const status = {
      isSigned: detection.type === 'detached-sig',
      isEncrypted: false,
      unsupportedReason: `Unsupported S/MIME type (${detection.type})`,
    };
    await persistVerifyStatus(ctx, status);
    return undefined; // let the host render the original body
  }

  const fromEmail = (addrList(ctx.from)[0] || {}).email;

  if (detection.type === 'detached-sig') {
    // Verify against the raw message — the host's decoded parts are not byte-exact.
    if (!ctx.blobId) return undefined;
    // A broken signature must read as invalid, not as a neutral "Signed message".
    const invalid = (signatureError) => persistVerifyStatus(ctx, {
      isSigned: true,
      isEncrypted: false,
      signatureValid: false,
      signatureError,
    });
    if (!serverReadsSignedWhole(ctx.bodyStructure, ctx.attachments)) {
      await invalid(MALFORMED_SIGNED);
      return undefined;
    }
    let raw;
    try {
      raw = await host.jmap.fetchBlob(ctx.blobId);
    } catch (err) {
      host.log.error('failed to fetch the signed message', err);
      return undefined; // transient; don't record a verdict
    }
    try {
      const signed = extractDetachedSigned(raw instanceof Uint8Array ? raw : new Uint8Array(raw));
      // The server's signed part has to be the entity verified here: the webmail lists the
      // server's attachments, and the verdict must not stand above parts it doesn't cover.
      if (!signed || !serverPartIsEntity(ctx.bodyStructure, ctx.attachments, signed.entity)) {
        await invalid(MALFORMED_SIGNED);
        return undefined;
      }
      const v = await smimeVerifyDetached(signed.signatureDer, signed.entityBytes, fromEmail, await loadTrust(), arrivalOf(ctx));
      v.status.format = 'detached';
      await maybeAutoImportSigner(v.status, v.chain);
      const parsed = parseMime(v.mimeBytes);
      await persistVerifyStatus(ctx, v.status);
      return {
        ...body,
        handledBy: 'smime',
        html: parsed.html || '',
        text: parsed.text || '',
        attachments: parsed.attachments,
        verification: v.status,
      };
    } catch (err) {
      host.log.error('detached signature verification failed', err);
      await invalid(err && err.message ? err.message : String(err));
      return undefined; // the body is readable without us
    }
  }

  // The raw message: its own header decides, as for a detached signature.
  const blobId = ctx.blobId;
  if (!blobId) return undefined;

  // Fetched once, for the look inside and for reading it, and only when the server
  // reads the message as one pkcs7-mime part too.
  let cms;
  const loadCms = () => {
    if (!cms) {
      cms = serverReadsPkcs7Mime(ctx.bodyStructure, ctx.attachments)
        ? fetchCms(blobId, ctx)
        : Promise.reject(new MalformedMessageError());
    }
    return cms;
  };

  let type = detection.type;
  if (type === 'pkcs7-mime') {
    // No smime-type parameter: the CMS content type inside says signed or encrypted.
    let signedData = false;
    try { signedData = isSignedData(await loadCms()); } catch { /* reported where the blob is read */ }
    type = signedData ? 'signed-data' : 'enveloped-data';
  }

  if (type === 'enveloped-data') {
    return shareRender(`${ctx.id}|${blobId}`, ctx, (asked) => renderEncrypted(body, ctx, loadCms, fromEmail, started, asked));
  }

  try {
    const der = await loadCms();

    if (type === 'signed-data') {
      const v = await smimeVerify(der, fromEmail, await loadTrust(), arrivalOf(ctx));
      v.status.format = 'opaque';
      await maybeAutoImportSigner(v.status, v.chain);
      const parsed = parseMime(v.mimeBytes);
      await persistVerifyStatus(ctx, v.status);
      return {
        ...body,
        handledBy: 'smime',
        html: parsed.html || '',
        text: parsed.text || '',
        attachments: parsed.attachments,
        verification: v.status,
      };
    }
  } catch (err) {
    host.log.error('onRenderEmailBody failed', err);
    // As for a detached signature: what fails to verify reads as invalid, not as the
    // neutral "Signed message" the banner guesses from the header. A failed fetch says
    // nothing about the message, so it leaves no verdict.
    if (!(err instanceof FetchFailedError)) {
      await persistVerifyStatus(ctx, {
        isSigned: true, isEncrypted: false, signatureValid: false, signatureError: err && err.message ? err.message : String(err),
      });
    }
    return undefined; // the host renders the message itself
  }

  return undefined;
}


// ─── Drafts ────────────────────────────────────────────────────────────

// With the setting encryptDrafts on (the default) and Encrypt ticked in the composer, a
// draft is saved encrypted to the user's own certificate (drafts.js), so the server never
// keeps what the user writes. Saving needs only the certificate, also with the key locked;
// opening the draft again needs the key unlocked. Only Bulwark opens such a draft: other
// mail programs show the note and the CMS. Drafts saved while the setting was on still
// open after it is off.
//
// The webmail gives onBeforeDraftAutoSave 5 seconds. When the hook throws or runs out of
// time, or returns false on a save other than the autosave while typing (on close, before
// sending), it saves the draft as the composer has it, in plain text. So the hook never
// throws, settles sooner, and when it can't encrypt everything it hands back a draft
// without the plain text that can't be saved: the save fails, and the composer keeps the
// text and says it isn't saved.
const DRAFT_SAVE_MS = 4000;
// While a dialog of the plugin's is open those 5 seconds don't run, for up to 10 minutes from
// the start of the hook. A save waits this long for an answer.
const DRAFT_ANSWER_MS = 9 * 60_000;
// An upload stays on the server for an hour (Stalwart's uploadTtl) unless a message uses
// it. An attachment's encrypted part is uploaded again after half that.
const DRAFT_PART_MS = 30 * 60_000;
// No server has a blob of this id.
const REFUSED_PART = { blobId: 'smime-draft-not-encrypted', name: 'smime-draft.p7m', type: PART_TYPE, size: 1 };
// Why a composer's draft isn't saved is said once in this time, not at every autosave.
const DRAFT_TOAST_MS = 10 * 60_000;
const draftToasts = new Map();
const draftParts = new Map();
// The attachments of drafts opened in this page, uploaded again, by the id of their encrypted part.
const openedParts = new Map();
// The attachments themselves, by the id of the composer's upload. The webmail points an
// attachment at the saved draft before its upload expires, which it can't with an encrypted
// one: a message written for longer is saved and sent with what is kept here.
const draftFiles = new Map();
const MAX_DRAFT_FILES = 100;

function keepFile(blobId, bytes) {
  draftFiles.delete(blobId);
  draftFiles.set(blobId, new Blob([bytes]));
  if (draftFiles.size > MAX_DRAFT_FILES) draftFiles.delete(draftFiles.keys().next().value);
}

/** The bytes of an attachment in the composer. */
async function attachmentBytes(att) {
  try {
    const raw = await host.jmap.fetchBlob(att.blobId, { name: att.name, type: att.type });
    return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  } catch (err) {
    const kept = draftFiles.get(att.blobId);
    if (!kept) throw err;
    return blobToBytes(kept);
  }
}

// The encrypted drafts opened in this page, by id: whom they are to, their subject, and the
// composer one was found to be in. The next composer that saves over one, or sends that
// message, gets Encrypt ticked: the webmail doesn't say which composer a draft was opened in.
const openedDrafts = new Map();
const REMEMBERED_DRAFTS = 50;
// The encrypted drafts that didn't open in this page, by id, with the note each is stored under.
const unopenedDrafts = new Map();
// The composers that hold such a draft, by id. What the user writes there is saved as a new
// draft, so the encrypted one (`original`) stays as it is.
const besideDrafts = new Map();
// The drafts an encrypted one is about to replace, by id, and the composers whose saved
// version is encrypted by now.
const replacedDrafts = new Map();
const encryptingComposers = new Set();
// The composers that saved a draft in this page.
const savingComposers = new Set();
// A composer's first save looks at the draft it replaces, for this long.
const REPLACED_DRAFT_MS = 1500;
// A save asks what the system store has, within this time and without a dialog.
const DRAFT_OS_LIST_MS = 1500;

function draftToast(composerId, key) {
  const about = `${composerId || ''} ${key}`;
  if (Date.now() - (draftToasts.get(about) ?? -Infinity) <= DRAFT_TOAST_MS) return;
  draftToasts.set(about, Date.now());
  host.toast.error(t(key, { option: t('compose.encrypt') }));
}

/**
 * What the webmail can't save, in place of a draft that must not be saved as it is. Without
 * recipients to read it fails before it reaches the server, or the drafts kept on the device
 * while offline, which take any attachment.
 */
const refusedDraft = (draft, note) => ({ ...sealedDraft(draft, note, null, []), to: null, attachments: [REFUSED_PART] });

async function isOtherAccountAddress(email) {
  if (typeof host.user?.getAccounts !== 'function') return false;
  let accounts = null;
  try { accounts = await host.user.getAccounts(); } catch { /* not known: this account's */ }
  return Array.isArray(accounts) && accounts.some((a) => a && !a.isActive
    && [a.email, a.username].some((v) => typeof v === 'string' && v.toLowerCase() === email));
}

// The key a draft is encrypted to: the From address's own, or else one of this account's
// keys (an alias, a sub-address). None for the address of another signed-in account: its
// drafts go to its own server, which this account's uploads don't reach. The newest
// certificate first: after a renewal the next save goes to the new one, and the old key,
// while it stays imported, opens the drafts saved before. A key that can only sign is no
// candidate: nobody could open the draft again. A key of the system store only without an
// imported one: it can ask for every part it opens.
async function draftKey(fromEmail) {
  const newestFirst = (a, b) => (Date.parse(b.notBefore) || 0) - (Date.parse(a.notBefore) || 0);
  const openers = (await listKeyRecords()).filter((r) => r.capabilities?.canEncrypt !== false).sort(newestFirst);
  const own = senderKeys(fromEmail, openers, []).encrypting;
  if (own) return own;
  const elsewhere = await isOtherAccountAddress(fromEmail);
  if (openers.length > 0 && !elsewhere) return openers.find(certValidNow) ?? openers[0];
  if (!osKeys.available()) return null;
  const { records } = await within(DRAFT_OS_LIST_MS, osKeys.loadQuietly()).catch(() => ({ records: [] }));
  // The message key is wrapped with RSAES-PKCS1-v1_5 (smime-encrypt.js).
  const system = records
    .filter((r) => r.capabilities.canEncrypt && (r.keyType === 'ec' || r.decryptSchemes.includes('rsa-pkcs1')))
    .sort(newestFirst);
  const ownSystem = senderKeys(fromEmail, [], system).encrypting;
  if (ownSystem || elsewhere) return ownSystem ?? null;
  return system.find(certValidNow) ?? system[0] ?? null;
}

function messageOf(email) {
  return {
    visible: JSON.stringify([...new Set([...emailsOf(email.to), ...emailsOf(email.cc)])].sort()),
    bcc: emailsOf(email.bcc),
    subject: String(email.subject || '').trim(),
  };
}

/** Whether `sent` can be the opened draft: a send also goes to the identity's own Bcc addresses. */
const sentFrom = (opened, sent) => opened.visible === sent.visible && opened.subject === sent.subject
  && opened.bcc.every((email) => sent.bcc.includes(email));

function rememberOpenedDraft(email) {
  openedDrafts.delete(email.id);
  openedDrafts.set(email.id, messageOf(email));
  if (openedDrafts.size > REMEMBERED_DRAFTS) openedDrafts.delete(openedDrafts.keys().next().value);
}

function rememberUnopenedDraft(email) {
  unopenedDrafts.delete(email.id);
  unopenedDrafts.set(email.id, draftNote(email));
  if (unopenedDrafts.size > REMEMBERED_DRAFTS) unopenedDrafts.delete(unopenedDrafts.keys().next().value);
}

/** The text of the draft a composer's first save replaces, unless that draft was opened in this page. */
async function replacedText({ composerId, draftId }) {
  if (!composerId || !draftId || savingComposers.has(composerId) || openedDrafts.has(draftId)) return '';
  const saved = await within(REPLACED_DRAFT_MS, Promise.resolve(host.email.get(draftId))).catch(() => null);
  return saved?.text ?? '';
}

/**
 * Tick Encrypt in the composer whose save replaces the encrypted draft `draftId`: one opened
 * from it, or one the webmail moved to another place or window, which has a new id there
 * (`replaced`: the text of the draft on the server).
 */
async function tickForDraft(composerId, draftId, replaced) {
  if (!composerId) return;
  savingComposers.add(composerId);
  if (!openedDrafts.has(draftId) && !holdsSealedDraft(replaced)) return;
  await tickEncrypt(host, composeDeps, composerId);
  openedDrafts.delete(draftId);
}

/** Tick Encrypt in the composer that sends an opened encrypted draft as it is: no save has done it. */
async function tickForMessage(email) {
  if (!email.composerId) return;
  const sent = messageOf(email);
  const opened = [...openedDrafts.values()];
  const draft = opened.find((d) => d.composerId === email.composerId) ?? opened.find((d) => !d.composerId && sentFrom(d, sent));
  if (!draft) return;
  // Kept, but for no other composer: two drafts can have the same recipients and subject.
  draft.composerId = email.composerId;
  await tickEncrypt(host, composeDeps, email.composerId);
}

/**
 * After a save: the version from before Encrypt was ticked has gone, or the user hears of it.
 * The webmail deletes it once the encrypted one is there, and says nothing when the server
 * refuses. Asked of the server's list, as api.email.get can answer with the open message.
 */
async function onDraftAutoSave({ draftId, subject } = {}) {
  for (const [replaced, by] of replacedDrafts) {
    if (by.subject !== (subject || '') || replaced === draftId) continue;
    replacedDrafts.delete(replaced);
    encryptingComposers.add(by.composerId);
    try {
      const folder = (await host.mailboxes.list()).find((m) => m.role === 'drafts' && !m.isShared);
      const left = folder && (await host.email.list({ mailboxId: folder.id, limit: 100 })).find((m) => m.id === replaced);
      if (left && !holdsSealedDraft(left.preview)) host.toast.warning(t('draft.left'));
    } catch (err) {
      host.log.warn('S/MIME: could not look for the earlier version of a draft', err);
    }
  }
}

/** Whether Encrypt is ticked in the composer a draft comes from. */
async function encryptTicked({ composerId, draftId }) {
  if (openedDrafts.has(draftId)) return true;
  if (!(await intentFor(composerId, composeDeps)).encrypt) return false;
  // Without a key the menu shows the entry unticked, whatever the default is.
  return hasChoice(composerId) || osKeys.known().length > 0 || osKeys.unasked() || (await listKeyRecords()).length > 0;
}

// An attachment's encrypted part, uploaded once and taken again by the saves after.
function draftPart(att, record) {
  const key = `${record.id} ${att.blobId}`;
  const known = draftParts.get(key);
  if (known && Date.now() - known.at < DRAFT_PART_MS) return known;
  const part = { at: Date.now(), name: known ? known.name : `${generateUUID()}.p7m` };
  part.upload = (async () => {
    const bytes = await attachmentBytes(att);
    keepFile(att.blobId, bytes);
    const cms = await blobToBytes(await smimeAuthEncrypt(bytes, [record.certificate], useAes128()));
    const { blobId, size } = await host.jmap.uploadBlob(bytesArrayBuffer(cms), part.name, PART_TYPE);
    return { blobId, size, name: part.name };
  })();
  part.upload.catch(() => { if (draftParts.get(key) === part) draftParts.delete(key); });
  draftParts.set(key, part);
  return part;
}

class OutOfTimeError extends Error {}

/** The uploads belong to the account they were made in. */
function forgetDrafts() {
  draftParts.clear();
  openedParts.clear();
  draftFiles.clear();
  draftToasts.clear();
  openedDrafts.clear();
  unopenedDrafts.clear();
  besideDrafts.clear();
  replacedDrafts.clear();
}

function within(ms, promise) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new OutOfTimeError(`not done within ${ms} ms`)), Math.max(0, ms));
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// No key here could open the draft again.
class NoDraftKeyError extends Error {}

async function onBeforeDraftAutoSave(draft) {
  if (!draft || typeof draft !== 'object' || !(await isCapable())) return undefined;
  const note = t('draft.note');
  try {
    const saved = await within(DRAFT_SAVE_MS, draftToSave(draft, note));
    return typeof saved === 'function' ? await within(DRAFT_ANSWER_MS, saved()) : saved;
  } catch (err) {
    host.log.warn('S/MIME: draft not encrypted, so not saved', err);
    // Out of time (a large attachment), the work goes on and the next save finds it done:
    // that the composer says this save failed is enough.
    if (!(err instanceof OutOfTimeError)) draftToast(draft.composerId, 'draft.notSaved');
    return refusedDraft(draft, note);
  }
}

/**
 * The draft as it goes to the server, undefined to save it as it is, or a function that asks
 * the user first and gives the draft then.
 */
async function draftToSave(draft, note) {
  // The composer holds a draft that couldn't be opened: the note and the CMS, not the
  // text. Saving that would take the place of the draft on the server.
  const problem = await unopenedDraft(draft.body);
  if (problem || unopenedDrafts.has(draft.draftId) || besideDrafts.has(draft.composerId)) {
    return draftBeside(draft, problem ?? 'banner.undecryptable', note);
  }
  // The same in a composer that came from another window, where this page saw nothing open.
  const replaced = await replacedText(draft);
  if (await unopenedDraft(replaced) === 'banner.undecryptable') return draftBeside(draft, 'banner.undecryptable', note);
  await tickForDraft(draft.composerId, draft.draftId, replaced);
  if (settings().encryptDrafts === false || !(await encryptTicked(draft))) {
    encryptingComposers.delete(draft.composerId);
    return undefined;
  }
  const record = await draftKey(parseAddr(draft.fromEmail || '').email.toLowerCase());
  if (!record) throw new NoDraftKeyError();
  return sealDraft(draft, note, record);
}

async function sealDraft(draft, note, record) {
  const parts = (draft.attachments || []).map((att) => draftPart(att, record));
  const content = draftContent(draft, parts.map((p) => p.name));
  const cms = await blobToBytes(await smimeAuthEncrypt(content, [record.certificate], useAes128()));
  const uploaded = await Promise.all(parts.map((p) => p.upload));
  if (draft.draftId && draft.composerId && !encryptingComposers.has(draft.composerId)) {
    replacedDrafts.set(draft.draftId, { subject: draft.subject || '', composerId: draft.composerId });
  }
  return sealedDraft(draft, note, cms, uploaded);
}

/**
 * What the user writes in the composer of a draft that couldn't be opened, as a new draft:
 * encrypted with a key and Encrypt ticked, otherwise only once they agreed to plain text.
 */
async function draftBeside(draft, problem, note) {
  const id = draft.composerId ?? draft.draftId;
  let beside = besideDrafts.get(id);
  if (!beside) {
    beside = { original: draft.draftId, note: unopenedDrafts.get(draft.draftId) ?? note };
    besideDrafts.set(id, beside);
    if (besideDrafts.size > REMEMBERED_DRAFTS) besideDrafts.delete(besideDrafts.keys().next().value);
  }
  const written = writtenBeside(draft, beside.note);
  if (draft.draftId === beside.original) {
    if (!written.body && written.attachments.length === 0) {
      draftToast(draft.composerId, problem);
      return refusedDraft(draft, note);
    }
    written.draftId = undefined;
  }
  const record = await draftKey(parseAddr(draft.fromEmail || '').email.toLowerCase());
  if (record) {
    await tickEncrypt(host, composeDeps, draft.composerId);
    if ((await intentFor(draft.composerId, composeDeps)).encrypt) {
      const sealed = await sealDraft(written, note, record);
      if (!beside.told) host.toast.info(t('draft.beside'));
      beside.told = true;
      return sealed;
    }
  }
  return async () => {
    if (!(await agreedToPlain(beside, writtenState(written)))) return refusedDraft(draft, note);
    encryptingComposers.delete(draft.composerId);
    return written;
  };
}

/** What the user can change in a composer. The ids of its attachments change with every save. */
const writtenState = (draft) => JSON.stringify([
  draft.to, draft.cc, draft.bcc, draft.subject, draft.fromEmail, draft.body, draft.htmlBody,
  draft.attachments.map((att) => [att.name, att.size]),
]);

/**
 * Whether the user agreed to save without encryption. After a No, only a second save of the
 * same message (`state`) asks again: that is closing the composer or "Try again", not the
 * autosave while typing. An answer that comes after the save gave up counts for the next save.
 */
async function agreedToPlain(beside, state) {
  if (beside.plain) return true;
  if (!beside.question) {
    const again = beside.declined === undefined || beside.declined === state;
    beside.declined = state;
    if (!again) return false;
    beside.question = Promise.resolve(host.ui.confirm({ title: t('draft.plain'), message: t('draft.beside') }))
      .then((yes) => { beside.plain = yes === true; }, (err) => {
        // Not asked, so not a No: another dialog of the plugin's is open.
        beside.declined = undefined;
        host.log.warn('S/MIME: could not ask whether to save a draft unencrypted', err);
      })
      .finally(() => { beside.question = null; });
  }
  await beside.question;
  return !!beside.plain;
}

// Not the draft this plugin saved: AuthEnvelopedData's tag shows that nobody changed it
// (see smimeAuthEncrypt).
class DamagedDraftError extends Error {}
// The system's question about its keys is still open.
class SystemListPendingError extends Error {}

async function decryptDraftPart(cmsBytes, keys) {
  const result = await smimeDecrypt({ cmsBytes: normalizeCmsBytes(cmsBytes), ...keys });
  if (!result.integrity) throw new DamagedDraftError();
  return result;
}

// What the banner says about such a message says it about the draft too.
const DRAFT_OPEN_ERRORS = [
  [SmimeKeyLockedError, 'banner.locked'],
  [SmimeNoKeyError, 'banner.undecryptable'],
  [DamagedDraftError, 'banner.encryptedDamaged'],
  [OutOfTimeError, 'draft.slow'],
  [SystemListPendingError, 'banner.osPending'],
];
const DRAFT_SYSTEM_ERRORS = { cancelled: 'banner.osCancelled', locked: 'banner.osBusy' };

/** The keys to open a draft with. The user is opening it, so this may ask for the system's. */
async function draftOpeningKeys(cms, deadline) {
  const keys = await unlockedDecryptMaps();
  if (!osKeys.available() || findDecryptionCandidates(normalizeCmsBytes(cms), keys.keyRecords).length > 0) return keys;
  const { records } = await within(deadline - Date.now(), osKeys.load()).catch(() => { throw new SystemListPendingError(); });
  return osKeys.addDecryptKeys(keys, records);
}

// An attachment of an opened draft, decrypted and uploaded for the composer to send. Kept
// for a while, so a draft whose attachments took too long opens on the next try.
function openedPart(blobId, keys) {
  const known = openedParts.get(blobId);
  if (known && Date.now() - known.at < DRAFT_PART_MS) return known.upload;
  const part = { at: Date.now() };
  part.upload = (async () => {
    const raw = await host.jmap.fetchBlob(blobId);
    const file = await decryptDraftPart(bytesArrayBuffer(raw instanceof Uint8Array ? raw : new Uint8Array(raw)), keys);
    // The composer sends it under the name and type of the draft's list; the upload's own are not kept.
    const uploaded = await host.jmap.uploadBlob(bytesArrayBuffer(file.mimeBytes), 'attachment', 'application/octet-stream');
    keepFile(uploaded.blobId, file.mimeBytes);
    return uploaded;
  })();
  part.upload.catch(() => { if (openedParts.get(blobId) === part) openedParts.delete(blobId); });
  openedParts.set(blobId, part);
  return part.upload;
}

/** Ask for the passphrase of the locked key a draft is encrypted to. */
async function unlockDraftKey(keyRecordId) {
  const record = (await listKeyRecords()).find((r) => r.id === keyRecordId);
  if (!record) return false;
  return !!(await ensureKeyUnlocked(record, {
    title: record.email ? t('unlock.keyTitle', { email: record.email }) : t('unlock.title'),
    message: t('draft.note'),
    confirmLabel: t('unlock.confirm'),
  }));
}

// The webmail gives this hook 5 seconds too, not counting a dialog of the plugin's, and
// then opens the composer with the note and the CMS.
async function onBeforeEditDraft(email) {
  const pem = draftCms(email);
  if (!pem || !(await isCapable())) return undefined;
  let deadline = Date.now() + DRAFT_SAVE_MS;
  try {
    const cms = bytesArrayBuffer(new TextEncoder().encode(pem));
    let keys = await draftOpeningKeys(cms, deadline);
    let opened;
    try {
      opened = await decryptDraftPart(cms, keys);
    } catch (err) {
      if (!(err instanceof SmimeKeyLockedError) || !(await unlockDraftKey(err.keyRecordId))) throw err;
      deadline = Date.now() + DRAFT_SAVE_MS;
      keys = await unlockedDecryptMaps();
      opened = await decryptDraftPart(cms, keys);
    }
    const content = parseDraftContent(opened.mimeBytes);
    if (!content) return undefined;
    await markSessionKeysUsed(opened.keyRecordId).catch(() => {});
    const parts = new Map((email.attachments || []).filter((p) => p && p.blobId && p.name).map((p) => [p.name, p.blobId]));
    const attachments = await within(deadline - Date.now(), Promise.all(content.attachments.map(async (att) => {
      const blobId = parts.get(att.part);
      if (!blobId) throw new DamagedDraftError();
      const uploaded = await openedPart(blobId, keys);
      return {
        blobId: uploaded.blobId,
        name: att.name,
        type: att.type || 'application/octet-stream',
        size: uploaded.size,
        ...(att.cid ? { cid: att.cid } : {}),
        ...(att.disposition ? { disposition: att.disposition } : {}),
      };
    })));
    unopenedDrafts.delete(email.id);
    rememberOpenedDraft(email);
    return openedDraft(email, content, attachments);
  } catch (err) {
    rememberUnopenedDraft(email);
    const known = DRAFT_OPEN_ERRORS.find(([type]) => err instanceof type);
    if (!known) host.log.warn('S/MIME: opening an encrypted draft failed', err);
    const text = known?.[1] ?? DRAFT_SYSTEM_ERRORS[keystoreCode(err)];
    host.toast.error(text ? t(text) : t('draft.openFailed', { error: errorMessage(t, err) }));
    return undefined;
  }
}

// A draft the plugin couldn't open (key locked, or not in this browser) went into the
// composer as the note and the CMS. Sending it would hand the recipient the ciphertext, which
// no mail program opens: it goes only when the draft could be opened, into the text it holds.
// Returns what to tell the user, or null for any other text.
async function unopenedDraft(text) {
  const pem = armoredCms(text);
  if (!pem) return null;
  const der = normalizeCmsBytes(bytesArrayBuffer(new TextEncoder().encode(pem)));
  if (findDecryptionCandidates(der, [...await listKeyRecords(), ...osKeys.known()]).length > 0) return 'banner.locked';
  return holdsSealedDraft(text) ? 'banner.undecryptable' : null;
}

// ─── UI ────────────────────────────────────────────────────────────────

const composeDeps = {
  getPrefs,
  listKeyRecords: async () => [...await listKeyRecords(), ...osKeys.known()],
  mayHaveOsKeys: osKeys.unasked,
  detached: useDetachedSignature,
};

/** Render the message again past the shared result of a recent render (see shareRender). */
async function renderAfresh(emailId) {
  fresh.add(emailId);
  try { await host.storage.set(FRESH_PREFIX + emailId, true); } catch (err) { host.log.warn('S/MIME: could not store the flag for a new render', err); }
  await host.ui.rerenderEmail();
}

/** "Unlock now": every locked imported key, one passphrase prompt each, until one is cancelled. */
async function unlockLockedKeys() {
  let unlockedAny = false;
  for (const record of await listKeyRecords()) {
    const session = await getSessionKeys(record.id);
    if (session && session.decryptionKey) continue;
    const keys = await ensureKeyUnlocked(record);
    if (keys && (keys.decryptionKey || keys.signingKey)) unlockedAny = true;
    else break;
  }
  return unlockedAny;
}

/**
 * The last verdict for a message: this page's, else the stored one. None when it belongs to
 * another account's message with the same id (`part`, partOf the reader's message, tells them
 * apart where no account does); a stored one that names no account counts for the login's own.
 */
async function verdictFor(emailId, accountId, part) {
  const wanted = accountId || '';
  const fits = (verdict, account) => account === wanted && (!part || verdict.part === part);
  const known = verdicts.get(emailId);
  if (known) return fits(known, known.accountId ?? wanted) ? known : null;
  try {
    const stored = await host.storage.get(VERIFY_PREFIX + emailId);
    return stored && fits(stored, stored.accountId ?? '') ? stored : null;
  } catch { return null; }
}

/** Clicks on the reader notices. */
async function onNoticeAction(actionId, { emailId, accountId }) {
  if (!emailId) return;
  if (actionId === 'retry') await renderAfresh(emailId);
  else if (actionId === 'unlock') {
    if (await unlockLockedKeys()) await renderAfresh(emailId);
  } else if (actionId === 'details') {
    const status = await verdictFor(emailId, accountId);
    if (!status) return;
    await host.ui.openDialog({ title: t('banner.signature'), slot: 'plugin-dialog', width: 560, extraProps: { emailId, status } });
  }
}

const { DetailsDialog, SettingsSection } = makeUi(host, {
  renderAfresh,
  VERIFY_PREFIX, DEFAULT_PREFS, NOT_PRIVILEGED_MSG,
  settings, isCapable, getPrefs, setPrefs, detectSmime, ensureKeyUnlocked,
  listKeyRecords, saveKeyRecord, deleteKeyRecord, getSessionKeys, saveSessionKeys, deleteSessionKeys,
  listPublicCerts, savePublicCert, deletePublicCert, forgetCertificateAnswers,
  listTrusted, saveTrusted, deleteTrusted, adminIssuers, unverifiedFromMail, recipientAddresses,
  osKeys, FRESH_PREFIX,
  importPkcs12, unlockPrivateKey, parseCertificatePemOrDer, extractCertificateInfo, generateUUID,
  issuerCapabilities, pemCertificates,
  // The settings page runs in its own iframe; it republishes the composer's
  // Options entries so a newly imported key makes Sign / Encrypt usable.
  onKeysChanged: () => publishComposeActions(host, composeDeps),
});

// ─── Exports ───────────────────────────────────────────────────────────

// Before a send commits: if the user is signing but their key is locked,
// prompt to unlock it here rather than failing mid-send in onComposeSend.
// Returning false aborts the send cleanly — the draft and open composer are
// preserved — so a cancelled unlock never loses the message.
async function onBeforeEmailSend(email) {
  try {
    if (!email || typeof email !== 'object') return true;
    if (!(await isCapable())) return true;
    const problem = await unopenedDraft(email.textBody);
    if (problem) {
      host.toast.error(t(problem));
      return false;
    }
    await tickForMessage(email);
    // The sign intent as onComposeSend reads it: this composer's choice, else
    // the defaults. (Encrypt needs no private key.)
    const { sign } = await intentFor(email.composerId, composeDeps);
    if (!sign) return true;

    const from = parseAddr(email.fromEmail || email.from || '');
    if (!from.email) return true;
    const keyRecord = (await senderKeyRecords(from.email)).signing[0];
    if (!keyRecord) return true; // onComposeSend surfaces the "no key" message

    const session = await getSessionKeys(keyRecord.id);
    if (session && session.signingKey) return true; // already unlocked

    const unlocked = await ensureKeyUnlocked(keyRecord);
    return !!(unlocked && unlocked.signingKey); // false → cancelled/failed → abort send
  } catch (err) {
    host.log.warn('onBeforeEmailSend unlock check failed', err);
    return true; // never block a send on an unexpected error here
  }
}

export const hooks = {
  onBeforeEmailSend,
  onComposeSend,
  onRenderEmailBody,
  onBeforeDraftAutoSave,
  onDraftAutoSave,
  onBeforeEditDraft,
  // Wipe unlocked keys from the shared session store on sign-out / account switch.
  async onAfterLogout() {
    osKeys.forget();
    forgetRenders();
    forgetDrafts();
    forgetVerdicts();
    forgetAccount();
    if (settings().lockOnLogout === false) return;
    forgetRebuiltKeys();
    try { await clearSessionKeys(); } catch (err) { host.log.warn('clearSessionKeys failed', err); }
  },
  async onAccountSwitch() {
    osKeys.forget();
    forgetRenders();
    forgetDrafts();
    forgetVerdicts();
    forgetAccount();
    if (settings().lockOnLogout === false) return;
    forgetRebuiltKeys();
    try { await clearSessionKeys(); } catch (err) { host.log.warn('clearSessionKeys failed', err); }
  },
  async onAction(click) {
    if (!(await isCapable())) return;
    if (click?.surface === 'reader-notices') {
      await onNoticeAction(click.actionId, click.context || {});
      return;
    }
    await handleComposeAction(host, composeDeps, click || {});
    // Drafts need the certificate: with keys in the system store only, this is the click to
    // ask for them after.
    if (click?.actionId === 'encrypt' && osKeys.unasked() && settings().encryptDrafts !== false
      && (await intentFor(click.context?.composerId, composeDeps)).encrypt && (await listKeyRecords()).length === 0) void osKeys.loadPatiently();
  },
  // Each message the reader shows: its last verdict at once, else a guess from the
  // header until the render hook has this opening's.
  async onReaderNotices(_notices, { email } = {}) {
    if (!email?.id || !(await isCapable())) return [];
    accounts.set(email.id, email.accountId);
    if (accounts.size > REMEMBERED_VERDICTS) accounts.delete(accounts.keys().next().value);
    const status = (await verdictFor(email.id, email.accountId, partOf(email.attachments))) ?? guessFromHeaders(email, detectSmime);
    return noticesFor(status, t);
  },
  // Removed by the user or the administrator: the keys and the trust store go too.
  async onUninstall() {
    forgetRebuiltKeys();
    try { await clearSessionKeys(); } catch { /* the databases go below */ }
    for (const name of ['smime-plugin-store', 'smime-plugin-trust']) {
      try { globalThis.indexedDB?.deleteDatabase(name); } catch (err) { host.log.warn(`S/MIME: could not delete ${name}`, err); }
    }
  },
};

export const slots = {
  'plugin-dialog': { component: DetailsDialog },
  'settings-section': { component: SettingsSection, order: 100 },
};

// Unlocked keys sit in a store on disk (key-storage.js), so they don't outlive the page:
// the store is wiped when the page goes away (closing the tab, reloading, leaving), and a
// key nobody used for 30 minutes is locked, also while the page just stays open. Runs in
// the background instance only (activate), not in each slot frame, which come and go
// with the page's views. The store is shared by the webmail's tabs, so closing one tab
// locks the keys in the others too.
const IDLE_SWEEP_MS = 60_000;
let sessionKept = false;

function keepSessionShort(api) {
  if (sessionKept) return;
  sessionKept = true;
  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('pagehide', () => {
      forgetRebuiltKeys();
      void clearSessionKeys().catch(() => {});
    });
  }
  const timer = setInterval(() => {
    void lockIdleSessionKeys()
      .then((locked) => { if (locked > 0) forgetRebuiltKeys(); })
      .catch((err) => api.log.warn('S/MIME: locking idle keys failed', err));
  }, IDLE_SWEEP_MS);
  timer?.unref?.();
}

export async function activate(api) {
  // Bail out gracefully if we're not in the privileged (same-origin) tier — do
  // NOT throw, or the circuit breaker disables the plugin after a raw IDB error.
  if (!(await isCapable())) {
    api.log.error(NOT_PRIVILEGED_MSG);
    try { api.toast.error(api.i18n.t('activate.notPrivileged')); } catch { /* ignore */ }
    return;
  }
  // Enforce session scope for unlocked keys: wipe any left over from a prior
  // app session at boot (mirrors the native "in-memory, cleared on reload").
  forgetRebuiltKeys();
  try { await clearSessionKeys(); } catch (err) { api.log.warn('S/MIME: clearSessionKeys failed', err); }
  keepSessionShort(api);
  void clearFreshFlags().catch(() => {});
  void pruneVerdicts();
  let keyCount = 0;
  try { keyCount = (await listKeyRecords()).length; } catch (err) { api.log.warn('S/MIME: listKeyRecords failed', err); }
  try { await publishComposeActions(api, composeDeps); } catch (err) { api.log.warn('S/MIME: setActions failed', err); }
  // The signature format names itself in the Sign entry: redraw it when it changes.
  api.plugin.onSettingsChange(() => { void publishComposeActions(api, composeDeps).catch(() => {}); });
  // New defaults in Settings: what new composers start with.
  api.storage.onChange(PREFS_KEY, () => { void publishComposeActions(api, composeDeps).catch(() => {}); });
  // 1.x kept one Sign / Encrypt choice for all composers; each has its own now.
  void Promise.resolve(api.storage.remove(INTENT_KEY)).catch(() => {});
  // The Options entries carry translated labels: redraw them in the new language.
  api.i18n.onLocaleChange?.(() => { void publishComposeActions(api, composeDeps).catch(() => {}); });
  api.log.info(`S/MIME plugin activated (${keyCount} key${keyCount === 1 ? '' : 's'} imported)`);
}
