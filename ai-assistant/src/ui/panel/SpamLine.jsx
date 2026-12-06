// The quiet line under an overview: the spam the answer left out
// (lib/spam.js), "3 look like spam", with a button that moves it to the
// Junk folder. The line unfolds to show which messages they are (sender and
// subject), so the user can check before moving and untick one that isn't
// spam. Moving is the user's own click: it runs whatever their action mode
// is and asks no model (lib/spam-move.js). Afterwards the line says so and
// offers Undo, also when the answer comes back from the history.

import { useEffect, useState } from 'react';
import { Button, Icon, LinkButton, List, ListRow, Text } from '@plugin-host/ui';
import { moveSpam, spamPlaces, spamStillThere, undoSpamMove } from '../../lib/spam-move.js';

/** An answer older than this is checked first: mail that left its folder since is not offered any more. */
export const SPAM_FRESH_MS = 60_000;

/**
 * `spam`: the turn's { at, items, out?, moved? }; `config`: the admin's
 * config; `onChange(spam)` saves the turn's new state.
 */
export function SpamLine({ api, spam, config, onChange }) {
  const t = api.i18n.t;
  const items = Array.isArray(spam?.items) ? spam.items : [];
  const moved = spam?.moved ?? null;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // ref → where the message can go (spamPlaces); null while that is looked up.
  const [places, setPlaces] = useState(null);
  const [gone, setGone] = useState(() => new Set());
  const refs = items.map((item) => item.ref).join('\n');
  const adminActions = config?.actions;
  const at = spam?.at ?? 0;
  const isMoved = !!moved;

  useEffect(() => {
    let live = true;
    void (async () => {
      const found = await spamPlaces(api, items, { actions: adminActions });
      const offered = items.filter((item) => found.get(item.ref) !== 'away');
      const old = !isMoved && Date.now() - at > SPAM_FRESH_MS;
      const there = old ? await spamStillThere(api, offered, found) : null;
      if (!live) return;
      setPlaces(found);
      setGone(new Set(there ? offered.filter((item) => !there.has(item.ref)).map((item) => item.ref) : []));
    })().catch(() => { if (live) setPlaces(new Map()); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, refs, adminActions, at, isMoved]);

  if (!places || !items.length) return null;
  const out = new Set(spam.out ?? []);
  const movedRefs = new Set(moved?.refs ?? []);
  // Mail in Junk or the trash already needs no line; nor mail that left its folder since.
  const shown = items.filter((item) => places.get(item.ref) !== 'away' && (isMoved ? true : !gone.has(item.ref)));
  if (!shown.length) return null;
  const movable = (item) => typeof places.get(item.ref) === 'object';
  const picked = shown.filter((item) => movable(item) && !out.has(item.ref));
  const count = shown.filter((item) => !out.has(item.ref)).length;
  const label = isMoved
    ? t('brief.spam.moved', { folder: moved.folder || '…' })
    : count === 0 ? t('brief.spam.none') : count === 1 ? t('brief.spam.one') : t('brief.spam.many', { count });

  const toggle = (item, on) => {
    const next = new Set(out);
    if (on) next.delete(item.ref); else next.add(item.ref);
    onChange({ ...spam, out: [...next] });
  };
  const move = async () => {
    setBusy(true);
    try {
      const done = await moveSpam(api, picked, places);
      if (done) onChange({ ...spam, moved: done });
      // None of them is where it was: look again, so the line shows what is left.
      else onChange({ ...spam, at: 0 });
    } catch (err) {
      api.log?.warn?.('could not move the spam', err?.message ?? err);
      api.toast?.error?.(t('action.reason.other'));
    } finally {
      setBusy(false);
    }
  };
  const undo = async () => {
    setBusy(true);
    try {
      await undoSpamMove(api, moved);
      onChange({ ...spam, at: Date.now(), moved: null });
    } catch (err) {
      api.log?.warn?.('could not move the spam back', err?.message ?? err);
      api.toast?.error?.(t('action.undo_failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-spam-line data-spam-state={isMoved ? 'moved' : 'open'} style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="bk"
          aria-expanded={open}
          title={open ? t('panel.steps.hide') : t('panel.steps.show')}
          onClick={() => setOpen((v) => !v)}
          style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, padding: '2px 0', background: 'none', border: 0, font: 'inherit', color: 'inherit', textAlign: 'start', cursor: 'pointer' }}
        >
          <Icon name={isMoved ? 'check' : 'mail-off'} size="sm" className="text-muted-foreground" />
          <Text size="xs" tone="muted">{label}</Text>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size="sm" className="text-muted-foreground" />
        </button>
        <span style={{ flex: 1 }} />
        {isMoved
          ? (moved.back?.length > 0 && <LinkButton icon="arrow-back-up" disabled={busy} data-spam-undo onClick={() => void undo()}>{t('action.undo')}</LinkButton>)
          : (picked.length > 0 && (
            <Button size="sm" variant="secondary" icon="folder-symlink" busy={busy} disabled={busy} data-spam-move onClick={() => void move()}>
              {t('brief.spam.move', { folder: places.get(picked[0].ref).junk.name })}
            </Button>
          ))}
      </div>
      {open && (
        <List label={label}>
          {shown.map((item) => (
            <ListRow
              key={item.ref}
              title={item.subject || '…'}
              subtitle={item.from || undefined}
              // A tick: this one goes to Junk. Mail that can't be moved has none.
              checked={isMoved ? movedRefs.has(item.ref) : movable(item) ? !out.has(item.ref) : undefined}
              onCheck={(on) => toggle(item, on)}
              disabled={isMoved || busy}
            />
          ))}
        </List>
      )}
    </div>
  );
}
