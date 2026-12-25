/**
 * Quick Notes: a note per message, kept in this browser.
 *
 * - A reader notice drawn by the host (onReaderNotices) shows the note above
 *   a message that has one, on every device, with "Edit note".
 * - "Note" in the reader's actions (in More on phones) opens the editor.
 * - The editor is the side panel next to the message (email-detail-sidebar)
 *   where the reader has one, else a dialog (a sheet on phones): the panel
 *   answers api.ui.openPanel with null where there is none.
 * - The notice follows edits at once through api.storage.onChange.
 */

const React = require('react');
const slotApi = require('@plugin-host');

import { accountOf, makeNoteEditor, messageIdOf, noteOf, notesOf, NOTES_KEY } from './lib/notes.js';

const NoteEditor = makeNoteEditor(React, slotApi);

let api = null;

/**
 * Settled once activate() has what the notices need. The reader may ask
 * before that (many plugins starting); the answer waits for it, up to 4 s
 * of the host's 5.
 */
let markReady;
const ready = new Promise((resolve) => { markReady = resolve; });
const whenReady = () => Promise.race([ready, new Promise((resolve) => setTimeout(resolve, 4000))]);
let notes = {};
/**
 * Messages the reader asked about, to update their notice: `accountId` as the
 * reader names them (absent unless several accounts are listed together),
 * `owner` the account they are in, once it was needed.
 */
const seen = new Map();

const t = (key, vars) => api.i18n.t(key, vars);

/** The notice for one of the `seen` messages, or none. */
async function noticesFor(message) {
  if (!api || api.plugin.settings?.showBanner === false) return [];
  // The host is only asked for the account when there is a note for this id.
  if (!Object.keys(notes).some((key) => messageIdOf(key) === message.id)) return [];
  message.owner ??= accountOf(api, message.id, message.accountId);
  const accountId = await message.owner;
  const note = noteOf(notes, message.id, accountId);
  if (!note?.text?.trim()) return [];
  return [{
    id: 'note',
    tone: 'neutral',
    icon: 'note',
    title: t('note'),
    text: note.text,
    actions: [{ id: 'edit', label: t('action.edit'), icon: 'pencil' }],
  }];
}

/** The side panel where the reader has one, else the dialog. */
export async function openEditor(context) {
  const emailId = context?.emailId;
  if (!emailId) return;
  let opened = null;
  try {
    opened = await api.ui.openPanel('email-detail-sidebar');
  } catch (err) {
    api.log.warn('quick-notes: no side panel', err);
  }
  if (opened === true) return;
  await api.ui.openDialog({
    title: t('note'),
    slot: 'plugin-dialog',
    width: 480,
    extraProps: { emailId, ...(context.accountId ? { accountId: context.accountId } : {}) },
  });
}

/** Show the note of a message the reader has open as it is now. */
async function update(message) {
  const { id, accountId } = message;
  try {
    await api.ui.setReaderNotices({ id, ...(accountId ? { accountId } : {}) }, await noticesFor(message));
  } catch { /* the reader has moved on */ }
}

async function setActions() {
  await api.ui.setActions('reader-actions', [{ id: 'note', label: t('note'), icon: 'note', static: true }]);
}

export const slots = {
  'email-detail-sidebar': {
    component: NoteEditor,
    order: 20,
  },
  'plugin-dialog': {
    component: NoteEditor,
  },
};

export const hooks = {
  async onReaderNotices(_notices, { email } = {}) {
    if (!email?.id) return [];
    await whenReady();
    // Read anew: after a switch to another account the storage is that account's.
    if (api) notes = notesOf(await api.storage.get(NOTES_KEY));
    const message = { id: email.id, accountId: email.accountId };
    seen.set(`${email.accountId ?? ''}/${email.id}`, message);
    if (seen.size > 300) seen.delete(seen.keys().next().value);
    return noticesFor(message);
  },
  async onAction({ surface, actionId, context } = {}) {
    if ((surface === 'reader-actions' && actionId === 'note') || (surface === 'reader-notices' && actionId === 'edit')) {
      await openEditor(context);
    }
  },
};

export async function activate(pluginApi) {
  api = pluginApi;
  notes = notesOf(await api.storage.get(NOTES_KEY));
  markReady();
  api.storage.onChange(NOTES_KEY, ({ value }) => {
    const before = notes;
    notes = notesOf(value);
    // Messages whose note changed show the new one at once.
    const changed = new Set([...Object.keys(before), ...Object.keys(notes)]
      .filter((key) => before[key]?.text !== notes[key]?.text)
      .map(messageIdOf));
    for (const message of seen.values()) if (changed.has(message.id)) void update(message);
  });
  api.plugin.onSettingsChange(() => {
    for (const message of seen.values()) void update(message);
  });
  await setActions();
}
