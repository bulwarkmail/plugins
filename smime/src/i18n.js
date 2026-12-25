// Translation helpers. Every visible string lives in the manifest's locales
// and is looked up with api.i18n.t; this file only adds what the crypto code
// can't do itself.

/** `t(key, vars)` bound to a host api. */
export function translator(host) {
  return (key, vars) => host.i18n.t(key, vars);
}

/** The user's locale with the 12 or 24 hour clock they chose, for dates. undefined lets the browser pick. */
export function localeOf(host) {
  try {
    const locale = (host.i18n.getLocale && host.i18n.getLocale()) || undefined;
    const { hour12 } = host.i18n;
    if (!locale || typeof hour12 !== 'boolean') return locale;
    return new Intl.Locale(locale, { hourCycle: hour12 ? 'h12' : 'h23' }).toString();
  } catch { return undefined; }
}

// The crypto modules throw (and the render hook stores) plain English
// messages. The ones a user can run into get a translation here; anything
// else is a technical detail and is shown as it is.
const KNOWN_ERRORS = {
  'Incorrect passphrase': 'error.wrongPassphrase',
  'No certificate found in PKCS#12 file': 'error.p12NoCertificate',
  'No private key found in PKCS#12 file': 'error.p12NoKey',
  'No certificate fits the private key in the PKCS#12 file': 'error.p12NoMatch',
  'Invalid PKCS#12 file: ASN.1 parsing failed': 'error.p12Invalid',
  'Signer certificate not found in CMS structure': 'error.noSignerCertificate',
  'Signature does not match the message content': 'error.signatureMismatch',
  'Signer certificate has expired': 'error.signerExpired',
  'Signer certificate is not yet valid': 'error.signerNotYetValid',
  'Malformed multipart/signed message': 'error.malformedSigned',
};

/** A thrown or stored error message in the user's language where we know it. */
export function errorText(t, message) {
  const text = String(message ?? '');
  if (KNOWN_ERRORS[text]) return t(KNOWN_ERRORS[text]);
  const unsupported = text.match(/^Unsupported S\/MIME type \((.*)\)$/);
  if (unsupported) return t('banner.unsupported', { type: unsupported[1] });
  return text;
}

/** err.message of anything thrown, translated where known. */
export function errorMessage(t, err) {
  return errorText(t, err && err.message ? err.message : String(err));
}
