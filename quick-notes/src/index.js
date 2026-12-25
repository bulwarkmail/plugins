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

import { makeNoteEditor, notesOf, NOTES_KEY } from './lib/notes.js';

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
/** emailId -> accountId of messages the reader asked about, to update their notice. */
const seen = new Map();

const t = (key, vars) => api.i18n.t(key, vars);

/** The notice for a message, or none. */
export function noticesFor(emailId) {
  if (!api || !emailId || api.plugin.settings?.showBanner === false) return [];
  const note = notes[emailId];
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
function update(id, accountId) {
  Promise.resolve(api.ui.setReaderNotices({ id, ...(accountId ? { accountId } : {}) }, noticesFor(id))).catch(() => {});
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
    seen.set(email.id, email.accountId);
    if (seen.size > 300) seen.delete(seen.keys().next().value);
    return noticesFor(email.id);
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
    for (const id of new Set([...Object.keys(before), ...Object.keys(notes)])) {
      if (before[id]?.text === notes[id]?.text || !seen.has(id)) continue;
      const accountId = seen.get(id);
      update(id, accountId);
    }
  });
  api.plugin.onSettingsChange(() => {
    for (const [id, accountId] of seen) update(id, accountId);
  });
  await setActions();
}
