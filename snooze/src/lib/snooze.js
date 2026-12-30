// The three things a user can do with a message: snooze it (or change when it
// comes back) and bring it back at once. All of them work through the host's
// api, so they are tested against a stand-in for it.
import { dueKeyword, snoozeKeywords } from './keyword.js';

/** A failure the user should hear about in words, not as an error text. */
export class SnoozeError extends Error {
  constructor(code, detail) {
    super(`${code}${detail ? `: ${detail}` : ''}`);
    this.code = code;
    this.detail = detail;
  }
}

// api.email.move takes at most 100 messages.
const MOVE_AT_A_TIME = 100;

// api.email.get gives null for a message that is gone, but also when the
// request failed (no network): the log must not claim more than it knows.
const NOT_LOADED = 'could not load the message';

const norm = (s) => String(s ?? '').trim().toLowerCase();

/** The folder a path ("Snooze" or "Parent/Snooze") names; null if there is none. */
export function findFolder(mailboxes, path) {
  const names = String(path ?? '').split('/').map(norm).filter(Boolean);
  if (!names.length) return null;
  let parentId = null;
  let found = null;
  for (const name of names) {
    found = (mailboxes ?? []).find((m) => norm(m.name) === name && (m.parentId ?? null) === parentId) ?? null;
    if (!found) return null;
    parentId = found.id;
  }
  return found;
}

const mailboxIdsOf = (email) => {
  const ids = email?.mailboxIds;
  return Array.isArray(ids) ? ids : Object.keys(ids ?? {});
};

const chunks = (list, size) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

async function updateKeywords(api, id, change, accountId) {
  const ok = await api.email.updateKeywords(id, change, accountId);
  // false: another plugin stopped the change.
  if (ok === false) throw new Error('a plugin stopped the change');
}

/**
 * Moves up to MOVE_AT_A_TIME messages. Returns the ids of those that stayed where they were:
 * Bulwark doesn't say when another plugin stops a move.
 */
async function moveTo(api, ids, mailboxId, accountId) {
  await api.email.move(ids, mailboxId, accountId);
  const stayed = [];
  for (const id of ids) {
    const email = await Promise.resolve(api.email.get(id, accountId)).catch(() => null);
    if (!email || !mailboxIdsOf(email).includes(mailboxId)) stayed.push(id);
  }
  if (stayed.length) api.log.warn('could not confirm the move of', stayed);
  return stayed;
}

const LIST_PAGE = 100;
const LIST_PAGES = 20;

/** The ids of the messages in a folder as the server has them; null when they can't all be read. */
async function idsIn(api, mailboxId) {
  const ids = new Set();
  try {
    for (let page = 0; page < LIST_PAGES; page++) {
      const emails = await api.email.list({ mailboxId, limit: LIST_PAGE, position: page * LIST_PAGE });
      for (const email of emails) ids.add(email.id);
      if (emails.length < LIST_PAGE) return ids;
    }
  } catch (error) {
    api.log.warn('could not read the snooze folder', error?.message ?? error);
  }
  return null;
}

/**
 * Snoozes messages until `at`: each gets the due keyword (an older snooze
 * keyword is taken off) and goes into the snooze folder, unless it is there
 * already (then this changes when it comes back). Returns { done, failed }.
 * Throws SnoozeError('no-folder') when the account has no snooze folder.
 */
export async function schedule(api, cfg, { emailIds, accountId, at }) {
  const mailboxes = await api.mailboxes.list();
  const folder = findFolder(mailboxes, cfg.folder);
  if (!folder) throw new SnoozeError('no-folder', cfg.folder);
  const keyword = dueKeyword(cfg.prefix, at);

  let done = 0;
  let failed = 0;
  const toMove = [];
  for (const id of emailIds) {
    try {
      const email = await api.email.get(id, accountId);
      if (!email) throw new Error(NOT_LOADED);
      const change = { [keyword]: true };
      // What the message had before, so a failed move can put it back.
      const before = {};
      for (const old of snoozeKeywords(cfg.prefix, email.keywords)) {
        before[old.keyword] = true;
        if (old.keyword.toLowerCase() !== keyword) change[old.keyword] = false;
      }
      await updateKeywords(api, id, change, accountId);
      const hadKeyword = Object.keys(before).some((k) => k.toLowerCase() === keyword);
      if (mailboxIdsOf(email).includes(folder.id)) done++;
      else toMove.push({ id, hadKeyword, before });
    } catch (error) {
      api.log.warn('snooze failed for', id, error?.message ?? error);
      failed++;
    }
  }

  for (const part of chunks(toMove, MOVE_AT_A_TIME)) {
    let stayed = part;
    try {
      const ids = await moveTo(api, part.map((m) => m.id), folder.id, accountId);
      stayed = part.filter((m) => ids.includes(m.id));
    } catch (error) {
      api.log.warn('moving into the snooze folder failed', error?.message ?? error);
    }
    // A move can go through although its answer was lost, and Bulwark gives the open message
    // as it was before. In the folder without its due time a message would never come back, so
    // the folder itself is asked, and where it can't be, the due time stays: outside it does nothing.
    const inFolder = stayed.length ? await idsIn(api, folder.id) : null;
    if (inFolder) stayed = stayed.filter((m) => !inFolder.has(m.id));
    done += part.length - stayed.length;
    failed += stayed.length;
    if (!inFolder) continue;
    // Not moved, so not snoozed: the keywords go back to what they were.
    for (const m of stayed) {
      const restore = m.hadKeyword ? { ...m.before } : { ...m.before, [keyword]: false };
      await updateKeywords(api, m.id, restore, accountId).catch(() => {});
    }
  }
  return { done, failed };
}

/**
 * Brings messages back to the Inbox now: unread again, the snooze keyword off.
 * Moved first: a message that stays in the snooze folder keeps its due time, so
 * it still comes back then; the keyword does nothing outside that folder.
 * Returns { done, failed }. Throws SnoozeError('no-inbox') without an Inbox.
 */
export async function bringBack(api, cfg, { emailIds, accountId }) {
  const mailboxes = await api.mailboxes.list();
  const inbox = (mailboxes ?? []).find((m) => m.role === 'inbox');
  if (!inbox) throw new SnoozeError('no-inbox');

  let done = 0;
  let failed = 0;
  const inInbox = [];
  const toMove = [];
  for (const id of emailIds) {
    try {
      const email = await api.email.get(id, accountId);
      if (!email) throw new Error(NOT_LOADED);
      const change = { $seen: false };
      for (const old of snoozeKeywords(cfg.prefix, email.keywords)) change[old.keyword] = false;
      (mailboxIdsOf(email).includes(inbox.id) ? inInbox : toMove).push({ id, change });
    } catch (error) {
      api.log.warn('bringing back failed for', id, error?.message ?? error);
      failed++;
    }
  }
  for (const part of chunks(toMove, MOVE_AT_A_TIME)) {
    try {
      const stayed = await moveTo(api, part.map((m) => m.id), inbox.id, accountId);
      inInbox.push(...part.filter((m) => !stayed.includes(m.id)));
      failed += stayed.length;
    } catch (error) {
      api.log.warn('moving to the Inbox failed', error?.message ?? error);
      failed += part.length;
    }
  }
  for (const { id, change } of inInbox) {
    try {
      await updateKeywords(api, id, change, accountId);
      done++;
    } catch (error) {
      api.log.warn('taking the due time off failed for', id, error?.message ?? error);
      failed++;
    }
  }
  return { done, failed };
}
