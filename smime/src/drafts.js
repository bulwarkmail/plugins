/**
 * How the plugin keeps a draft on the server: the composer's text, HTML and list of
 * attachments as JSON, encrypted to the user's own certificate, written as PEM into the
 * text body under a note; each attachment encrypted on its own, in a part named by a
 * random id. The server keeps the subject and the recipients, nothing else of it. Only
 * this plugin opens such a draft again; other mail programs show the note.
 */

import { base64Encode } from './mime-builder.js';

const FORMAT = 'bulwark-smime-draft';
const ARMOR = /-----BEGIN CMS-----[\r\nA-Za-z0-9+/=]+-----END CMS-----/;
export const PART_TYPE = 'application/pkcs7-mime';

function armor(cms) {
  return `-----BEGIN CMS-----\r\n${base64Encode(cms)}\r\n-----END CMS-----`;
}

/** What gets encrypted into the text body. `parts[i]` names the part of attachment i. */
export function draftContent(draft, parts) {
  return new TextEncoder().encode(JSON.stringify({
    format: FORMAT,
    text: draft.body || '',
    html: typeof draft.htmlBody === 'string' ? draft.htmlBody : null,
    attachments: (draft.attachments || []).map((att, i) => ({
      part: parts[i],
      name: att.name,
      type: att.type,
      size: att.size,
      ...(att.cid ? { cid: att.cid } : {}),
      ...(att.disposition ? { disposition: att.disposition } : {}),
    })),
  }));
}

/** The draft to save instead of `draft`: the note and the CMS as text, and the encrypted parts. */
export function sealedDraft(draft, note, cms, parts) {
  return {
    ...draft,
    body: cms ? `${note}\r\n\r\n${armor(cms)}\r\n` : note,
    htmlBody: undefined,
    attachments: parts.map((part) => ({ blobId: part.blobId, name: part.name, type: PART_TYPE, size: part.size })),
  };
}

/** The first PEM CMS in `text`, or null. */
export function armoredCms(text) {
  const found = typeof text === 'string' ? text.match(ARMOR) : null;
  return found ? found[0] : null;
}

// The note names Bulwark in every language, in the mobile app's drafts too.
const NOTED = /Bulwark[^\r\n]*\s+-----BEGIN CMS-----/;

/** Whether `text` holds an encrypted draft as it is stored: the note, then the CMS. */
export const holdsSealedDraft = (text) => typeof text === 'string' && NOTED.test(text);

/** The text body of a draft that holds a CMS, or undefined. */
const sealedText = (email) => ((email && email.textBody) || [])
  .map((part) => (part && part.partId ? email.bodyValues?.[part.partId]?.value : undefined))
  .find((text) => armoredCms(text));

/** The PEM text of the CMS in a draft's text body, or null for a draft the plugin didn't encrypt. */
export const draftCms = (email) => armoredCms(sealedText(email));

/** The note above the CMS, in the language the draft was saved in. */
export const draftNote = (email) => (sealedText(email) ?? '').split('-----BEGIN CMS-----')[0].trim();

const HTML_ARMOR = /-----BEGIN CMS-----[\s\S]*?-----END CMS-----/;
const SEALED_PART = /^[0-9a-f-]{36}\.p7m$/i;

// The CMS in the composer's HTML is one line per <br> or paragraph. The paragraphs it begins
// and ends in stay whole.
const tagsAround = (html) => (html.match(/<[^>]*>/g) || []).filter((tag) => !/^<br\b/i.test(tag)).join('')
  .replace(/<(\w+)[^>]*><\/\1>/g, '');

/**
 * What the user added in a composer that holds an encrypted draft as it is stored: `draft`
 * without the note, the CMS and the encrypted parts.
 */
export function writtenBeside(draft, note) {
  return {
    ...draft,
    body: String(draft.body || '').replace(ARMOR, '').replace(note, '').trim(),
    htmlBody: typeof draft.htmlBody === 'string' ? draft.htmlBody.replace(HTML_ARMOR, tagsAround).replace(note, '') : undefined,
    attachments: (draft.attachments || []).filter((att) => !(att.type === PART_TYPE && SEALED_PART.test(att.name))),
  };
}

/** What draftContent wrote, or null when the bytes are something else. */
export function parseDraftContent(bytes) {
  let content;
  try {
    content = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (!content || content.format !== FORMAT || typeof content.text !== 'string' || !Array.isArray(content.attachments)) return null;
  if (content.html !== null && typeof content.html !== 'string') return null;
  if (!content.attachments.every((att) => att && typeof att.part === 'string' && typeof att.name === 'string')) return null;
  return content;
}

/** `email` as the composer opens it: the decrypted text and HTML, and the attachments uploaded again. */
export function openedDraft(email, content, attachments) {
  const html = content.html !== null;
  return {
    ...email,
    bodyValues: {
      text: { value: content.text },
      ...(html ? { html: { value: content.html } } : {}),
    },
    textBody: [{ partId: 'text', type: 'text/plain' }],
    // A text-only message lists its text part as the HTML body too (RFC 8621 §4.1.4).
    htmlBody: [html ? { partId: 'html', type: 'text/html' } : { partId: 'text', type: 'text/plain' }],
    attachments,
    hasAttachment: attachments.length > 0,
  };
}
