import { parseMime } from './mime-parse.js';

const DISPLAY_FIELDS = { subject: 'Subject', from: 'From', to: 'To', cc: 'Cc', date: 'Date' };
const FIELD_NAMES = {
  ...DISPLAY_FIELDS, 'message-id': 'Message-ID', 'in-reply-to': 'In-Reply-To',
  references: 'References', 'reply-to': 'Reply-To', sender: 'Sender',
  comments: 'Comments', keywords: 'Keywords',
};

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function outerValue(value) {
  if (!Array.isArray(value)) return String(value ?? '');
  return value.map((address) => typeof address === 'string' ? address
    : address.name ? `${address.name} <${address.email}>` : address.email).join(', ');
}

const normalized = (value) => value.trim().replace(/[ \t]+/g, ' ');

/**
 * Render only headers recovered from the required cryptographic layer. The host
 * takeover replaces body/attachments, not the viewer's header chrome, so the
 * authoritative values go above the body. Persist only the mismatch field names
 * in the banner status, never confidential header values in host storage.
 */
export function renderProtectedMime(bytes, { context, verification, t }) {
  const parsed = parseMime(bytes, {
    decrypted: verification.isEncrypted === true && verification.decryptionSuccess === true,
    verified: verification.cryptoValid === true,
  });
  const protection = parsed.headerProtection;
  if (!protection) return parsed;

  const { headers, outerHeaders, mode } = protection;
  const differences = Object.keys(FIELD_NAMES).filter((field) => {
    const value = headers[field] ?? '';
    const recorded = Object.hasOwn(outerHeaders, field);
    const available = Object.hasOwn(context, field);
    return (recorded && normalized(value) !== normalized(outerHeaders[field])) ||
      (available && normalized(value) !== normalized(outerValue(context[field]))) ||
      (mode === 'cipher' && !recorded && Object.hasOwn(headers, field));
  }).map((field) => FIELD_NAMES[field]);
  verification.headerProtection = { mode, differences };

  const rows = Object.entries(DISPLAY_FIELDS).filter(([field]) => Object.hasOwn(headers, field));
  const title = t('banner.protectedHeaders');
  const html = `<div style="font-family:inherit;overflow-wrap:anywhere"><strong>${escapeHtml(title)}</strong>` +
    rows.map(([field, label]) => `<div><strong>${label}:</strong> ${escapeHtml(headers[field])}</div>`).join('') +
    '</div><hr>';
  const text = [title, ...rows.map(([field, label]) => `${label}: ${headers[field]}`)].join('\n');
  return {
    ...parsed,
    html: html + (parsed.html || `<pre style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(parsed.text)}</pre>`),
    text: `${text}\n\n${parsed.text}`,
  };
}
