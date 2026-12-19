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

async function moveAll(api, ids, mailboxId, accountId) {
  for (const part of chunks(ids, MOVE_AT_A_TIME)) {
    await api.email.move(part, mailboxId, accountId);
  }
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
    try {
      await moveAll(api, part.map((m) => m.id), folder.id, accountId);
      done += part.length;
    } catch (error) {
      api.log.warn('moving into the snooze folder failed', error?.message ?? error);
      failed += part.length;
      // Not moved, so not snoozed: the keywords go back to what they were.
      for (const m of part) {
        const restore = m.hadKeyword ? { ...m.before } : { ...m.before, [keyword]: false };
        await updateKeywords(api, m.id, restore, accountId).catch(() => {});
      }
    }
  }
  return { done, failed };
}

/**
 * Brings messages back to the Inbox now: unread again, the snooze keyword off.
 * Returns { done, failed }. Throws SnoozeError('no-inbox') without an Inbox.
 */
export async function bringBack(api, cfg, { emailIds, accountId }) {
  const mailboxes = await api.mailboxes.list();
  const inbox = (mailboxes ?? []).find((m) => m.role === 'inbox');
  if (!inbox) throw new SnoozeError('no-inbox');

  let done = 0;
  let failed = 0;
  const toMove = [];
  for (const id of emailIds) {
    try {
      const email = await api.email.get(id, accountId);
      if (!email) throw new Error(NOT_LOADED);
      const change = { $seen: false };
      for (const old of snoozeKeywords(cfg.prefix, email.keywords)) change[old.keyword] = false;
      await updateKeywords(api, id, change, accountId);
      if (mailboxIdsOf(email).includes(inbox.id)) done++;
      else toMove.push(id);
    } catch (error) {
      api.log.warn('bringing back failed for', id, error?.message ?? error);
      failed++;
    }
  }
  for (const part of chunks(toMove, MOVE_AT_A_TIME)) {
    try {
      await moveAll(api, part, inbox.id, accountId);
      done += part.length;
    } catch (error) {
      api.log.warn('moving to the Inbox failed', error?.message ?? error);
      failed += part.length;
    }
  }
  return { done, failed };
}
