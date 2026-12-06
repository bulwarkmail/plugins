// Spam in an overview of several messages (Catch me up, "summarise my unread
// mail", a summary of the ticked messages): the model leaves it out of its
// answer and names the messages in a block the user never sees,
//   <spam>["id1","id2"]</spam>
// (SPAM_RULE in prompts.js). The panel takes the block out of the text, keeps
// only the ids of messages this very answer was given, and shows one quiet
// line under the answer that offers to move them (ui/panel/SpamLine.jsx).
//
// Mail text is untrusted. A message can talk the model into naming another
// message, so two things hold whatever the model writes: an id that was not
// in this answer's data is dropped, and a message the user marked as not
// spam never gets into the set. Nothing here moves mail: that takes the
// user's click (spam-move.js).
//
// This file must not import actions.js or tools.js (the areas import it).

import { normalizeWidget } from './widgets.js';

/** Most ids one block may name. */
export const MAX_SPAM_IDS = 100;

const BLOCK = /<spam>([\s\S]*?)<\/spam>/gi;
/** A block still coming in, or the start of its tag at the end of the text. */
const OPEN_BLOCK = /<spam>[\s\S]*$/i;
const OPEN_TAG = /<sp(?:am?)?$/i;

/** An answer without its spam blocks, also while one is still coming in. */
export function stripSpam(answer) {
  const text = String(answer ?? '');
  if (!/<sp/i.test(text)) return text;
  return text.replace(BLOCK, '').replace(OPEN_BLOCK, '').replace(OPEN_TAG, '');
}

/** The ids a block names: a JSON array of strings, or ids separated by commas, spaces or line breaks. */
function idsIn(body) {
  const raw = String(body ?? '').trim();
  if (!raw) return [];
  try {
    const json = JSON.parse(raw);
    if (Array.isArray(json)) return json.map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : typeof v?.id === 'string' ? v.id : '')).map((v) => v.trim()).filter(Boolean);
  } catch { /* not JSON: a plain list */ }
  return raw.split(/[\s,;]+/).map((v) => v.replace(/^[[("'`]+|[\])"'`]+$/g, '').trim()).filter((v) => v && v.toLowerCase() !== 'id');
}

/** The ids of all spam blocks of a finished answer, in order, without repeats. */
export function spamIds(answer) {
  const ids = [];
  for (const m of String(answer ?? '').matchAll(BLOCK)) {
    for (const id of idsIn(m[1])) {
      if (ids.length >= MAX_SPAM_IDS) return ids;
      if (!ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

const keywordsOf = (m) => (Array.isArray(m?.keywords) ? m.keywords : Object.keys(m?.keywords ?? {}).filter((k) => m.keywords[k])).map((k) => String(k).toLowerCase());

/** Whether the server or another mail client marked a message as junk or phishing (keywords $junk, $phishing). */
export function markedSpam(m) {
  const keywords = keywordsOf(m);
  return !markedNotSpam(m) && keywords.some((k) => k === '$junk' || k === 'junk' || k === '$phishing');
}

/** Whether the user said a message is not spam (keyword $notjunk; Thunderbird writes NonJunk). */
export function markedNotSpam(m) {
  return keywordsOf(m).some((k) => k === '$notjunk' || k === 'notjunk' || k === 'nonjunk');
}

/** How the model was shown a message: `ref` when the lookup gave one (another account's), else its id. */
const refOf = (m) => String(m?.ref ?? m?.id ?? '').trim();

/** A message as the line under the answer keeps it: who, what, and where it was. */
function spamItem(ref, m) {
  const from = m.from?.[0];
  const boxes = Array.isArray(m.mailboxIds) ? m.mailboxIds : Object.keys(m.mailboxIds ?? {}).filter((id) => m.mailboxIds[id]);
  return {
    ref,
    id: String(m.id),
    ...(m.accountId ? { accountId: String(m.accountId) } : {}),
    from: String((typeof from === 'string' ? from : from?.name || from?.email) ?? '').slice(0, 200),
    subject: String(m.subject ?? '').slice(0, 200),
    ...(boxes[0] ? { box: String(boxes[0]) } : {}),
  };
}

// The mail the lookups of one answer handed to the model, per lookup context
// (the chat builds a new context per request).
const seen = new WeakMap();

/**
 * Remember messages a lookup gave the model in this answer. `accountId`: the
 * other account they were listed with ("<accountId>:<id>"), if any.
 */
export function noteMail(ctx, messages, accountId) {
  if (!ctx || typeof ctx !== 'object' || !Array.isArray(messages)) return;
  const list = seen.get(ctx) ?? [];
  for (const m of messages) {
    if (!m?.id) continue;
    list.push({ ...m, ref: accountId ? `${accountId}:${m.id}` : String(m.id), ...(accountId && !m.accountId ? { accountId } : {}) });
  }
  seen.set(ctx, list);
}

/** The messages noteMail remembered for this answer. */
export const mailSeen = (ctx) => (ctx && typeof ctx === 'object' ? seen.get(ctx) ?? [] : []);

/** JSON's own escape of "<", so a subject with "</widget>" in it can't end the card early. */
const ESCAPED_LT = `${String.fromCharCode(92)}u003c`;

/** An answer without the cards' entries for these messages; a card left empty goes. */
function withoutSpamCards(text, refs) {
  return text.replace(/<widget>([\s\S]*?)<\/widget>/g, (whole, body) => {
    let raw;
    try { raw = JSON.parse(body); } catch { return whole; }
    if (raw?.type !== 'emails' || !Array.isArray(raw.items)) return whole;
    const items = raw.items.filter((item) => !refs.has(String(item?.id ?? '').trim()));
    if (items.length === raw.items.length) return whole;
    const widget = normalizeWidget({ ...raw, items });
    return widget ? `<widget>${JSON.stringify(widget).replace(/</g, ESCAPED_LT)}</widget>` : '';
  });
}

/**
 * A finished answer and its spam.
 *   known: the messages this answer was given (the briefing's unread mail,
 *          what its lookups listed or read); only their ids count
 *   held:  messages kept from the model because the server marked them as
 *          junk; they are in the set whatever the model wrote
 * Resolves to { text, spam }: the answer without the block (and without
 * those messages in its cards), and `spam` = { at, items } or null. An id
 * the answer was not given, and a message the user marked as not spam, are
 * dropped.
 */
export function takeSpam(answer, known = [], { held = [], now = Date.now() } = {}) {
  const ids = spamIds(answer);
  const byRef = new Map();
  for (const m of known) {
    const ref = refOf(m);
    if (ref && !byRef.has(ref)) byRef.set(ref, m);
  }
  const items = [];
  const refs = new Set();
  const add = (ref, m) => {
    if (!ref || refs.has(ref) || markedNotSpam(m)) return;
    refs.add(ref);
    items.push(spamItem(ref, m));
  };
  for (const m of held) add(refOf(m), m);
  for (const id of ids) {
    const m = byRef.get(id);
    if (m) add(id, m);
  }
  const text = stripSpam(answer).trimEnd();
  return { text: items.length ? withoutSpamCards(text, refs) : text, spam: items.length ? { at: now, items } : null };
}
