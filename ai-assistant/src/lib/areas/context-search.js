// Area "context": the mail search on webmails that have api.email.query
// (flag mailQuery). It takes the place of the search_mail of tools.js there:
// the total and paging past the first page, read state, stars, attachments,
// tags, a recipient, one folder or a whole account, and a count mode.
// Junk and Trash stay out unless the user asks for them. Older webmails
// keep the search of tools.js, which offers what api.email.search can do.
//
// This file imports nothing from the other areas or from tools.js and
// actions.js, so it can be loaded from either side.

import { has } from '../caps.js';
import { whenIn } from '../clock.js';
import { findAccount, foldersOf, mailAccounts, messageRef } from '../accounts.js';
import { emailsWidget } from '../widgets.js';
import { noteMail } from '../spam.js';

/** Messages one search lists unless the model asks for another number. */
export const SEARCH_ROWS = 10;
/** Most messages one search lists (the webmail's page). */
export const MAX_SEARCH_ROWS = 50;
/** Characters of a message's first lines in a row: in a list of up to SEARCH_ROWS, and in a longer one. */
export const PREVIEW_CHARS = 120;
export const PREVIEW_CHARS_LONG = 60;
/** Longest sender and subject in a row, in characters. */
const FROM_CHARS = 80;
const SUBJECT_CHARS = 140;
/** Longest search result handed to the model, in characters; rows that don't fit are left for the next page. */
export const MAX_SEARCH_CHARS = 12_000;
/** The folders a search leaves out unless the user asks for them, by role. */
export const LEFT_OUT_ROLES = ['junk', 'trash'];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Whether this webmail has the search with totals. */
export const hasMailQuery = (api) => has(api, 'mailQuery', 'email.query');

/** Whether a message is unread (no $seen keyword). */
export const isUnread = (m) => !(Array.isArray(m?.keywords) && m.keywords.includes('$seen'));
const isStarred = (m) => Array.isArray(m?.keywords) && m.keywords.includes('$flagged');

/** Text from a message as one plain piece of a row: no line breaks, no "|" that would look like a new column. */
function cell(value, max) {
  const flat = String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s*\|\s*/g, ' / ').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function person(p) {
  if (!p) return '';
  return p.name && p.email ? `${p.name} <${p.email}>` : (p.email || p.name || '');
}

/** The wall clock of `zone` at an instant, as if it were UTC, in ms. */
function wallClock(zone, at) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(at))) parts[p.type] = Number(p.value);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/** The instant a calendar day ('YYYY-MM-DD') starts in `zone`, as ISO 8601. */
export function dayStart(zone, date) {
  const wanted = new Date(`${date}T00:00:00Z`).getTime();
  let at = wanted;
  try {
    // Twice: the first guess can land on the other side of a clock change.
    for (let i = 0; i < 2; i += 1) at -= wallClock(zone, at) - wanted;
  } catch {
    at = wanted;
  }
  return new Date(at).toISOString();
}

/** The folder a name or role means: the role first, then the name, then the one name that contains it (as actions.js finds folders). */
function folderNamed(folders, wanted) {
  const want = String(wanted ?? '').trim().toLowerCase();
  if (!want) return null;
  const roles = { spam: 'junk', 'deleted items': 'trash', bin: 'trash' };
  const role = roles[want] ?? want;
  const partial = folders.filter((m) => String(m.name ?? '').toLowerCase().includes(want));
  return folders.find((m) => m.role === role)
    ?? folders.find((m) => String(m.name ?? '').toLowerCase() === want)
    ?? (partial.length === 1 ? partial[0] : null);
}

/**
 * Messages without the ones that are only in Junk or Trash (a search of
 * every folder on a webmail that can't leave folders out). Unchanged when
 * the folders can't be read.
 */
export async function withoutLeftOut(api, messages) {
  let folders;
  try { folders = (await api.mailboxes.list()) ?? []; } catch { return messages; }
  const out = new Set(folders.filter((m) => LEFT_OUT_ROLES.includes(m.role)).map((m) => m.id));
  if (!out.size) return messages;
  return messages.filter((m) => !(Array.isArray(m.mailboxIds) && m.mailboxIds.length > 0 && m.mailboxIds.every((id) => out.has(id))));
}

/**
 * Where a search looks. Without `account` it is the account of the open
 * folder. One folder when `folder` names it; else every folder of the
 * account, without Junk and Trash unless `include_junk_trash`.
 * Resolves to { query: what api.email.query takes, accountId: set for
 * another account, label, folders: the account's folders }.
 */
export async function searchScope(api, args) {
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
  let folders = [];
  try {
    folders = foldersOf((await api.mailboxes.list()) ?? [], other?.accountId);
  } catch {
    folders = [];
  }
  if (other && !folders.length) throw new Error(`the folders of ${other.name} can't be read`);
  const own = accounts.find((a) => a.kind === 'personal');
  const hint = other && !wantedAccount && own ? ` (the open folder's account; give account "${own.name}" for the user's own mail)` : '';
  if (wantedFolder) {
    const folder = folderNamed(folders, wantedFolder);
    if (!folder) throw new Error(`no folder "${wantedFolder}"${other ? ` in ${other.name}` : ''}; the folders are: ${folders.map((m) => m.name).join(', ')}`);
    return { query: { mailboxId: folder.id }, accountId: other?.accountId, folders, label: `${other ? `${other.name}, folder ${folder.name}` : `the folder ${folder.name}`}${hint}` };
  }
  const out = args.include_junk_trash === true ? [] : folders.filter((m) => LEFT_OUT_ROLES.includes(m.role));
  const except = out.length ? ` (without ${out.map((m) => m.name).join(' and ')})` : '';
  return {
    query: { ...(other ? { accountId: other.accountId } : {}), ...(out.length ? { excludeMailboxIds: out.map((m) => m.id) } : {}) },
    accountId: other?.accountId,
    folders,
    label: `${other ? `all folders of ${other.name}` : 'all folders'}${except}${hint}`,
  };
}

/** The keyword of one of the user's tags, by its name (api.keywords.list). */
async function tagKeyword(api, wanted) {
  const want = String(wanted ?? '').trim().toLowerCase().slice(0, 100);
  let tags = [];
  try { tags = (await api.keywords.list()) ?? []; } catch { tags = []; }
  const label = (k) => String(k.label ?? '').toLowerCase();
  const partial = tags.filter((k) => label(k).includes(want));
  const tag = tags.find((k) => label(k) === want) ?? tags.find((k) => String(k.id) === String(wanted).trim()) ?? (partial.length === 1 ? partial[0] : null);
  if (!tag) throw new Error(`no tag "${String(wanted).trim().slice(0, 100)}"; the tags are: ${tags.map((k) => k.label || k.id).join(', ') || 'none'}`);
  return { keyword: `$label:${tag.id}`, label: tag.label || tag.id };
}

/** What the model asked for, as words: the conditions of a search in its result's first line. */
function conditionsLine(shown) {
  const parts = Object.entries(shown).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => (v === true ? k : `${k}=${JSON.stringify(v)}`));
  return parts.length ? parts.join(', ') : 'no condition';
}

/**
 * A page of results as lines the model reads. `page`: { emails, total,
 * position, hasMore }; `scope`: of searchScope; `shown`: the conditions.
 * Rows past MAX_SEARCH_CHARS are left out and the next offset says where
 * to go on.
 */
export function formatPage(page, { scope, shown, zone, oldestFirst = false }) {
  const where = scope.label ? ` in ${scope.label}` : '';
  const what = conditionsLine(shown);
  const total = page.total;
  if (!page.emails.length) {
    return total > 0
      ? `No messages at offset ${page.position}: only ${total}${where} match (${what}).`
      : `No messages${where} match (${what}).`;
  }
  const names = new Map(scope.folders.map((m) => [m.id, m.name]));
  const preview = page.emails.length > SEARCH_ROWS ? PREVIEW_CHARS_LONG : PREVIEW_CHARS;
  const rows = [];
  let used = 0;
  for (const m of page.emails) {
    const marks = [isUnread(m) ? 'unread' : 'read', isStarred(m) ? 'starred' : '', m.hasAttachment ? 'attachment' : ''].filter(Boolean).join(', ');
    // The folder only where several were searched.
    const folder = scope.query.mailboxId ? '' : (m.mailboxIds ?? []).map((id) => names.get(id)).filter(Boolean).join(', ');
    const row = [
      `- id ${messageRef(m.id, scope.accountId)}`,
      zone && m.receivedAt ? whenIn(zone, m.receivedAt) : (m.receivedAt ?? ''),
      marks,
      `from ${cell((m.from ?? []).map(person).join(', '), FROM_CHARS) || '?'}`,
      ...(folder ? [`in ${cell(folder, 60)}`] : []),
      cell(m.subject, SUBJECT_CHARS) || '(no subject)',
      ...(m.preview ? [cell(m.preview, preview)] : []),
    ].join(' | ');
    if (used + row.length > MAX_SEARCH_CHARS && rows.length) break;
    rows.push(row);
    used += row.length + 1;
  }
  const first = page.position + 1;
  const last = page.position + rows.length;
  const more = last < total || page.hasMore;
  const head = `Messages ${first} to ${last} of ${total}${where} matching (${what}), ${oldestFirst ? 'oldest' : 'newest'} first:`;
  const tail = more ? `\n${total - last} more match: call search_mail again with offset ${last} for the next ones.` : '';
  return `${head}\n${rows.join('\n')}${tail}`;
}

const PARAMETERS = {
  type: 'object',
  properties: {
    text: { type: 'string', description: 'Words to find in sender, recipients, subject or body (whole words)' },
    from: { type: 'string', description: 'Sender name or address' },
    to: { type: 'string', description: 'Recipient name or address (To, Cc or Bcc)' },
    subject: { type: 'string', description: 'Words of the subject' },
    after: { type: 'string', description: 'Received on or after this day, YYYY-MM-DD (the user\'s time zone)' },
    before: { type: 'string', description: 'Received before this day, not including it, YYYY-MM-DD' },
    unread: { type: 'boolean', description: 'true: only unread mail; false: only read mail' },
    starred: { type: 'boolean', description: 'true: only starred mail; false: only mail without a star' },
    has_attachment: { type: 'boolean', description: 'true: only mail with attachments; false: only mail without' },
    tag: { type: 'string', description: 'Only mail with this tag of the user, by the tag\'s name' },
    account: { type: 'string', description: 'Whose mail: the name or address of one of the user\'s mail accounts (their own, a team mailbox or one shared with them)' },
    folder: { type: 'string', description: 'Only this folder, by name or role (inbox, sent, drafts, archive, junk, trash). Without it every folder is searched' },
    include_junk_trash: { type: 'boolean', description: 'Also search Junk and Trash. Only when the user asks for spam or deleted mail' },
    limit: { type: 'integer', description: `How many to list, 1 to ${MAX_SEARCH_ROWS} (default ${SEARCH_ROWS})` },
    offset: { type: 'integer', description: 'Skip this many results, to read on after an earlier search with the same conditions' },
    oldest_first: { type: 'boolean', description: 'List the oldest first instead of the newest (for example to find the first mail from someone)' },
    count_only: { type: 'boolean', description: 'Only count: answers how many messages match, without listing them. Use it for "how many" questions' },
  },
  additionalProperties: false,
};

/** The conditions of a search as api.email.query takes them, and as the result names them. */
async function conditionsOf(api, args, zone) {
  const query = {};
  const shown = {};
  for (const [arg, field] of [['text', 'text'], ['from', 'from'], ['to', 'recipient'], ['subject', 'subject']]) {
    const value = String(args[arg] ?? '').trim().slice(0, 200);
    if (value) { query[field] = value; shown[arg] = value; }
  }
  for (const key of ['after', 'before']) {
    if (args[key] === undefined || args[key] === '') continue;
    if (!DATE_RE.test(String(args[key]))) throw new Error(`${key} must be a date like 2026-05-01`);
    query[key] = dayStart(zone, args[key]);
    shown[key] = args[key];
  }
  for (const [arg, field] of [['unread', 'unread'], ['starred', 'flagged'], ['has_attachment', 'hasAttachment']]) {
    if (typeof args[arg] !== 'boolean') continue;
    query[field] = args[arg];
    shown[arg] = args[arg];
  }
  if (String(args.tag ?? '').trim()) {
    const tag = await tagKeyword(api, args.tag);
    query.keyword = tag.keyword;
    shown.tag = tag.label;
  }
  return { query, shown };
}

export const searchTools = [
  {
    name: 'search_mail',
    description: 'Search the user\'s mail. Lists matching messages, newest first, with id, date, read or unread, sender, folder, subject and first lines, and says how many match in all; read one with read_message. Every condition given has to match; none lists the newest mail. Searches every folder (without Junk and Trash) of the account of the open folder unless account or folder name another. For more than one page call it again with offset. For "how many" questions set count_only.',
    parameters: PARAMETERS,
    // Where the webmail has the search with totals (the panel says so in ctx.host).
    available: (ctx) => ctx.lookups !== false && ctx.host?.mailQuery === true,
    run: async (api, args, ctx) => {
      const zone = ctx.zone || 'UTC';
      const { query, shown } = await conditionsOf(api, args, zone);
      const scope = await searchScope(api, args);
      const oldestFirst = args.oldest_first === true;
      if (args.count_only === true) {
        const counted = await api.email.query({ ...query, ...scope.query, countOnly: true });
        const total = Number(counted?.total) || 0;
        return `${total} ${total === 1 ? 'message matches' : 'messages match'} in ${scope.label} (${conditionsLine(shown)}).`;
      }
      const limit = Math.min(MAX_SEARCH_ROWS, Math.max(1, Number.isInteger(args.limit) ? args.limit : SEARCH_ROWS));
      const position = Number.isInteger(args.offset) && args.offset > 0 ? args.offset : 0;
      const found = await api.email.query({ ...query, ...scope.query, limit, ...(position ? { position } : {}), ...(oldestFirst ? { oldestFirst: true } : {}) });
      const emails = Array.isArray(found?.emails) ? found.emails : [];
      // What this answer was given: only these can be named as spam (lib/spam.js).
      noteMail(ctx, emails, scope.accountId);
      // Never a total below what the page shows; an empty page past the end proves nothing.
      const counted = Number(found?.total) || 0;
      const page = { emails, total: emails.length ? Math.max(counted, position + emails.length) : counted, position, hasMore: found?.hasMore === true };
      return { text: formatPage(page, { scope, shown, zone, oldestFirst }), widget: emailsWidget(emails, scope.accountId) };
    },
    kind: 'panel.steps.kind.search_mail',
    icon: 'search',
  },
];
