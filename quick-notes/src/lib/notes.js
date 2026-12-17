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

/** Stores `text` for `emailId` in the notes map, keeping the newest `maxNotes`. */
export function withNote(map, emailId, text, maxNotes, now = new Date()) {
  const next = { ...notesOf(map) };
  if (!text.trim()) {
    delete next[emailId];
    return next;
  }
  next[emailId] = { text, updatedAt: now.toISOString() };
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
  const { createElement: h, useCallback, useEffect, useRef, useState } = React;
  const t = (key, vars) => api.i18n.t(key, vars);

  async function save(emailId, text) {
    const stored = notesOf(await api.storage.get(NOTES_KEY));
    const maxNotes = Number(api.plugin?.settings?.maxNotes) || 100;
    const map = withNote(stored, emailId, text, maxNotes);
    await api.storage.set(NOTES_KEY, map);
    return map[emailId]?.updatedAt || null;
  }

  /**
   * The editor. In the side panel it gets `email`; in the dialog
   * `emailId` and `onResult`. The panel saves half a second after typing
   * stops; the dialog and the phone's full-screen view save every change,
   * since they can close any moment and take the frame with them.
   */
  return function NoteEditor(props) {
    const emailId = props?.email?.id || props?.emailId || null;
    const inDialog = typeof props?.onResult === 'function';
    const saveAtOnce = inDialog || props?.deviceType === 'mobile';
    const [text, setText] = useState('');
    const [savedAt, setSavedAt] = useState(null);
    const [loaded, setLoaded] = useState(false);
    const [failed, setFailed] = useState(false);
    const timer = useRef(null);
    const pending = useRef(null);
    const field = useRef(null);

    useEffect(() => {
      setLoaded(false);
      setFailed(false);
      if (!emailId) return undefined;
      let cancelled = false;
      void api.storage.get(NOTES_KEY).then((stored) => {
        if (cancelled) return;
        const entry = notesOf(stored)[emailId];
        setText(entry?.text || '');
        setSavedAt(entry?.updatedAt || null);
        setLoaded(true);
      }, () => { if (!cancelled) setLoaded(true); });
      // The note changed in another frame (the dialog, the panel, another tab).
      const off = api.storage.onChange(NOTES_KEY, ({ value }) => {
        if (pending.current !== null || (field.current && field.current === field.current.ownerDocument?.activeElement)) return;
        const entry = notesOf(value)[emailId];
        setText(entry?.text || '');
        setSavedAt(entry?.updatedAt || null);
      });
      return () => { cancelled = true; if (typeof off === 'function') off(); };
    }, [emailId]);

    const flush = useCallback(async () => {
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
      if (pending.current === null || !emailId) return;
      const value = pending.current;
      try {
        setSavedAt(await save(emailId, value));
        setFailed(false);
      } catch (err) {
        api.log.warn('quick-notes: save failed', err);
        setFailed(true);
      } finally {
        if (pending.current === value) pending.current = null;
      }
    }, [emailId]);

    // Typing in one message and switching to another saves the first.
    useEffect(() => () => { void flush(); }, [flush]);

    const onChange = useCallback((ev) => {
      const next = ev.target.value;
      setText(next);
      pending.current = next;
      if (timer.current) clearTimeout(timer.current);
      // A dialog or the phone's view can close any moment (Escape, a tap
      // outside, Back): they save at once.
      timer.current = setTimeout(() => { void flush(); }, saveAtOnce ? 0 : SAVE_DELAY_MS);
    }, [flush, saveAtOnce]);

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
        onClick: async () => { await flush(); props.onResult(null); },
      }));
  };
}
