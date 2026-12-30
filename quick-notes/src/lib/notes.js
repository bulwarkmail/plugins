// The note editor, drawn with the app's UI kit: the side panel next to the
// open message (email-detail-sidebar) and the dialog that stands in for it
// where the reader has no panel (phones, the Pro interface). Every visible
// string comes from the manifest's locales via api.i18n.t. Built from a
// factory so tests can hand in React and a fake api.

import { DialogButtons, EmptyState, Panel, Stack, Text, Textarea } from '@plugin-host/ui';

export const SAVE_DELAY_MS = 500;
export const NOTES_KEY = 'notes';

/** The notes map from storage, whatever was stored. */
export function notesOf(stored) {
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
}

/** The message id in a key of the notes map. */
export const messageIdOf = (key) => key.slice(key.lastIndexOf('/') + 1);

/**
 * The key of a message's note: account and id, since ids repeat between
 * accounts. Notes of older versions are under the id alone. Without the
 * account it is the only note of a message with this id, else the id.
 */
export function noteKey(map, emailId, accountId) {
  if (accountId) return `${accountId}/${emailId}`;
  const known = Object.keys(map).filter((key) => key !== emailId && messageIdOf(key) === emailId);
  return known.length === 1 ? known[0] : emailId;
}

/** A message's note; one kept under the id alone counts while there is no other. */
export function noteOf(map, emailId, accountId) {
  return map[noteKey(map, emailId, accountId)] ?? map[emailId] ?? null;
}

/** The account a message is in: the one the host named, else asked of the host; null when it can't say. */
export async function accountOf(api, emailId, accountId) {
  if (accountId) return accountId;
  try {
    return (await api.email.get(emailId))?.accountId ?? null;
  } catch {
    return null;
  }
}

/**
 * Stores `text` under a message's `key` (see noteKey) in the notes map,
 * keeping the newest `maxNotes`. It takes the place of a note under the id
 * alone.
 */
export function withNote(map, key, text, maxNotes, now = new Date()) {
  const next = { ...notesOf(map) };
  delete next[messageIdOf(key)];
  if (!text.trim()) {
    delete next[key];
    return next;
  }
  next[key] = { text, updatedAt: now.toISOString() };
  const ids = Object.keys(next);
  if (ids.length > maxNotes) {
    const oldest = ids
      .map((id) => ({ id, t: next[id]?.updatedAt || '' }))
      .sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0))
      .slice(0, ids.length - maxNotes);
    for (const { id } of oldest) delete next[id];
  }
  return next;
}

export function makeNoteEditor(React, api) {
  const { createElement: h, useCallback, useEffect, useMemo, useRef, useState } = React;
  const t = (key, vars) => api.i18n.t(key, vars);
  let writes = Promise.resolve();

  async function save(emailId, accountId, text) {
    const stored = notesOf(await api.storage.get(NOTES_KEY));
    const maxNotes = Number(api.plugin?.settings?.maxNotes) || 100;
    const key = noteKey(stored, emailId, accountId);
    const map = withNote(stored, key, text, maxNotes);
    await api.storage.set(NOTES_KEY, map);
    return map[key]?.updatedAt || null;
  }

  /**
   * The editor. In the side panel it gets `email`; in the dialog
   * `emailId`, `accountId` and `onResult`. The panel saves half a second after typing
   * stops; the dialog and the phone's full-screen view save every change,
   * since they can close any moment and take the frame with them.
   */
  return function NoteEditor(props) {
    const emailId = props?.email?.id || props?.emailId || null;
    const named = (props?.email?.id ? props.email.accountId : props?.accountId) || null;
    const account = useMemo(() => (emailId ? accountOf(api, emailId, named) : Promise.resolve(null)), [emailId, named]);
    const inDialog = typeof props?.onResult === 'function';
    const saveAtOnce = inDialog || props?.deviceType === 'mobile';
    const [text, setText] = useState('');
    const [savedAt, setSavedAt] = useState(null);
    const [loaded, setLoaded] = useState(false);
    const [failed, setFailed] = useState(false);
    const timer = useRef(null);
    const pending = useRef(null);
    const inFlight = useRef(null);
    const current = useRef({ emailId, account });
    current.current = { emailId, account };
    const field = useRef(null);

    const sameMessage = (entry) => !!entry && entry.emailId === emailId && entry.account === account;

    useEffect(() => {
      setLoaded(false);
      setFailed(false);
      if (!emailId) return undefined;
      let cancelled = false;
      void Promise.all([api.storage.get(NOTES_KEY), account]).then(([stored, accountId]) => {
        if (cancelled) return;
        const entry = noteOf(notesOf(stored), emailId, accountId);
        setText(entry?.text || '');
        setSavedAt(entry?.updatedAt || null);
        setLoaded(true);
      }, () => { if (!cancelled) setLoaded(true); });
      // The note changed in another frame (the dialog, the panel, another tab).
      const off = api.storage.onChange(NOTES_KEY, async ({ value }) => {
        const accountId = await account;
        if (
          cancelled
          || sameMessage(pending.current)
          || sameMessage(inFlight.current?.item)
          || (field.current && field.current === field.current.ownerDocument?.activeElement)
        ) return;
        const entry = noteOf(notesOf(value), emailId, accountId);
        setText(entry?.text || '');
        setSavedAt(entry?.updatedAt || null);
      });
      return () => { cancelled = true; if (typeof off === 'function') off(); };
    }, [emailId, account]);

    const flush = useCallback(async () => {
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
      const item = pending.current;
      if (item && item.emailId === emailId && item.account === account) {
        pending.current = null;
        const job = writes.then(async () => save(item.emailId, await item.account, item.text));
        writes = job.then(() => {}, () => {});
        const running = { item, promise: job };
        inFlight.current = running;
        try {
          const at = await job;
          const isLatest = inFlight.current === running;
          if (isLatest) inFlight.current = null;
          const stillHere = current.current.emailId === item.emailId && current.current.account === item.account;
          if (stillHere && isLatest) {
            setSavedAt(at);
            setFailed(false);
          }
          if (pending.current && pending.current.emailId === emailId && pending.current.account === account) {
            return flush();
          }
          return true;
        } catch (err) {
          api.log.warn('quick-notes: save failed', err);
          const isLatest = inFlight.current === running;
          if (isLatest) inFlight.current = null;
          const stillHere = current.current.emailId === item.emailId && current.current.account === item.account;
          if (isLatest && !pending.current && stillHere) pending.current = item;
          if (isLatest && stillHere) setFailed(true);
          return false;
        }
      }
      const running = inFlight.current;
      if (running && running.item.emailId === emailId && running.item.account === account) {
        try {
          await running.promise;
          if (pending.current && pending.current.emailId === emailId && pending.current.account === account) {
            return flush();
          }
          return true;
        } catch {
          return false;
        }
      }
      return true;
    }, [emailId, account]);

    // Typing in one message and switching to another saves the first.
    useEffect(() => () => { void flush(); }, [flush]);

    const onChange = useCallback((ev) => {
      const next = ev.target.value;
      setText(next);
      pending.current = emailId ? { emailId, account, text: next } : null;
      if (timer.current) clearTimeout(timer.current);
      // A dialog or the phone's view can close any moment (Escape, a tap
      // outside, Back): they save at once.
      timer.current = setTimeout(() => { void flush(); }, saveAtOnce ? 0 : SAVE_DELAY_MS);
    }, [flush, saveAtOnce, emailId, account]);

    if (!emailId) {
      return h(EmptyState, { compact: true, icon: 'note', title: t('panel.empty') });
    }

    const status = failed
      ? h(Text, { size: 'xs', tone: 'danger' }, t('panel.failed'))
      : savedAt ? h(Text, { size: 'xs', tone: 'muted' }, t('panel.saved', { time: api.i18n.formatTime(new Date(savedAt)) })) : null;

    const editor = h(Stack, { gap: 2 },
      h(Textarea, {
        ref: field,
        value: text,
        onChange,
        disabled: !loaded,
        placeholder: t('panel.placeholder'),
        'aria-label': t('panel.label'),
        rows: inDialog ? 8 : 10,
        autoFocus: inDialog,
      }),
      status);

    if (!inDialog) return h(Panel, null, editor);
    return h(Stack, { gap: 3 },
      editor,
      h(DialogButtons, {
        buttons: [{ id: 'done', label: t('dialog.done'), variant: 'primary' }],
        onClick: async () => { if (await flush()) props.onResult(null); },
      }));
  };
}
