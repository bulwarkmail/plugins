// The plugin's own UI, drawn with the app's UI kit:
//   - DetailsDialog: a signed message's certificate details (the reader
//     notices themselves are data, notices.js)
//   - SettingsSection: key import, unlock/lock, recipient certificates,
//     defaults for new messages
// Sign / Encrypt in the composer are Options menu items (compose-actions.js).
//
// Built from a factory so tests can hand in a fake host and fake key storage;
// src/index.js passes the real ones. Every visible string comes from the
// manifest's locales through `t` (api.i18n.t).

import * as React from 'react';
import {
  Alert, Button, Icon, List, ListRow, Badge,
  Row, RowAction, Section, SettingRow, Stack, Switch, Text,
} from '@plugin-host/ui';
import { errorMessage, errorText, localeOf, translator } from './i18n.js';

const h = React.createElement;
const { useState, useEffect, useCallback, useRef } = React;

export function fmtDate(iso, locale) {
  try { return new Date(iso).toLocaleDateString(locale); } catch { return iso; }
}
export function fmtDateTime(iso, locale) {
  try { return new Date(iso).toLocaleString(locale); } catch { return iso; }
}
export function isExpired(iso) {
  try { return new Date(iso).getTime() < Date.now(); } catch { return false; }
}

// Checks behind the signature verdict. Older persisted statuses lack some fields; those are skipped.
export function signatureChecks(status, t, locale) {
  const checks = [];
  const cert = status.signerCert;
  if (!cert) {
    checks.push({ tone: 'bad', text: status.signatureError ? errorText(t, status.signatureError) : t('check.noSignerCertificate') });
    return checks;
  }
  if (status.cryptoValid === true) {
    checks.push({ tone: 'ok', text: t('check.unchanged') });
  } else if (status.cryptoValid === false) {
    checks.push({
      tone: 'bad',
      text: status.verifyError
        ? t('check.verifyFailed', { error: errorText(t, status.verifyError) })
        : t('check.changed'),
    });
  }
  // Older statuses lack certExpired/certNotYetValid; work them out from the dates
  // like verifyStatus does, rather than calling an expired certificate valid.
  const certExpired = status.certExpired ?? isExpired(cert.notAfter);
  const certNotYetValid = status.certNotYetValid ?? new Date(cert.notBefore).getTime() > Date.now();
  if (status.certExpiredSince) checks.push({ tone: 'info', text: t('check.expiredSince') });
  else if (certExpired) checks.push({ tone: 'bad', text: t('check.expired', { date: fmtDateTime(cert.notAfter, locale) }) });
  else if (certNotYetValid) checks.push({ tone: 'bad', text: t('check.notYetValid', { date: fmtDateTime(cert.notBefore, locale) }) });
  else checks.push({ tone: 'ok', text: t('check.validUntil', { date: fmtDate(cert.notAfter, locale) }) });

  // The From address against every address the certificate names.
  const emails = cert.emails || (cert.email ? [cert.email] : []);
  const reasons = Array.isArray(status.trustReasons) ? status.trustReasons : [];
  if (status.signerEmailMatch === true) {
    checks.push({ tone: 'ok', text: t('check.senderMatch', { email: status.fromEmail || cert.email }) });
  } else if (status.signerEmailMatch === false || reasons.includes('from')) {
    checks.push({
      tone: 'warn',
      text: emails.length === 0 ? t('certificates.noEmail')
        : status.fromEmail ? t('check.senderMismatch', { signer: emails.join(', '), from: status.fromEmail })
          : t('check.senderMismatchUnknown'),
    });
  }

  // Who vouches for the certificate (trust.js). A status stored by an older version has
  // none of this and reads as not verified.
  if (status.trustedVia === 'issuer') {
    checks.push({ tone: 'ok', text: t('check.issuerTrusted', { issuer: status.trustAnchor || cert.issuer || '' }) });
  } else if (status.trustedVia === 'signer') {
    checks.push({ tone: 'ok', text: t('check.signerTrusted') });
  } else if (status.selfSigned || reasons.includes('self')) {
    checks.push({ tone: 'warn', text: t('check.selfSigned') });
  } else {
    checks.push({ tone: 'warn', text: t('check.issuerUntrusted') });
  }
  if (reasons.includes('constraints')) checks.push({ tone: 'warn', text: t('check.nameConstraints') });
  if (reasons.includes('limit')) checks.push({ tone: 'warn', text: t('check.pathLimit') });
  if (reasons.includes('usage')) checks.push({ tone: 'warn', text: t('check.usage') });
  if (reasons.includes('digest')) checks.push({ tone: 'warn', text: t('check.weakDigest') });
  if (reasons.includes('weakKey')) checks.push({ tone: 'warn', text: t('check.weakKey') });
  checks.push({ tone: 'info', text: t('check.revocation') });
  return checks;
}

/**
 * Whether the details offer "Trust this certificate": the signature is intact and the
 * only thing missing is someone vouching for the certificate. Trusting it would not help
 * with another From address, a usage or a weak digest, so it isn't offered then.
 */
export function canTrust(status) {
  const reasons = status.trustReasons;
  return status.signatureValid === true && status.signerVerified !== true && status.trustedVia !== 'signer'
    && Array.isArray(reasons) && reasons.length > 0 && reasons.every((r) => r === 'issuer' || r === 'self')
    && !!status.signerCert?.fingerprint;
}

export function certificateFields(status, t, locale) {
  const cert = status.signerCert || {};
  const fields = [
    [t('field.subject'), cert.subject],
    [t('field.email'), cert.email],
    [t('field.issuer'), cert.issuer],
    [t('field.valid'), cert.notBefore && cert.notAfter ? `${fmtDateTime(cert.notBefore, locale)} – ${fmtDateTime(cert.notAfter, locale)}` : null],
    [t('field.algorithm'), cert.algorithm],
    [t('field.serial'), cert.serialNumber],
    ['SHA-256', cert.fingerprint],
    [t('field.format'), status.format === 'detached' ? t('format.detached')
      : status.format === 'opaque' ? t('format.opaque') : null],
  ];
  return fields.filter(([, v]) => v);
}

const CHECK_ICON = { ok: 'circle-check', bad: 'circle-x', warn: 'alert-triangle', info: 'info-circle' };
const CHECK_TONE = { ok: 'success', bad: 'danger', warn: 'default', info: 'muted' };

function SignatureDetails({ status, t, locale, onTrust, busy }) {
  return h(Stack, { gap: 3 },
    h(Stack, { gap: 1 },
      signatureChecks(status, t, locale).map((c, i) => h(Row, { key: i, gap: 2, wrap: false, align: 'start' },
        h(Icon, { name: CHECK_ICON[c.tone], size: 'sm' }),
        h(Text, { tone: CHECK_TONE[c.tone] }, c.text),
      )),
    ),
    h(Stack, { gap: 1 },
      certificateFields(status, t, locale).map(([k, v]) => h(Row, { key: k, gap: 2, wrap: false, align: 'baseline' },
        h(Text, { size: 'xs', tone: 'muted' }, k),
        // The Stack may get narrower than its text, so a fingerprint, which has no
        // place to break a line, wraps in it instead of running past the panel.
        h(Row, { grow: true }, h(Stack, { gap: 0 }, h(Text, { size: 'xs' }, v))),
      )),
    ),
    onTrust && canTrust(status) && h(Row, null,
      h(Button, { size: 'sm', variant: 'secondary', icon: 'shield-check', busy, onClick: onTrust }, t('banner.trust'))),
  );
}

// The common name of a "CN=…, O=…" name, else the whole name.
function commonName(name) {
  const m = String(name || '').match(/(?:^|,\s*)CN=([^,]+)/);
  return m ? m[1].trim() : String(name || '');
}

// Stored by the render hook when the OS's store had no answer for it. Each comes with a way to retry.
const OS_DECRYPT_BANNERS = {
  'os-cancelled': 'banner.osCancelled',
  'os-busy': 'banner.osBusy',
  'os-pending': 'banner.osPending',
};
/**
 * The info bars for a stored verify status. Exported for tests. Callers may still pass
 * `warnSelfSigned` (the former setting); it changes nothing.
 */
export function bannerRows(status, { t } = {}) {
  const rows = [];
  if (status.isEncrypted) {
    const eyebrow = t('banner.encryption');
    if (status.decryptionSuccess) rows.push({ icon: 'lock-open', eyebrow, text: t('banner.decrypted'), tone: 'success' });
    else if (status.decryptionError === 'locked') rows.push({ icon: 'lock', eyebrow, text: t('banner.locked'), tone: 'warning', action: 'unlock' });
    else if (status.decryptionError === 'os-ask') rows.push({ icon: 'lock', eyebrow, text: t('banner.osAsk'), tone: 'info', action: 'retry', actionLabel: 'banner.openWithSystem' });
    else if (OS_DECRYPT_BANNERS[status.decryptionError]) rows.push({ icon: 'lock', eyebrow, text: t(OS_DECRYPT_BANNERS[status.decryptionError]), tone: 'warning', action: 'retry' });
    else if (status.decryptionError === 'os-list-denied') rows.push({ icon: 'lock', eyebrow, text: t('banner.osListDenied'), tone: 'warning' });
    // Not opened because its structure can't be relied on: no key would have helped.
    else if (status.decryptionError === 'damaged') rows.push({ icon: 'lock', eyebrow, text: t('banner.encryptedDamaged'), tone: 'destructive' });
    else if (status.decryptionError) {
      // As smime-decrypt.js UnsupportedAlgorithmError words it.
      const algorithm = String(status.decryptionError).match(/^Unsupported encryption algorithm (.+)$/)?.[1];
      const text = algorithm ? t('banner.unsupportedAlgorithm', { algorithm }) : t('banner.undecryptable');
      rows.push({ icon: 'lock', eyebrow, text, tone: 'destructive' });
    }
    else rows.push({ icon: 'lock', eyebrow, text: t('banner.encrypted'), tone: 'info' });
    if (status.noIntegrity) rows.push({ icon: 'alert-triangle', eyebrow, text: t('banner.noIntegrity'), tone: 'warning' });
  }
  if (status.isSigned || status.signerCert) {
    const eyebrow = t('banner.signature');
    if (status.signatureValid && status.signerVerified === true) {
      // Verified (trust.js): a trusted issuer or a trusted certificate, and the From address is
      // one of the certificate's.
      const email = status.fromEmail || (status.signerCert && status.signerCert.email) || '';
      rows.push({ icon: 'shield-check', eyebrow, text: t('banner.validBy', { email }), tone: 'success', details: true });
    } else if (status.signatureValid) {
      // The signature matches the content, but nobody the user trusts vouches for the signer,
      // or the certificate doesn't fit this mail. No setting makes this green; the details say why.
      rows.push({ icon: 'shield-exclamation', eyebrow, text: t('banner.unverified'), tone: 'warning', details: true });
    } else if (status.signatureError) {
      rows.push({ icon: 'shield-exclamation', eyebrow, text: t('banner.invalid', { error: errorText(t, status.signatureError) }), tone: 'destructive', details: !!status.signerCert });
    } else {
      // No verdict yet (the guess from the header): nothing about it reads as checked.
      rows.push({ icon: 'signature', eyebrow, text: t('banner.signed'), tone: 'info' });
    }
    if (status.signatureValid && status.certExpiredSince) rows.push({ icon: 'info-circle', eyebrow, text: t('check.expiredSince'), tone: 'info' });
  }
  // Only a part below the top level is signed: unverified, and the rest of the message is outside it.
  if (status.partlySigned) rows.push({ icon: 'alert-triangle', eyebrow: t('banner.signature'), text: t('banner.partlySigned'), tone: 'warning' });
  if (status.unsupportedReason) rows.push({ icon: 'info-circle', eyebrow: 'S/MIME', text: errorText(t, status.unsupportedReason), tone: 'info' });
  return rows;
}

export function makeUi(host, deps) {
  const t = translator(host);

  /**
   * The certificate details of a signed message, in the plugin's dialog
   * (the reader notice's "Show certificate details"): the checks, the
   * certificate's fields and "Trust this certificate". `status` is the
   * render hook's verdict.
   */
  function DetailsDialog(props) {
    const status = props && props.status;
    const emailId = props && props.emailId;
    const [busy, setBusy] = useState(false);

    // Keeps the signer certificate's fingerprint as a trusted signer certificate, after
    // the user saw which addresses and which fingerprint, and verifies the message again.
    const trustSigner = useCallback(async () => {
      const cert = status && status.signerCert;
      if (!cert || !cert.fingerprint || !deps.saveTrusted) return;
      const emails = (cert.emails || [cert.email]).filter(Boolean);
      const ok = await host.ui.confirm({
        title: t('trust.title'),
        message: t('trust.message', { emails: emails.join(', '), fingerprint: cert.fingerprint }),
        confirmLabel: t('trust.confirm'),
      });
      if (!ok) return;
      setBusy(true);
      try {
        await deps.saveTrusted({
          id: deps.generateUUID(),
          kind: 'signer',
          fingerprint: cert.fingerprint,
          subject: cert.subject,
          issuer: cert.issuer,
          notBefore: cert.notBefore,
          notAfter: cert.notAfter,
          emails,
          addedAt: Date.now(),
        });
        if (emailId) await deps.renderAfresh(emailId);
        props.onResult?.('trusted');
      } finally {
        setBusy(false);
      }
    }, [status, emailId]);

    if (!status) return null;
    return h(SignatureDetails, { status, t, locale: localeOf(host), onTrust: deps.saveTrusted ? trustSigner : null, busy });
  }

  function SettingsSection() {
    const [keys, setKeys] = useState([]);
    const [certs, setCerts] = useState([]);
    const [prefs, setPrefsState] = useState(deps.DEFAULT_PREFS);
    const [unlocked, setUnlocked] = useState({}); // id -> bool
    const [osRecords, setOsRecords] = useState([]);
    const [osState, setOsState] = useState('idle');
    const [busy, setBusy] = useState(false);
    const [capable, setCapable] = useState(true);
    const [trusted, setTrusted] = useState([]);
    const [adminTrusted, setAdminTrusted] = useState([]);
    // Ids of recipient certificates from signed messages that nobody the user trusts vouches for.
    const [unverified, setUnverified] = useState(new Set());
    const fileRef = useRef(null);
    const certFileRef = useRef(null);
    const issuerFileRef = useRef(null);

    // The admin's trusted issuers, read from their PEM text for the list.
    const describeAdminIssuers = useCallback(async () => {
      const out = [];
      for (const der of (await deps.adminIssuers?.()) || []) {
        try {
          const cert = deps.parseCertificatePemOrDer(der);
          out.push(await deps.extractCertificateInfo(cert, cert.toSchema(true).toBER(false)));
        } catch { /* not a certificate: not listed */ }
      }
      return out;
    }, []);

    const refresh = useCallback(async () => {
      if (!(await deps.isCapable())) { setCapable(false); return; }
      const [k, c, p, tr, admin] = await Promise.all([
        deps.listKeyRecords(), deps.listPublicCerts(), deps.getPrefs(),
        deps.listTrusted ? deps.listTrusted() : [], describeAdminIssuers(),
      ]);
      setKeys(k); setPrefsState(p);
      setCerts(c.map((cert) => ({ ...cert, addresses: deps.recipientAddresses?.(cert) || [cert.email].filter(Boolean) })));
      setTrusted(tr); setAdminTrusted(admin);
      setUnverified(deps.unverifiedFromMail ? await deps.unverifiedFromMail(c) : new Set());
      const u = {};
      for (const rec of k) u[rec.id] = !!(await deps.getSessionKeys(rec.id));
      setUnlocked(u);
    }, [describeAdminIssuers]);

    // Keys changed: reload the list and let the composer's Options menu know.
    const changed = useCallback(async () => {
      await refresh();
      try { await deps.onKeysChanged?.(); } catch { /* the menu catches up on the next composer */ }
    }, [refresh]);

    // OS keys are listed here, when the page opens: the list can bring up the shell's
    // consent dialog, so it isn't done at plugin start. Waits out a slow answer.
    const loadOsKeys = useCallback(async (again) => {
      if (!deps.osKeys?.available()) return;
      setOsState('loading');
      const { records, state } = await (again ? deps.osKeys.refresh() : deps.osKeys.loadPatiently());
      setOsRecords(records);
      setOsState(state);
      try { await deps.onKeysChanged?.(); } catch { /* the menu catches up on the next composer */ }
    }, []);

    useEffect(() => { void refresh(); void loadOsKeys(false); }, [refresh, loadOsKeys]);

    if (!capable) {
      return h(Alert, { tone: 'danger', icon: 'alert-triangle' },
        h(Text, { weight: 'medium', tone: 'danger' }, t('settings.notActive')),
        h(Text, { tone: 'danger' }, t('settings.notPrivileged')));
    }

    async function importKeyFile() {
      const file = fileRef.current && fileRef.current.files && fileRef.current.files[0];
      if (!file) return;
      const answers = await host.ui.prompt({
        title: t('import.title'),
        message: t('import.message', { file: file.name }),
        confirmLabel: t('import.confirm'),
        fields: [
          { name: 'p12pass', label: t('import.filePassphrase'), type: 'password', placeholder: t('import.filePassphraseHint') },
          { name: 'storagePass', label: t('import.storagePassphrase'), type: 'password', required: true },
        ],
      });
      if (fileRef.current) fileRef.current.value = '';
      if (!answers) return; // cancelled
      const p12pass = answers.p12pass || '';
      const storagePass = answers.storagePass || '';
      if (!storagePass) { host.toast.error(t('import.storagePassphraseRequired')); return; }
      setBusy(true);
      try {
        const buf = await file.arrayBuffer();
        const { keyRecords } = await deps.importPkcs12(buf, p12pass, storagePass);
        for (const record of keyRecords) await deps.saveKeyRecord(record);
        const email = [...new Set(keyRecords.map((r) => r.email).filter(Boolean))].join(', ');
        host.toast.success(email ? t('import.done', { email }) : t('import.doneNoEmail'));
        await changed();
      } catch (err) {
        host.toast.error(t('import.failed', { error: errorMessage(t, err) }));
      } finally {
        setBusy(false);
      }
    }

    async function unlock(rec) {
      // The dialog tries the passphrase before it closes; a wrong one is said under the field.
      let unlocked = false;
      const answers = await host.ui.prompt({
        title: rec.email ? t('unlock.keyTitle', { email: rec.email }) : t('unlock.title'),
        confirmLabel: t('unlock.confirm'),
        fields: [
          { name: 'pass', label: t('unlock.keyPassphrase'), type: 'password', required: true },
        ],
        validate: async ({ pass }) => {
          try {
            const { signingKey, decryptionKey, sealedPkcs8 } = await deps.unlockPrivateKey(rec, pass || '');
            await deps.saveSessionKeys({ id: rec.id, signingKey, decryptionKey, sealedPkcs8 });
            unlocked = true;
            return null;
          } catch (err) {
            return { pass: err && err.message ? errorMessage(t, err) : t('unlock.failed') };
          }
        },
      });
      if (!answers || !unlocked) return; // cancelled
      host.toast.success(rec.email ? t('unlock.done', { email: rec.email }) : t('unlock.doneNoEmail'));
      await refresh();
    }

    async function lock(rec) {
      await deps.deleteSessionKeys(rec.id);
      host.toast.info(rec.email ? t('lock.done', { email: rec.email }) : t('lock.doneNoEmail'));
      await refresh();
    }

    async function removeKey(rec) {
      const message = rec.email ? t('delete.message', { email: rec.email }) : t('delete.messageNoEmail');
      // Encrypted drafts (drafts.js) are encrypted to this key, and only to it, also when the
      // setting is off by now.
      const drafts = t('delete.drafts');
      const ok = await host.ui.confirm({
        title: t('delete.title'),
        message: `${message}${/[。！？]$/.test(message) ? '' : ' '}${drafts}`,
        danger: true,
        confirmLabel: t('delete.confirm'),
      });
      if (!ok) return;
      await deps.deleteSessionKeys(rec.id);
      await deps.deleteKeyRecord(rec.id);
      host.toast.success(t('delete.done'));
      await changed();
    }

    // The certificates in a picked file: a PEM file may hold several, a DER file holds one.
    // `onDamaged` gets the error of each one that can't be read.
    function readCertificates(buf, onDamaged) {
      const pem = deps.pemCertificates(new TextDecoder().decode(buf), onDamaged);
      return (pem.length ? pem : [buf]).flatMap((der) => {
        try { return [deps.parseCertificatePemOrDer(der)]; } catch (err) { onDamaged(err); return []; }
      });
    }

    // Everyone's certificate in the file. Left out are certificates without an address, and in
    // a file with several the issuers, except a self-signed one that issued none of the others:
    // people's own are often marked as an issuer's too. A damaged certificate doesn't keep the
    // others out, and is said.
    async function importCertFile() {
      const file = certFileRef.current && certFileRef.current.files && certFileRef.current.files[0];
      if (!file) return;
      setBusy(true);
      try {
        const buf = await file.arrayBuffer();
        const found = new Map();
        let damaged = null;
        for (const cert of readCertificates(buf, (err) => { damaged ??= err; })) {
          const der = cert.toSchema(true).toBER(false);
          const info = await deps.extractCertificateInfo(cert, der);
          found.set(info.fingerprint, { der, info, isCa: deps.issuerCapabilities(cert).isCa });
        }
        const all = [...found.values()];
        const isIssuer = ({ isCa, info }) => isCa && all.length > 1
          && (info.issuer !== info.subject || all.some((other) => other.info.issuer === info.subject && other.info.subject !== info.subject));
        const people = all.filter((c) => c.info.emailAddresses[0] && !isIssuer(c));
        if (people.length === 0) throw damaged ?? new Error(t('certificates.noEmail'));
        for (const { der, info } of people) {
          await deps.forgetCertificateAnswers?.(info.fingerprint);
          await deps.savePublicCert({
            id: deps.generateUUID(),
            email: info.emailAddresses[0].toLowerCase(),
            certificate: der,
            issuer: info.issuer,
            subject: info.subject,
            notBefore: info.notBefore,
            notAfter: info.notAfter,
            fingerprint: info.fingerprint,
            source: 'manual',
          });
        }
        host.toast.success(t('certificates.imported', { email: [...new Set(people.flatMap((c) => c.info.emailAddresses))].join(', ') }));
        if (damaged) host.toast.error(t('certificates.importFailed', { error: errorMessage(t, damaged) }));
        await refresh();
      } catch (err) {
        host.toast.error(t('certificates.importFailed', { error: errorMessage(t, err) }));
      } finally {
        if (certFileRef.current) certFileRef.current.value = '';
        setBusy(false);
      }
    }

    // An answer about using the certificate goes with it: imported again, it is asked again.
    async function removeCert(c) {
      await deps.deletePublicCert(c.id);
      await deps.forgetCertificateAnswers?.(c.fingerprint);
      await refresh();
    }

    async function removeUnverified() {
      for (const c of certs) if (unverified.has(c.id)) await deps.deletePublicCert(c.id);
      await refresh();
    }

    // Only certificates that may issue certificates are kept as issuers.
    async function importIssuerFile() {
      const file = issuerFileRef.current && issuerFileRef.current.files && issuerFileRef.current.files[0];
      if (!file) return;
      setBusy(true);
      try {
        const buf = await file.arrayBuffer();
        const known = new Set(trusted.filter((r) => r.kind === 'issuer').map((r) => r.fingerprint));
        const added = [];
        // A CA with name constraints is refused: they aren't checked, so it would vouch beyond them.
        let constrained = false;
        // The user picked this file: a damaged certificate in it is said, not left out.
        for (const cert of readCertificates(buf, (err) => { throw err; })) {
          const caps = deps.issuerCapabilities(cert);
          if (caps.constrained && caps.isCa) constrained = true;
          if (!caps.canIssue) continue;
          const bytes = cert.toSchema(true).toBER(false);
          const info = await deps.extractCertificateInfo(cert, bytes);
          added.push(commonName(info.subject));
          if (known.has(info.fingerprint)) continue;
          known.add(info.fingerprint);
          await deps.saveTrusted({
            id: deps.generateUUID(),
            kind: 'issuer',
            certificate: bytes,
            fingerprint: info.fingerprint,
            subject: info.subject,
            issuer: info.issuer,
            notBefore: info.notBefore,
            notAfter: info.notAfter,
            addedAt: Date.now(),
          });
        }
        if (added.length === 0) throw new Error(t(constrained ? 'issuers.nameConstraints' : 'issuers.notCa'));
        host.toast.success(t('issuers.added', { name: added.join(', ') }));
        await refresh();
      } catch (err) {
        host.toast.error(t('issuers.failed', { error: errorMessage(t, err) }));
      } finally {
        if (issuerFileRef.current) issuerFileRef.current.value = '';
        setBusy(false);
      }
    }

    async function removeTrusted(r) {
      await deps.deleteTrusted(r.id);
      await refresh();
    }

    async function setPref(key, value) {
      const next = { ...prefs, [key]: value };
      setPrefsState(next);
      await deps.setPrefs(next);
      try { await deps.onKeysChanged?.(); } catch { /* ignore */ }
    }

    const locale = localeOf(host);
    const keyDetails = (rec) => [
      rec.algorithm,
      t('keys.valid', { from: fmtDate(rec.notBefore, locale), until: fmtDate(rec.notAfter, locale) }),
      rec.capabilities && rec.capabilities.canSign ? t('keys.canSign') : '',
      rec.capabilities && rec.capabilities.canEncrypt ? t('keys.canEncrypt') : '',
    ].filter(Boolean).join(' · ');
    const osKeyDetails = (rec) => [
      rec.osSource === 'smartcard' ? t('keys.smartcard') : '',
      rec.algorithm,
      t('keys.valid', { from: fmtDate(rec.notBefore, locale), until: fmtDate(rec.notAfter, locale) }),
      rec.capabilities.canSign ? t('keys.canSign') : '',
      rec.capabilities.canEncrypt ? t('keys.canEncrypt') : '',
      rec.capabilities.canSign && !rec.capabilities.canEncrypt ? t('keys.signOnly') : '',
    ].filter(Boolean).join(' · ');
    const trustedDetails = (r) => [
      r.notBefore && r.notAfter ? t('keys.valid', { from: fmtDate(r.notBefore, locale), until: fmtDate(r.notAfter, locale) }) : '',
      r.fingerprint ? `SHA-256 ${r.fingerprint}` : '',
    ].filter(Boolean).join(' · ');
    const SOURCE_KEYS = { manual: 'certificates.sourceManual', 'signed-email': 'certificates.sourceSignedEmail' };
    const source = (c) => (unverified.has(c.id) ? t('certificates.sourceUnverified')
      : SOURCE_KEYS[c.source] ? t(SOURCE_KEYS[c.source]) : c.source);

    // The browser's file picker stays hidden; the kit button opens it.
    const picker = (ref, accept, onChange, label) => h('input', {
      ref, type: 'file', accept, onChange, hidden: true, 'aria-label': label,
    });

    return h(Stack, { gap: 6 },
      h(Section, {
        title: t('keys.title'),
        description: t('keys.description'),
      },
      picker(fileRef, '.p12,.pfx', importKeyFile, t('keys.file')),
      deps.osKeys?.available() && h(Text, { tone: 'muted' }, t('keys.systemHint')),
      h(Text, { tone: 'muted' }, t('keys.sessionNote')),
      h(Row, null,
        h(Button, { icon: 'upload', busy, onClick: () => fileRef.current && fileRef.current.click() }, t('keys.import')),
        deps.osKeys?.available() && h(Button, {
          variant: 'secondary', icon: 'refresh', busy: osState === 'loading', onClick: () => loadOsKeys(true),
        }, t('keys.systemRefresh'))),
      osState === 'denied' && h(Alert, { tone: 'warning', icon: 'alert-triangle' }, h(Text, null, t('keys.systemDenied'))),
      (osState === 'failed' || osState === 'pending' || osState === 'busy') && h(Alert, { tone: 'warning', icon: 'alert-triangle' }, h(Text, null, t('keys.systemFailed'))),
      keys.length === 0 && osRecords.length === 0
        ? h(Text, { tone: 'muted' }, t('keys.empty'))
        : h(List, { label: t('keys.title') },
          // No unlock and no delete: the key isn't ours, and the OS asks for itself.
          osRecords.map((rec) => h(ListRow, {
            key: rec.id,
            icon: h(Icon, { name: 'certificate' }),
            title: h(Row, { gap: 2, wrap: false },
              h('span', null, rec.email || rec.subject || t('keys.unnamed')),
              isExpired(rec.notAfter) && h(Badge, { tone: 'danger' }, t('badge.expired')),
              h(Badge, { tone: 'info' }, t('keys.fromSystem'))),
            subtitle: osKeyDetails(rec),
          })),
          keys.map((rec) => h(ListRow, {
            key: rec.id,
            icon: h(Icon, { name: unlocked[rec.id] ? 'lock-open' : 'lock' }),
            title: h(Row, { gap: 2, wrap: false },
              h('span', null, rec.email || rec.subject || t('keys.unnamed')),
              isExpired(rec.notAfter) && h(Badge, { tone: 'danger' }, t('badge.expired')),
              unlocked[rec.id] && h(Badge, { tone: 'success' }, t('badge.unlocked'))),
            subtitle: keyDetails(rec),
            actions: h(React.Fragment, null,
              unlocked[rec.id]
                ? h(Button, { size: 'sm', variant: 'secondary', disabled: busy, onClick: () => lock(rec) }, t('keys.lock'))
                : h(Button, { size: 'sm', variant: 'secondary', disabled: busy, onClick: () => unlock(rec) }, t('unlock.confirm')),
              h(RowAction, { icon: 'trash', label: t('keys.delete'), danger: true, onClick: () => removeKey(rec) })),
          })),
        ),
      ),

      h(Section, {
        title: t('certificates.title'),
        description: t('certificates.description'),
      },
      picker(certFileRef, '.pem,.crt,.cer,.der', importCertFile, t('certificates.file')),
      h(Row, null,
        h(Button, { variant: 'secondary', icon: 'upload', busy, onClick: () => certFileRef.current && certFileRef.current.click() }, t('certificates.import')),
        unverified.size > 0 && h(Button, { variant: 'secondary', icon: 'trash', busy, onClick: removeUnverified }, t('certificates.removeUnverified'))),
      certs.length === 0
        ? h(Text, { tone: 'muted' }, t('certificates.empty'))
        : h(List, { label: t('certificates.title') },
          certs.map((c) => h(ListRow, {
            key: c.id,
            icon: h(Icon, { name: 'certificate' }),
            title: h(Row, { gap: 2, wrap: false },
              h('span', null, c.addresses.join(', ') || c.subject),
              isExpired(c.notAfter) && h(Badge, { tone: 'danger' }, t('badge.expired'))),
            subtitle: [source(c), t('certificates.expires', { date: fmtDate(c.notAfter, locale) })].filter(Boolean).join(' · '),
            actions: h(RowAction, { icon: 'trash', label: t('certificates.remove'), danger: true, onClick: () => removeCert(c) }),
          })),
        ),
      ),

      h(Section, {
        title: t('issuers.title'),
        description: t('issuers.description'),
      },
      picker(issuerFileRef, '.pem,.crt,.cer,.der', importIssuerFile, t('issuers.file')),
      h(Row, null,
        h(Button, { variant: 'secondary', icon: 'upload', busy, onClick: () => issuerFileRef.current && issuerFileRef.current.click() }, t('issuers.import'))),
      trusted.length === 0 && adminTrusted.length === 0
        ? h(Text, { tone: 'muted' }, t('issuers.empty'))
        : h(List, { label: t('issuers.title') },
          adminTrusted.map((info) => h(ListRow, {
            key: `admin-${info.fingerprint}`,
            icon: h(Icon, { name: 'certificate' }),
            title: h(Row, { gap: 2, wrap: false },
              h('span', null, commonName(info.subject)),
              isExpired(info.notAfter) && h(Badge, { tone: 'danger' }, t('badge.expired')),
              h(Badge, { tone: 'info' }, t('issuers.fromAdmin'))),
            subtitle: trustedDetails(info),
          })),
          trusted.map((r) => h(ListRow, {
            key: r.id,
            icon: h(Icon, { name: r.kind === 'signer' ? 'shield-check' : 'certificate' }),
            title: h(Row, { gap: 2, wrap: false },
              h('span', null, r.kind === 'signer' && r.emails?.length ? r.emails.join(', ') : commonName(r.subject)),
              isExpired(r.notAfter) && h(Badge, { tone: 'danger' }, t('badge.expired')),
              r.kind === 'signer' && h(Badge, { tone: 'info' }, t('issuers.single'))),
            subtitle: trustedDetails(r),
            actions: h(RowAction, { icon: 'trash', label: t('certificates.remove'), danger: true, onClick: () => removeTrusted(r) }),
          })),
        ),
      ),

      h(Section, { title: t('defaults.title') },
        h(SettingRow, { label: t('defaults.sign'), description: t('defaults.signHelp') },
          h(Switch, { label: t('defaults.sign'), checked: !!prefs.defaultSign, onChange: (v) => setPref('defaultSign', v) })),
        h(SettingRow, { label: t('defaults.encrypt'), description: t('defaults.encryptHelp') },
          h(Switch, { label: t('defaults.encrypt'), checked: !!prefs.defaultEncrypt, onChange: (v) => setPref('defaultEncrypt', v) })),
      ),
    );
  }

  return { DetailsDialog, SettingsSection };
}
