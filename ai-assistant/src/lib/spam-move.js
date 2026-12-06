// Moving the spam of an answer to the Junk folder, on the user's click on
// the line under the answer (ui/panel/SpamLine.jsx), and taking it back.
// The click is the user's own action, so it works whatever their action
// mode is (off, ask first, automatic) and asks no model; only the admin's
// "Off: the assistant only answers" takes the button away.
//
// The move goes the way move_message and batch_messages go: the user's own
// mail through the webmail's batch call where it has one (one entry in the
// app's undo history, any list may be open), else through email.move; a
// team or shared mailbox's mail into that mailbox's own Junk folder.

import { moveMessages } from './actions.js';
import { actionCaps } from './areas/actions.js';
import { foldersOf, inOtherAccount, mailAccounts, otherAccountOf } from './accounts.js';

/** Most messages one click checks and moves. */
export const MAX_SPAM_MOVE = 100;

/** A folder id of a message as the folder list names it (another account's is "<accountId>:<id>"). */
const listedBox = (other, id) => (other && id && !inOtherAccount(id) ? `${other}:${id}` : id);

/**
 * What can be done with each message of the set, by its ref:
 *   { other, junk } it can go to `junk`, the Junk folder of its mailbox
 *                   (`other`: the account when that is not the user's own)
 *   'stay'          it can't be moved: the webmail or the administrator
 *                   doesn't let the assistant move mail, its mailbox has no
 *                   Junk folder, or the user may only read that mailbox
 *   'away'          it is in Junk or the trash already
 */
export async function spamPlaces(api, items, config = {}) {
  const allowed = typeof api?.email?.move === 'function' && config.actions !== 'off';
  let mailboxes = [];
  try { mailboxes = (await api.mailboxes.list()) ?? []; } catch { mailboxes = []; }
  const readOnly = new Set((await mailAccounts(api)).filter((a) => a.isReadOnly === true).map((a) => a.accountId));
  const places = new Map();
  for (const item of items) {
    const other = otherAccountOf(item, mailboxes);
    const folders = foldersOf(mailboxes, other);
    const box = folders.find((m) => m.id === listedBox(other, item.box));
    if (box && (box.role === 'junk' || box.role === 'trash')) places.set(item.ref, 'away');
    else {
      const junk = folders.find((m) => m.role === 'junk');
      places.set(item.ref, allowed && junk && !readOnly.has(item.accountId) ? { ...(other ? { other } : {}), junk } : 'stay');
    }
  }
  return places;
}

/**
 * Which of the messages are still in the folder they were in when the
 * answer was given: Set of refs. A message that is gone, was moved, or
 * can't be read is not in it.
 */
export async function spamStillThere(api, items, places) {
  const there = new Set();
  await Promise.all(items.slice(0, MAX_SPAM_MOVE).map(async (item) => {
    const other = places?.get(item.ref)?.other;
    try {
      const email = await api.email.get(item.id, ...(other ? [other] : []));
      const boxes = Array.isArray(email?.mailboxIds) ? email.mailboxIds : Object.keys(email?.mailboxIds ?? {}).filter((id) => email.mailboxIds[id]);
      if (email && (!item.box || boxes.includes(item.box))) there.add(item.ref);
    } catch { /* gone, or not this login's to read */ }
  }));
  return there;
}

/** Move messages of one account into one of its folders; the batch call's undo token, or null. */
async function moveGroup(api, ids, other, folderId) {
  if (!other && actionCaps(api).batch) {
    let result;
    try {
      result = await api.email.batch({ emailIds: ids, action: 'move', mailboxId: folderId });
    } catch {
      // The batch call takes fewer folders than a plain move (none shared with others): try that one.
      await moveMessages(api, ids, other, folderId);
      return null;
    }
    if (!Number(result?.done ?? 0)) throw new Error('the messages could not be moved');
    return typeof result?.undoToken === 'string' && result.undoToken ? result.undoToken : null;
  }
  await moveMessages(api, ids, other, folderId);
  return null;
}

/**
 * Move `items` (each with a place of spamPlaces) to Junk. Resolves to what
 * the turn keeps: { at, refs, folder, back: [{ ids, other?, box, token? }] },
 * or null when none of them is still where it was. Throws when the webmail
 * refused all of it.
 */
export async function moveSpam(api, items, places, now = Date.now()) {
  const movable = items.filter((item) => typeof places.get(item.ref) === 'object').slice(0, MAX_SPAM_MOVE);
  const there = await spamStillThere(api, movable, places);
  const groups = new Map();
  for (const item of movable) {
    if (!there.has(item.ref)) continue;
    const { other, junk } = places.get(item.ref);
    // Back to where each one was: one group per mailbox and folder.
    const key = `${other ?? ''}\n${item.box ?? ''}`;
    const group = groups.get(key) ?? { other, junk, box: item.box, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  if (!groups.size) return null;
  const refs = [];
  const back = [];
  let folder = '';
  let failure = null;
  for (const group of groups.values()) {
    const ids = group.items.map((item) => item.id);
    try {
      const token = await moveGroup(api, ids, group.other, group.junk.id);
      refs.push(...group.items.map((item) => item.ref));
      folder = folder || group.junk.name;
      if (group.box) back.push({ ids, ...(group.other ? { other: group.other } : {}), box: group.box, ...(token ? { token } : {}) });
    } catch (err) {
      failure = err;
    }
  }
  if (!refs.length) throw failure ?? new Error('the messages could not be moved');
  return { at: now, refs, folder, back };
}

/** Take a move of moveSpam back: the messages go back to the folders they were in. */
export async function undoSpamMove(api, moved) {
  for (const step of moved?.back ?? []) {
    // The webmail's own undo first (it also clears the app's undo entry);
    // its token is gone after a reload or half an hour, then they move back.
    if (step.token) {
      try {
        await api.email.undoBatch(step.token);
        continue;
      } catch { /* the token is gone: move them back */ }
    }
    await moveGroup(api, step.ids, step.other, step.box);
  }
}
