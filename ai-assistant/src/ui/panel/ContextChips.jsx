// What the assistant works on, as the kit's chips above the input: the
// message or text in effect (with a remove button, always shown), the chip
// that brings a removed message back, and the chips of the 2.2 areas
// (attachments, a thread, files, ...). A chip's label is cut with an
// ellipsis where the panel is narrow; the full text is its tooltip.

import { Chip } from '@plugin-host/ui';
import { excerpt } from './model.js';

/** Label, icon and texts of the chip for the current context. */
export function contextChip(t, source, email) {
  const label = {
    selection: t('panel.context.selection'),
    body: t('panel.context.body'),
    empty: t('panel.context.empty'),
    message: t('panel.context.message'),
    passage: t('panel.context.passage'),
    none: t('panel.context.none'),
  }[source.scope];
  const icon = source.scope === 'selection' || source.scope === 'passage' ? 'highlight' : source.scope === 'empty' ? 'pencil' : source.scope === 'none' ? 'mail-off' : 'mail';
  // A whole message goes by its subject; highlighted text and the draft by their first words.
  const mailSubject = (email?.subject ?? '').trim();
  const detail = source.scope === 'message' && mailSubject ? excerpt(mailSubject, 60) : source.text ? excerpt(source.text, 40) : '';
  const title = source.scope === 'message' && mailSubject ? mailSubject : source.text ? excerpt(source.text, 400) : label;
  return { label, icon, detail, title };
}

/** The chips for what the assistant works on; nothing when there is none. */
export function ContextChips({ api, source, email, onRemove, onRestore, extra = [] }) {
  const own = ownChip(api, source, email, onRemove, onRestore);
  // The 2.2 areas' chips follow the message's (attachments, a thread, files, ...).
  const more = extra.map((c) => (
    <ContextChip key={c.key} icon={c.icon} label={c.label} detail={c.detail} title={c.title} name={c.name} onRemove={c.onRemove} removeLabel={c.removeLabel ?? api.i18n.t('panel.context.remove')} onClick={c.onClick} add={c.dashed} />
  ));
  if (!own && !more.length) return null;
  return (
    <div data-chip-row="" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, minWidth: 0 }}>
      {own}
      {more}
    </div>
  );
}

/** The chip of the message or text the panel works on, or the one that brings a removed message back. */
function ownChip(api, source, email, onRemove, onRestore) {
  const t = api.i18n.t;
  const chip = contextChip(t, source, email);
  if (source.removed && email) {
    // Names the message, so it can't be mistaken for another one the transcript mentions.
    const subject = (email.subject ?? '').trim();
    const label = subject ? t('panel.context.add_named', { subject: excerpt(subject, 40) }) : t('panel.context.add_message');
    return <ContextChip icon="plus" label={label} title={subject || chip.label} add onClick={onRestore} />;
  }
  if (source.scope === 'none' || source.scope === 'empty') return null;
  return (
    <ContextChip
      icon={chip.icon}
      label={chip.label}
      detail={chip.detail || undefined}
      title={chip.title}
      removeLabel={t('panel.context.remove')}
      onRemove={source.scope === 'message' || source.scope === 'passage' || source.scope === 'selection' ? onRemove : undefined}
    />
  );
}

/**
 * One chip. With onRemove a remove button follows the text; with onClick
 * (and `add`) the chip is a button that brings a context back.
 */
export function ContextChip({ icon, label, detail, title, name: fullName, onRemove, removeLabel, onClick, add = false }) {
  const more = detail ? (title || detail) : title;
  // `name`: what a screen reader says, when the label and title don't say it well together.
  const name = fullName || (more && more !== label ? `${label}: ${more}` : label);
  return (
    <span data-context-chip={add ? 'add' : ''} role={add ? undefined : 'group'} aria-label={add ? undefined : name} style={{ display: 'inline-flex', minWidth: 0, maxWidth: '100%' }}>
      <Chip
        icon={icon}
        label={label}
        detail={detail}
        title={name}
        onClick={add ? onClick : undefined}
        onRemove={onRemove}
        removeLabel={removeLabel}
      />
    </span>
  );
}
