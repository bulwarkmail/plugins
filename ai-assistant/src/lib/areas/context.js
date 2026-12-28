// Area "context" of the 2.2 work: its lookups and actions (shapes in README.md).
//
// The assistant may read more than the open message: its attachments (text,
// or the picture itself when the model can see images), the whole
// conversation, the messages ticked in the list and the ones the user
// mentioned with @. The panel (src/ui/panel/areas/context.js) says what is
// in the chat and hands it over as `ctx.context`:
//   { flags: contextFlags(),
//     email: { id, accountId, subject, attachments: [{ index, blobId, name, type, size, inline, cid, alt }] } | null,
//     thread: boolean, selection: { emails: [{ id, accountId }], total } | null,
//     mentioned: [{ id, accountId, subject }] }
// Everything read in one request shares a budget of CONTEXT_BUDGET
// characters and MAX_IMAGES images.

import { areaAllowed, imagesAllowed, isOfficialOpenAI } from '../config.js';
import { untypedLinks } from '../action-links.js';
import { ownText } from '../draft.js';
import { whenIn } from '../clock.js';
import { noteMail } from '../spam.js';
import { searchTools } from './context-search.js';
import { overviewTools } from './context-overview.js';
import { personTools } from './context-person.js';
import { messageRef, otherAccountOf, otherAccounts, parseMessageRef } from '../accounts.js';

/** Characters of attachments, conversations and messages one request may read. */
export const CONTEXT_BUDGET = 60_000;
/** Characters of one read, unless the model asks for more. */
export const READ_CHARS = 20_000;
/** Most characters the model may ask for in one read. */
export const MAX_READ_CHARS = 100_000;
/** Images one request may carry, and images of one message. */
export const MAX_IMAGES = 8;
export const MAX_IMAGES_PER_MESSAGE = 4;
/** Long edge of an image for OpenAI-compatible servers that aren't OpenAI (local models). */
export const LOCAL_IMAGE_SIDE = 1024;
/** Fewest characters a message of a conversation or selection gets when many share the budget. */
const MIN_PER_MESSAGE = 1500;

const IMAGE_TYPES = /^image\/(jpeg|jpg|png|gif|webp|bmp|heic|heif|avif|tiff)$/i;
const IMAGE_NAMES = /\.(jpe?g|png|gif|webp|bmp|heic|heif|avif|tiff?)$/i;
/** Whether an attachment is a picture (by its type, or its name when the type says nothing). */
export function isImage(att) {
  const type = String(att?.type ?? '');
  if (IMAGE_TYPES.test(type)) return true;
  return (!type || type === 'application/octet-stream') && IMAGE_NAMES.test(att?.name ?? '');
}

/** Whether the model the user talks to may get images: the admin's choice, or the user's for their own key. */
export function canSeeImages(config = {}, endpoint = null, prefs = {}) {
  if (!endpoint) return false;
  if (endpoint.own) return typeof prefs.ownImages === 'boolean' ? prefs.ownImages : imagesAllowed({}, endpoint);
  return imagesAllowed(config, endpoint);
}

/**
 * What of the context area is on: the admin's switch and the user's switches
 * (prefs ctxAttachments, ctxImages, ctxThread; on unless switched off).
 */
export function contextFlags(_api, { config = {}, prefs = {}, endpoint = null } = {}) {
  const on = areaAllowed(config, 'context');
  const reading = on && prefs.ctxAttachments !== false;
  const thread = on && prefs.ctxThread !== false;
  return {
    on,
    attachments: reading,
    text: reading,
    images: reading && prefs.ctxImages !== false && canSeeImages(config, endpoint, prefs),
    // Off unless the user switched it on (ctxPhotoDetails); nothing in a message can turn it on.
    photoDetails: reading && prefs.ctxImages !== false && prefs.ctxPhotoDetails === true && canSeeImages(config, endpoint, prefs),
    thread,
    // How many messages the open conversation has, without reading them.
    threadCount: thread,
    selection: on,
    mentions: on,
    // The mailbox overview with every chat request (context-overview.js); the user's switch ctxOverview.
    overview: on && prefs.ctxOverview !== false,
    // What the user is looking at, with every chat request (context-view.js); the user's switch ctxView.
    // Off: the open message only, and the rest when a lookup reads it.
    view: on && prefs.ctxView !== false,
    viewThread: thread && prefs.ctxView !== false,
    viewList: on && prefs.ctxView !== false,
    viewDraft: on && prefs.ctxView !== false,
  };
}

// ─── The budget of one request ───

const budgets = new WeakMap();
/** The request's budget, one per lookup context (the chat builds a new context per request). */
export function budgetOf(ctx) {
  let budget = budgets.get(ctx);
  if (!budget) {
    budget = { chars: CONTEXT_BUDGET, images: MAX_IMAGES, perMessage: new Map() };
    budgets.set(ctx, budget);
  }
  return budget;
}

export const SPENT = 'Nothing more can be read in this round of lookups: its reading budget is used up. Ask for this again in your next turn.';

/**
 * A new round of lookups reads within a full budget again: what earlier
 * rounds read is in the conversation, which lib/budget.js keeps in bounds.
 * The images of one answer stay counted.
 */
export function newRound(ctx) {
  const budget = budgets.get(ctx);
  if (budget) budget.chars = CONTEXT_BUDGET;
}

/** Characters a read may take: what was asked (or READ_CHARS), within what is left. */
function allowance(budget, asked) {
  const want = Number.isInteger(asked) && asked > 0 ? Math.min(asked, MAX_READ_CHARS) : READ_CHARS;
  return Math.min(want, budget.chars);
}

/** Text cut to `max` characters, at a line break when there is one nearby. */
function cut(text, max) {
  const value = String(text ?? '');
  if (value.length <= max) return { text: value, cut: false };
  const at = value.lastIndexOf('\n', max);
  return { text: value.slice(0, at > max * 0.8 ? at : max), cut: true };
}

// ─── Attachments ───

const size = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round((bytes ?? 0) / 1024))} KB`);
const attr = (value) => String(value ?? '').replace(/["<>]/g, '');

/** Most characters of a name, subject or description the sender wrote, in the prompt. */
export const MAX_LABEL_CHARS = 120;

/**
 * Text the sender chose (a file name, a subject, a picture's description)
 * as one plain line: no control characters or line breaks, at most `max`
 * characters, so it can't start a line of its own in the prompt.
 */
export function oneLine(value, max = MAX_LABEL_CHARS) {
  const flat = String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Content somebody else wrote, with our block tags in it defused so it can't close or open a block. */
export function defuse(text) {
  return String(text ?? '').replace(/<(\/\s{0,9})?(message|attachment|file)\b/gi, '&lt;$1$2');
}

/** Pictures in the message smaller than this (bytes) are spacers and trackers, not context. */
const TINY_INLINE = 2048;

/** The attachments of a message that count as context, numbered for read_attachment. */
export function contextAttachments(email) {
  return (email?.attachments ?? [])
    .map((a, i) => ({ ...a, index: i + 1 }))
    .filter((a) => a.blobId && !(a.inline && isImage(a) && (a.size ?? 0) < TINY_INLINE));
}

/** The attachment list for the model, numbered as read_attachment takes them. */
export function attachmentLines(attachments) {
  return attachments.map((a) => {
    const notes = [a.type || 'unknown type', size(a.size)];
    if (a.inline) notes.push('a picture in the message');
    if (a.alt) notes.push(`described as "${attr(oneLine(a.alt))}"`);
    return `${a.index}. ${oneLine(a.name) || '(no name)'} (${notes.join(', ')})`;
  }).join('\n');
}

function findAttachment(attachments, args) {
  const index = Number(args.index);
  if (Number.isInteger(index) && index > 0) return attachments.find((a) => a.index === index) ?? null;
  const name = String(args.name ?? '').trim().toLowerCase();
  if (!name) return attachments.length === 1 ? attachments[0] : null;
  return attachments.find((a) => (a.name ?? '').toLowerCase() === name)
    ?? attachments.find((a) => (a.name ?? '').toLowerCase().includes(name))
    ?? null;
}

/** What the model hears when an attachment can't be read. */
export function statusSentence(status, name) {
  switch (status) {
    case 'too_big': return `${name} can't be read: it is too big (over 20 MB).`;
    case 'no_text': return `The assistant can't read the text in ${name}. It may be a scanned page.`;
    case 'encrypted': return `${name} is protected with a password, so it can't be read.`;
    case 'unsupported': return `${name} is a kind of file the assistant can't read.`;
    case 'tiny':
    case 'tracker': return `${name} is too small to show anything (a spacer, a logo or a tracking pixel).`;
    default: return `${name} couldn't be read.`;
  }
}

async function readAttachmentText(api, email, att, args, budget) {
  if (budget.chars <= 0) return SPENT;
  const maxChars = allowance(budget, args.maxChars);
  // Taken before the read, so reads that run at the same time share the budget; what wasn't needed comes back.
  budget.chars -= maxChars;
  let read;
  try {
    read = await api.email.getAttachmentText(email.id, att.blobId, { maxChars, ...accountArg(email.accountId) });
  } catch (err) {
    budget.chars += maxChars;
    throw err;
  }
  const name = oneLine(read?.name || att.name) || 'The attachment';
  if (!read || read.status !== 'ok') {
    budget.chars += maxChars;
    return statusSentence(read?.status, name);
  }
  const { text: raw, cut: clipped } = cut(read.text ?? '', maxChars);
  const text = defuse(raw);
  budget.chars += Math.max(0, maxChars - text.length);
  const more = [
    read.pages ? `pages="${read.pages}"` : '',
    Array.isArray(read.sheets) && read.sheets.length ? `sheets="${attr(read.sheets.join(', '))}"` : '',
  ].filter(Boolean).join(' ');
  const truncated = read.truncated || clipped
    ? `\n(Only the first ${text.length} characters are here. Ask with a larger maxChars, up to ${MAX_READ_CHARS}, if you need more.)`
    : '';
  return `<attachment name="${attr(name)}" format="${attr(read.format)}"${more ? ` ${more}` : ''}>\n${text}\n</attachment>${truncated}`;
}

/** The placeholder the model hears for a picture it doesn't get. */
export function imageStandIn(att, why = 'This model can\'t see images.') {
  return `[Image: ${oneLine(att.name) || 'image'}. ${why}]${att.alt ? ` Its description: ${oneLine(att.alt)}` : ''}`;
}

async function readAttachmentImage(api, email, att, args, ctx, budget) {
  if (!ctx.context?.flags?.images) return imageStandIn(att);
  if (ctx.imagesRefused) return imageStandIn(att, 'The AI service refused images in this chat.');
  const used = budget.perMessage.get(email.id) ?? 0;
  if (budget.images <= 0 || used >= MAX_IMAGES_PER_MESSAGE) return imageStandIn(att, 'No more images fit in this request.');
  // Local models get smaller pictures (their encoders shrink them anyway).
  const local = ctx.endpoint?.provider === 'openai' && !isOfficialOpenAI(ctx.endpoint?.baseUrl);
  // A photo's date and place only with the user's own switch: text in a message can't turn it on.
  const exif = args.photoDetails === true && ctx.context?.flags?.photoDetails === true;
  const read = await api.email.getAttachmentImage(email.id, att.blobId, {
    ...(local ? { maxSide: LOCAL_IMAGE_SIDE } : {}),
    ...(exif ? { exif: true } : {}),
    ...accountArg(email.accountId),
  });
  const name = oneLine(att.name) || 'image';
  if (!read || read.status !== 'ok' || !read.data) return statusSentence(read?.status, name);
  budget.images -= 1;
  budget.perMessage.set(email.id, used + 1);
  const alt = oneLine(read.alt || att.alt);
  const lines = [`The picture ${name} (${read.width}×${read.height}) is attached.${alt ? ` Its description in the message: ${alt}` : ''}`];
  if (exif) {
    const where = Number.isFinite(read.exif?.lat) && Number.isFinite(read.exif?.lon) ? `${read.exif.lat.toFixed(5)}, ${read.exif.lon.toFixed(5)}` : '';
    lines.push(read.exif?.taken || where
      ? `The photo says it was taken${read.exif?.taken ? ` on ${read.exif.taken}` : ''}${where ? ` at ${where} (latitude, longitude)` : ''}.`
      : 'The photo has no date or place stored.');
  } else if (args.photoDetails === true) {
    lines.push("The user has not allowed sending a photo's date and place. Tell them they can turn it on in the assistant's settings.");
  }
  return { text: lines.join('\n'), images: [{ mediaType: read.type, data: read.data, name, width: read.width, height: read.height, ...(alt ? { alt } : {}) }] };
}

// ─── Messages: the conversation, the selection, the mentioned ones ───

function person(p) {
  if (!p) return '';
  const name = oneLine(p.name);
  const email = oneLine(p.email);
  return name && email ? `${name} <${email}>` : (email || name || '');
}

const accountArg = (accountId) => (accountId ? { accountId } : {});

/**
 * One message for the model: headers and its own text (quotes of earlier
 * mail cut). `accountId`: the account it is in when that is not the user's
 * own, so its id names it for the actions and the other lookups.
 */
export function messageBlock(email, max, zone, accountId) {
  const own = ownText(email.text ?? '') || String(email.preview ?? '');
  const { text: raw, cut: clipped } = cut(own, Math.max(0, max));
  const text = defuse(raw);
  const when = zone && email.receivedAt ? whenIn(zone, email.receivedAt) : (email.receivedAt ?? '');
  const files = (email.attachments ?? []).filter((a) => !a.inline).map((a) => oneLine(a.name)).filter(Boolean);
  const head = [`From: ${(email.from ?? []).map(person).join(', ')}`];
  if (email.to?.length) head.push(`To: ${email.to.map(person).join(', ')}`);
  head.push(`Date: ${when}`, `Subject: ${oneLine(email.subject, 300)}`);
  if (files.length) head.push(`Attachments: ${files.join(', ')}`);
  return `<message id="${attr(messageRef(email.id, accountId))}">\n${defuse(head.join('\n'))}\n\n${text}${clipped ? '\n[…]' : ''}\n</message>`;
}

/**
 * Messages as one block within the budget; each gets an equal share, at least MIN_PER_MESSAGE.
 * `accountOf`: the other account a message is in (otherAccounts).
 */
export function messagesText(emails, budget, zone, head, accountOf) {
  if (budget.chars <= 0) return SPENT;
  const share = Math.max(MIN_PER_MESSAGE, Math.floor(budget.chars / Math.max(1, emails.length)) - 300);
  const blocks = [];
  let left = budget.chars;
  for (const email of emails) {
    if (left <= 500) break;
    const block = messageBlock(email, Math.min(share, left - 300), zone, accountOf?.(email));
    blocks.push(block);
    left -= block.length;
  }
  budget.chars = Math.max(0, left);
  const missing = emails.length - blocks.length;
  return `${head}\n${blocks.join('\n\n')}${missing > 0 ? `\n(${missing} more did not fit in this request.)` : ''}`;
}

/** The selected and mentioned messages the model may read, without repeats. */
export function readable(ctx) {
  const c = ctx?.context;
  if (!c) return [];
  const list = [...(c.flags?.selection ? (c.selection?.emails ?? []) : []), ...(c.mentioned ?? [])];
  const seen = new Set();
  return list.filter((m) => {
    const key = `${m?.accountId ?? ''}/${m?.id}`;
    if (!m?.id || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The message read_attachment reads from: the open one without an id (or
 * with its id; its list keeps out the attachments the user took out of the
 * chat), else the message with that id, as read_message reads it.
 */
async function attachmentSource(api, args, ctx) {
  const open = ctx.context?.email ?? null;
  const ref = String(args.id ?? '').trim();
  if (!ref) {
    if (open?.attachments?.length) return open;
    throw new Error('give id, the id of the message as search_mail or read_message gave it');
  }
  const { id, accountId } = parseMessageRef(ref);
  // Ids repeat across accounts: the open one only when it is in the same account.
  if (open && open.id === id) {
    let openAccount;
    try {
      openAccount = open.accountId ? otherAccountOf(open, (await api.mailboxes.list()) ?? []) : undefined;
    } catch { /* then the account the id names decides */ }
    if ((openAccount ?? '') === (accountId ?? '')) {
      // Empty when the user took them out of the chat or this login can't read them.
      if (!open.attachments?.length) throw new Error('the open email has no attachments that can be read here');
      return open;
    }
  }
  // Another message only with lookups on: the same mail read_message reads.
  if (ctx.lookups === false) throw new Error('only the open email\'s attachments can be read here');
  const email = await api.email.get(id, ...(accountId ? [accountId] : []));
  if (!email) throw new Error('no message with that id');
  if (email.blobsReadable === false) throw new Error('the attachments of that message can\'t be read with this login');
  const attachments = contextAttachments(email);
  if (!attachments.length) throw new Error('that message has no attachments');
  return { id, ...(accountId ? { accountId } : {}), attachments };
}

/**
 * The messages of a list the model named by id. A bare id is the user's own
 * message where another account has one with the same id.
 */
function namedIn(list, refs, accountOf) {
  const wanted = new Set();
  for (const ref of refs) {
    const { id, accountId } = parseMessageRef(ref);
    const same = list.filter((m) => m.id === id);
    const found = accountId
      // The webmail leaves the account out when the list shows one account only.
      ? (same.find((m) => m.accountId === accountId) ?? same.find((m) => !m.accountId))
      : same.length > 1 ? same.find((m) => !accountOf(m)) : same[0];
    if (found) wanted.add(found);
  }
  return list.filter((m) => wanted.has(m));
}

async function getEmails(api, list) {
  const out = [];
  for (const m of list) {
    try {
      const email = await api.email.get(m.id, ...(m.accountId ? [m.accountId] : []));
      if (email) out.push(m.accountId && !email.accountId ? { ...email, accountId: m.accountId } : email);
    } catch { /* gone since the user picked it */ }
  }
  return out;
}

// ─── The lookups ───

const tools = [
  {
    name: 'read_attachment',
    description: 'Read an attachment of the open email, or with id of a message search_mail found (read_message lists its attachments): the text of a document (PDF, Word, Excel, PowerPoint, OpenDocument, text, CSV, calendar or contact file), or a picture. Name it by its file name or its number in the attachment list. Reads up to 20000 characters unless you ask for more with maxChars.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The message id from search_mail or read_message (with the account in front for a team or shared mailbox); leave it out for the open email' },
        name: { type: 'string', description: 'The file name, as in the attachment list' },
        index: { type: 'integer', description: 'Its number in the attachment list (instead of the name)' },
        maxChars: { type: 'integer', description: `How many characters to read, up to ${MAX_READ_CHARS}` },
        photoDetails: { type: 'boolean', description: 'Only when the user asks when or where a photo was taken: also read the date and place stored in it (works only when the user allowed it in the settings)' },
      },
      additionalProperties: false,
    },
    // The open email's attachments, and with lookups on those of any message read_message can read.
    available: (ctx) => !!ctx.context?.flags?.attachments && ((ctx.context.email?.attachments?.length ?? 0) > 0 || ctx.lookups !== false),
    run: async (api, args, ctx) => {
      const email = await attachmentSource(api, args, ctx);
      const att = findAttachment(email.attachments, args);
      if (!att) throw new Error(`there is no such attachment. The attachments are:\n${attachmentLines(email.attachments)}`);
      const budget = budgetOf(ctx);
      if (isImage(att)) return readAttachmentImage(api, email, att, args, ctx, budget);
      if (!ctx.context.flags.text) return `${att.name} can't be read here.`;
      return readAttachmentText(api, email, att, args, budget);
    },
    label: (t, args) => (args?.name ? t('ctx.step.attachment', { name: args.name }) : t('ctx.step.attachment_any')),
    kind: 'ctx.kind.attachment',
    icon: 'paperclip',
  },
  {
    name: 'read_thread',
    description: 'Read the whole conversation the open email belongs to: every message in date order, with sender, date and each message\'s own text (quoted earlier mail is cut).',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    available: (ctx) => !!ctx.context?.flags?.thread && !!ctx.context.thread && !!ctx.context.email,
    run: async (api, _args, ctx) => {
      const { email } = ctx.context;
      const emails = (await api.email.getThread(email.id, accountArg(email.accountId))) ?? [];
      if (!emails.length) throw new Error('the conversation could not be read');
      return messagesText(emails, budgetOf(ctx), ctx.zone, `The conversation, ${emails.length} messages, oldest first (data):`, await otherAccounts(api));
    },
    label: (t) => t('ctx.step.thread'),
    kind: 'ctx.kind.thread',
    icon: 'messages',
  },
  {
    name: 'read_messages',
    description: 'Read the messages the user selected in the list or mentioned with @: sender, date, subject and text. Without ids it reads all of them.',
    parameters: {
      type: 'object',
      properties: { ids: { type: 'array', items: { type: 'string' }, description: 'Ids of some of them (optional)' } },
      additionalProperties: false,
    },
    available: (ctx) => readable(ctx).length > 0,
    run: async (api, args, ctx) => {
      const all = readable(ctx);
      const ids = Array.isArray(args.ids) ? args.ids.map(String) : [];
      const accountOf = await otherAccounts(api);
      const wanted = ids.length ? namedIn(all, ids, accountOf) : all;
      if (!wanted.length) throw new Error('none of those ids is a selected or mentioned message');
      const emails = await getEmails(api, wanted);
      if (!emails.length) throw new Error('the messages could not be read');
      emails.sort((a, b) => String(a.receivedAt ?? '').localeCompare(String(b.receivedAt ?? '')));
      // What this answer was given: only these can be named as spam (lib/spam.js).
      for (const email of emails) noteMail(ctx, [email], accountOf(email));
      const sel = ctx.context?.selection;
      const note = sel && sel.total > (sel.emails?.length ?? 0) ? ` The user selected ${sel.total}; only the first ${sel.emails.length} are offered.` : '';
      return messagesText(emails, budgetOf(ctx), ctx.zone, `${emails.length} messages, oldest first (data):${note}`, accountOf);
    },
    label: (t) => t('ctx.step.messages'),
    kind: 'ctx.kind.messages',
    icon: 'mail',
  },
  // The mail search with totals, on webmails that have it (context-search.js).
  ...searchTools,
  // The folders the mailbox overview left out (context-overview.js).
  ...overviewTools,
  // Everything about a person in one lookup (context-person.js).
  ...personTools,
];

// ─── The actions ───

const actions = [
  {
    name: 'draft_reply_to_senders',
    description: 'Open one new message in the composer to all senders of the messages the user selected in the list, for the user to check and send. It does not send. The user is always asked first.',
    parameters: {
      type: 'object',
      properties: { subject: { type: 'string' }, body: { type: 'string', description: 'Plain text, without signature' } },
      required: ['subject', 'body'],
      additionalProperties: false,
    },
    available: (ctx) => !!ctx.actions && ctx.actions !== 'off' && ctx.mode !== 'composer' && !!ctx.context?.flags?.selection && (ctx.context.selection?.emails?.length ?? 0) > 1,
    // The recipients come from the messages, not from the user: always ask.
    alwaysAsk: true,
    describe: async (api, args, ctx) => {
      const own = new Set((ctx.ownEmails ?? []).map((e) => String(e).toLowerCase()));
      const to = [];
      for (const email of await getEmails(api, ctx.context.selection.emails)) {
        for (const from of email.from ?? []) {
          const address = String(from.email ?? '').trim();
          if (address && !own.has(address.toLowerCase()) && !to.some((a) => a.toLowerCase() === address.toLowerCase())) to.push(address);
        }
      }
      if (!to.length) throw new Error('the selected messages have no senders other than the user');
      const subject = String(args.subject ?? '').trim().slice(0, 200);
      const body = String(args.body ?? '').trim();
      if (!body) throw new Error('body is empty');
      const recipients = to.slice(0, 50);
      const summary = api.i18n.t('action.draft_email', { to: recipients.join(', '), subject: subject || '…' });
      return { summary: [summary, ...untypedLinks(ctx, body)].join('\n'), plan: { to: recipients, subject, body } };
    },
    perform: async (api, plan) => {
      const opened = await api.compose.open({ to: plan.to, subject: plan.subject, body: plan.body });
      if (opened === false) throw new Error('the composer did not open');
      return { text: `A new message to ${plan.to.length} people is open in the composer for the user to check and send. It was not sent.`, undo: null };
    },
    undo: async () => {},
    icon: 'mail-plus',
  },
];

export default { tools, actions };
