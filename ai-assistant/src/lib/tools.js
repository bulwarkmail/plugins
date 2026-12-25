// What the model may look up while it answers (tool calls): the message a
// reply is for, the user's calendar, a contact's address, the user's mail.
// Each lookup goes through the webmail's api, so the plugin's permissions
// apply, and every one is shown in the chat as a step, with a card for
// what it found where that helps. Results are text for the model; mail and
// contact data in them is untrusted like everything else.

import { clip } from './prompts.js';
import { userZone, whenIn } from './clock.js';
import { calendarWidget, contactParts, contactsWidget, emailsWidget } from './widgets.js';
import { areaTool, areaTools, offered } from './areas/index.js';
import { accountOfId, findAccount, foldersOf, inOtherAccount, mailAccounts, messageRef, parseMessageRef } from './accounts.js';
import { findFolder } from './actions.js';
import { noteMail } from './spam.js';
import { isUnread, withoutLeftOut } from './areas/context-search.js';
import { attachmentLines, contextAttachments } from './areas/context.js';

/** Longest tool result handed to the model, in characters (a long message whole; lib/budget.js keeps the conversation in bounds). */
export const MAX_TOOL_RESULT = 30_000;
/** Longest stretch of days one calendar lookup covers. */
export const MAX_CALENDAR_DAYS = 31;
/** Most messages one mail search returns. */
export const MAX_SEARCH_RESULTS = 10;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DEFINITIONS = {
  read_original_message: {
    description: 'Read the email the user is replying to or forwarding: sender, date, subject and text.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  check_calendar: {
    description: 'List the user\'s calendar events between two dates (inclusive, at most 31 days), each with its id, to find free or busy times or an event to change. Dates are YYYY-MM-DD.',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'First day, YYYY-MM-DD' },
        to: { type: 'string', description: 'Last day, YYYY-MM-DD' },
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
  },
  find_contact: {
    description: 'Find a person in the user\'s address book by name or part of an email address: full name, email addresses, company.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Name or part of the address' } },
      required: ['query'],
      additionalProperties: false,
    },
  },
  search_mail: {
    description: 'Search the user\'s mail. Returns the newest matching messages (id, sender, date, subject, a preview); read one with read_message. Give at least one of text, from, subject, after, before. Searches the account of the open folder unless account names another: all folders of the user\'s own account, one folder (the inbox unless folder names another) of a team or shared mailbox.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Words to find in sender, recipients, subject or body (whole words)' },
        from: { type: 'string', description: 'Sender name or address' },
        subject: { type: 'string', description: 'Words of the subject' },
        after: { type: 'string', description: 'Only messages after this date, YYYY-MM-DD' },
        before: { type: 'string', description: 'Only messages before this date, YYYY-MM-DD' },
        account: { type: 'string', description: 'Whose mail: the name or address of one of the user\'s mail accounts (their own, a team mailbox or one shared with them)' },
        folder: { type: 'string', description: 'Only this folder, by name or role (inbox, sent, archive)' },
        limit: { type: 'integer', description: 'How many, 1 to 10 (default 5)' },
      },
      additionalProperties: false,
    },
  },
  find_setting: {
    description: 'Find where a setting or feature of this mail app is: the settings page, the setting\'s name as the user sees it, and what it does. Use it before telling the user where to change something. Query in English or the user\'s language, a few words (for example: undo send, automatic reply, dark mode, signature).',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'A few words about the setting' } },
      required: ['query'],
      additionalProperties: false,
    },
  },
  read_my_settings: {
    description: 'Read how the user has set up the app: layout, theme, language and formats, mark-as-read delay, remote content, undo send delay, reply and signature options, notifications and more. Use it when the user asks why the app behaves as it does.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  read_message: {
    description: 'Read one message of the user\'s mail by the id search_mail gave (with the account in front for a team or shared mailbox): sender, date, subject, its attachments where read_attachment can read them, and text.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The message id from search_mail' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
};

/**
 * The tools for a chat: `ctx.inReplyToId` offers the original message,
 * `ctx.lookups` (the user's setting) the calendar, the address book and mail.
 */
export function toolsFor(ctx = {}) {
  const names = [];
  if (ctx.inReplyToId) names.push('read_original_message');
  if (ctx.lookups !== false) names.push('check_calendar', 'find_contact', 'search_mail', 'read_message', 'read_my_settings');
  // Where a setting is: the app's own texts, nothing of the user's.
  names.push('find_setting');
  // The 2.2 areas' lookups (src/lib/areas), where they are offered.
  const extra = areaTools().filter((tool) => offered(tool, ctx)).map(({ name, description, parameters }) => ({ name, description, parameters }));
  // An area's lookup with the name of one of these takes its place (the mail search on webmails with api.email.query).
  const own = names.map((name) => extra.find((tool) => tool.name === name) ?? { name, ...DEFINITIONS[name] });
  return [...own, ...extra.filter((tool) => !names.includes(tool.name))];
}

function person(p) {
  if (!p) return '';
  return p.name && p.email ? `${p.name} <${p.email}>` : (p.email || p.name || '');
}

function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Events as lines the model reads: one per event, its id and day first, with its calendar where there are several. */
export function formatEvents(events, { from, to, locale = 'en', zone, calendars = {} } = {}) {
  if (!events.length) return `No events between ${from} and ${to}.`;
  const fmt = (value) => {
    if (!value) return '';
    try {
      return new Intl.DateTimeFormat(locale, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) }).format(new Date(value));
    } catch {
      return value;
    }
  };
  const lines = events.slice(0, 60).map((e) => {
    const when = e.isAllDay ? `${String(e.start ?? '').slice(0, 10)} (all day)` : `${fmt(e.utcStart ?? e.start)}${e.utcEnd ? ` to ${fmt(e.utcEnd)}` : (e.duration ? `, ${e.duration}` : '')}`;
    const where = e.location ? ` at ${e.location}` : '';
    const calendar = calendars[e.calendarId] ? ` [${calendars[e.calendarId]}]` : '';
    return `- ${e.id ? `id ${e.id} | ` : ''}${when}: ${e.title || '(no title)'}${where}${calendar}`;
  });
  if (events.length > 60) lines.push(`(${events.length - 60} more events not listed)`);
  return `Events between ${from} and ${to}, in the user's time zone:\n${lines.join('\n')}`;
}

/** Contacts as lines the model reads. */
export function formatContacts(contacts, query) {
  const list = contacts.slice(0, 5).map((c) => {
    const { name, emails, company } = contactParts(c);
    return `- ${name || '(no name)'}: ${emails.join(', ') || 'no email address'}${company ? ` (${company})` : ''}`;
  });
  return list.length ? `Contacts matching "${query}":\n${list.join('\n')}` : `No contact matches "${query}".`;
}

/** Settings found, as the user sees them: Settings > page > setting: what it does. */
export function formatSettings(results, query, settingsName = 'Settings') {
  if (!results.length) return `No setting matches "${query}". Try other words, or say that you do not know where it is.`;
  const lines = results.map((r) => `- ${settingsName} > ${r.page} > ${r.label}${r.description ? `: ${r.description}` : ''}`);
  return `Settings matching "${query}" (names as the user sees them):\n${lines.join('\n')}`;
}

/** Units of the settings that are numbers. */
const SETTING_UNITS = { markAsReadDelay: 'ms', autoSaveDraftInterval: 'ms', sendDelaySeconds: 's', sessionTimeout: 'min' };

/** The user's preferences as lines the model reads. */
export function formatMySettings(settings) {
  const entries = Object.entries(settings ?? {});
  if (!entries.length) return 'No settings could be read.';
  const lines = entries.map(([key, value]) => `- ${key}: ${Array.isArray(value) ? value.join(', ') : String(value)}${SETTING_UNITS[key] ? ` ${SETTING_UNITS[key]}` : ''}`);
  return `The user's settings (internal names; find_setting gives the names they see):\n${lines.join('\n')}`;
}

/** Search results as lines the model reads, with the ids read_message takes; `where` names the folder searched. */
export function formatMessages(messages, query, zone, where = '') {
  const what = Object.entries(query).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ');
  const scope = where ? ` in ${where}` : '';
  if (!messages.length) return `No messages${scope} match (${what}).`;
  const lines = messages.map((m) => `- id ${m.id} | ${zone && m.receivedAt ? whenIn(zone, m.receivedAt) : (m.receivedAt ?? '')}${Array.isArray(m.keywords) ? (isUnread(m) ? ' | unread' : ' | read') : ''} | from ${m.from?.map(person).join(', ') || '?'} | ${m.subject || '(no subject)'}${m.preview ? ` | ${String(m.preview).slice(0, 120)}` : ''}`);
  return `Messages${scope} matching (${what}), newest first:\n${lines.join('\n')}`;
}

/** `files`: the message's attachment list, when read_attachment may read them (before the text, so clipping keeps it). */
function messageText(email, zone, files = '') {
  const from = Array.isArray(email.from) ? email.from.map(person).join(', ') : person(email.from);
  return clip(`From: ${from}\nDate: ${zone && email.receivedAt ? whenIn(zone, email.receivedAt) : (email.receivedAt ?? '')}\nSubject: ${email.subject ?? ''}${files ? `\n${files}` : ''}\n\n${email.text ?? email.preview ?? ''}`, MAX_TOOL_RESULT);
}

/** The attachments of a message read_message read, for read_attachment; '' where it can't read them. */
function attachmentList(email, ref, ctx) {
  if (!ctx.context?.flags?.attachments || email.blobsReadable === false) return '';
  const files = contextAttachments(email);
  if (!files.length) return '';
  return `Attachments (read one with read_attachment, id "${ref}"):\n${attachmentLines(files)}`;
}

/**
 * Run one tool. Resolves to text for the model, or { text, widget } with a
 * card for the panel; throws when the lookup failed (the chat tells the
 * model so).
 */
/**
 * Where search_mail looks: {} for all of the user's own mail, else the
 * folder (mailboxId), its account when that is another one, and a label.
 * Without `account` it is the account of the open folder. The webmail
 * searches another account one folder at a time.
 */
async function searchScope(api, args) {
  const wantedAccount = String(args.account ?? '').trim().slice(0, 200);
  const wantedFolder = String(args.folder ?? '').trim().slice(0, 200);
  const accounts = await mailAccounts(api);
  let account = null;
  if (wantedAccount) {
    account = findAccount(accounts, wantedAccount);
    if (!account) {
      throw new Error(accounts.length > 1
        ? `no account "${wantedAccount}"; the user's accounts are: ${accounts.map((a) => a.name).join(', ')}`
        : 'only the user\'s own mail can be searched here');
    }
  } else {
    account = accounts.find((a) => a.isOpen) ?? null;
  }
  const other = account && account.kind !== 'personal' ? account : null;
  if (!other && !wantedFolder) return {};
  const folders = foldersOf((await api.mailboxes.list()) ?? [], other?.accountId);
  if (other && !folders.length) throw new Error(`the folders of ${other.name} can't be read`);
  const folder = wantedFolder ? findFolder(folders, wantedFolder) : folders.find((m) => m.role === 'inbox');
  if (!folder) {
    const names = folders.map((m) => m.name).join(', ');
    throw new Error(wantedFolder
      ? `no folder "${wantedFolder}"${other ? ` in ${other.name}` : ''}; the folders are: ${names}`
      : `${other.name} has no inbox; give folder, one of: ${names}`);
  }
  const own = accounts.find((a) => a.kind === 'personal');
  const hint = other && !wantedAccount && own ? ` (the open folder's account; give account "${own.name}" for the user's own mail)` : '';
  return { mailboxId: folder.id, accountId: other?.accountId, label: `${other ? `${other.name}, folder ${folder.name}` : `the folder ${folder.name}`}${hint}` };
}

/** Names for the calendars of a lookup's events, "<name> of <account>" for another account's. */
async function calendarNames(api, events) {
  const ids = new Set(events.map((e) => e.calendarId).filter(Boolean));
  if (ids.size < 2 || typeof api.calendar?.listCalendars !== 'function') return {};
  try {
    const calendars = (await api.calendar.listCalendars()) ?? [];
    const accounts = [...ids].some(inOtherAccount) ? await mailAccounts(api) : [];
    const names = {};
    for (const c of calendars) {
      if (!ids.has(c.id) || !c.name) continue;
      const account = accounts.find((a) => a.accountId === accountOfId(c.id));
      names[c.id] = account ? `${c.name} of ${account.name}` : c.name;
    }
    return names;
  } catch {
    return {};
  }
}

/** The user's time zone for a lookup: the panel's, else the host's. */
function zoneOf(api, ctx) {
  return ctx.zone || userZone(api);
}

export async function runTool(api, name, args = {}, ctx = {}) {
  const area = areaTool(name);
  // An area's lookup that takes the place of one below runs where it is offered; elsewhere the one below does.
  if (area && (offered(area, ctx) || !(name in DEFINITIONS))) {
    if (!offered(area, ctx)) throw new Error(`${name} is not available here`);
    return area.run(api, args, ctx);
  }
  switch (name) {
    case 'read_original_message': {
      if (!ctx.inReplyToId) throw new Error('there is no original message');
      const email = await api.email.get(ctx.inReplyToId);
      if (!email) throw new Error('the message could not be read');
      return messageText(email, zoneOf(api, ctx));
    }
    case 'check_calendar': {
      const from = DATE_RE.test(args.from ?? '') ? args.from : null;
      let to = DATE_RE.test(args.to ?? '') ? args.to : from;
      if (!from) throw new Error('from must be a date like 2026-05-01');
      if (to < from) to = from;
      if (addDays(from, MAX_CALENDAR_DAYS) < to) to = addDays(from, MAX_CALENDAR_DAYS);
      // `to` of the api is exclusive: the day after the last day.
      const events = (await api.calendar.getEvents({ from, to: addDays(to, 1) })) ?? [];
      const calendars = await calendarNames(api, events);
      return {
        text: clip(formatEvents(events, { from, to, locale: api.i18n?.getLocale?.() ?? 'en', zone: zoneOf(api, ctx), calendars }), MAX_TOOL_RESULT),
        widget: calendarWidget(events, { from, to, zone: zoneOf(api, ctx) }),
      };
    }
    case 'find_contact': {
      const query = String(args.query ?? '').trim().slice(0, 200);
      if (!query) throw new Error('query is empty');
      const contacts = (await api.contacts.search(query)) ?? [];
      return { text: clip(formatContacts(contacts, query), MAX_TOOL_RESULT), widget: contactsWidget(contacts) };
    }
    case 'search_mail': {
      const query = {};
      for (const key of ['text', 'from', 'subject']) {
        const value = String(args[key] ?? '').trim().slice(0, 200);
        if (value) query[key] = value;
      }
      for (const key of ['after', 'before']) {
        if (args[key] !== undefined && args[key] !== '') {
          if (!DATE_RE.test(String(args[key]))) throw new Error(`${key} must be a date like 2026-05-01`);
          query[key] = args[key];
        }
      }
      if (!Object.keys(query).length) throw new Error('give at least one of text, from, subject, after or before');
      const limit = Math.min(MAX_SEARCH_RESULTS, Math.max(1, Number(args.limit) || 5));
      const where = await searchScope(api, args);
      const found = (await api.email.search({ ...query, ...(where.mailboxId ? { mailboxId: where.mailboxId } : {}), limit })) ?? [];
      // A search of every folder leaves out what is only in Junk or Trash (the user names the folder to search those).
      const messages = where.mailboxId ? found : await withoutLeftOut(api, found);
      // Another account's messages go to the model with their account in front.
      const listed = where.accountId ? messages.map((m) => ({ ...m, id: messageRef(m.id, where.accountId) })) : messages;
      // What this answer was given: only these can be named as spam (lib/spam.js).
      noteMail(ctx, messages, where.accountId);
      return { text: clip(formatMessages(listed, query, zoneOf(api, ctx), where.label), MAX_TOOL_RESULT), widget: emailsWidget(messages) };
    }
    case 'find_setting': {
      const query = String(args.query ?? '').trim().slice(0, 200);
      if (!query) throw new Error('query is empty');
      const results = (await api.app.searchSettings(query, { limit: 6 })) ?? [];
      return clip(formatSettings(results, query, ctx.settingsName), MAX_TOOL_RESULT);
    }
    case 'read_my_settings': {
      const settings = await api.app.getSettings();
      return clip(formatMySettings(settings), MAX_TOOL_RESULT);
    }
    case 'read_message': {
      const { id, accountId } = parseMessageRef(args.id);
      if (!id) throw new Error('id is empty');
      const email = await api.email.get(id, ...(accountId ? [accountId] : []));
      if (!email) throw new Error('no message with that id');
      return messageText(email, zoneOf(api, ctx), attachmentList(email, messageRef(id, accountId), ctx));
    }
    default:
      throw new Error(`unknown tool ${name}`);
  }
}
