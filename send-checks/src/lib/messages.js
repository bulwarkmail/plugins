/**
 * The texts of the dialogs. English here as the fallback; the manifest's
 * locales carry every language the plugin ships.
 *
 * The host draws the dialog: a short message, then what was found as a
 * list (`items`, one line each), then a smaller paragraph (`detail`) for
 * what else to check and why it counts.
 */

export const FALLBACK = {
  'warn.title': 'Check before sending',
  'warn.text': 'Your organisation asks you to check this before the message goes out.',
  'warn.confirm': 'Send anyway',
  'warn.cancel': 'Go back',
  'block.title': "This message can't be sent",
  'block.text': "Your organisation doesn't allow sending this. Remove it and try again.",
  'block.also': 'Also check: {list}',
  'outside.note': 'Checked because the message goes to {recipients}, outside your organisation.',
  'outside.noteAny': 'Checked because the message goes outside your organisation.',
  'unchecked.title': "This message couldn't be checked",
  'unchecked.text': "Your organisation's checks couldn't finish, so the message wasn't sent. Try again in a moment. If this keeps happening, tell your administrator.",
  'unchecked.config': "Your organisation's send checks couldn't load their settings, so the message wasn't sent. Try again in a moment.",
  'incomplete.note': "Some checks couldn't finish: {list}",
  'incomplete.warnOnly': "Some of your organisation's checks couldn't finish. Send it only if you're sure it's fine.",
  'incomplete.patterns': "Your organisation's patterns couldn't be checked in time",
  'incomplete.invalidPattern': 'The pattern “{name}” is set up wrongly. Ask your administrator to fix it.',
  'incomplete.unreadable': "{name} couldn't be read",
  'upload.title': "This file can't be attached",
  'upload.type': "Your organisation doesn't allow attaching {name} ({type}).",
  'upload.size': '{name} is larger than {max} MB, the most your organisation allows.',
  'upload.unreadable': "{name} couldn't be checked, so it can't be attached. Try again in a moment.",
  'item.iban': 'IBAN {masked}',
  'item.card': 'Card number ending {last4}',
  'item.keyword': 'The word “{keyword}”',
  'item.pattern': '{name}: {masked}',
  'item.type': '{name}: file type not allowed ({type})',
  'item.size': '{name}: larger than {max} MB',
  'item.inFile': '{item} (in {file})',
  'item.more': 'and {count} more',
  'list.join': '; ',
};

export const MAX_LISTED = 10;
/** Outside recipients named in the note; the rest are counted. */
export const MAX_RECIPIENTS = 3;

/** One line of the list for a finding or for something that couldn't be checked. */
export function itemText(finding, tr) {
  let text;
  switch (finding.rule ?? finding.kind) {
    case 'iban': text = tr('item.iban', { masked: finding.masked }); break;
    case 'card': text = tr('item.card', { last4: finding.last4 }); break;
    case 'keyword': text = tr('item.keyword', { keyword: finding.keyword }); break;
    case 'pattern': text = tr('item.pattern', { name: finding.name, masked: finding.masked }); break;
    case 'type': text = tr('item.type', { name: finding.name, type: finding.type }); break;
    case 'size': text = tr('item.size', { name: finding.name, max: formatMb(finding.maxMb) }); break;
    case 'patterns': text = tr('incomplete.patterns'); break;
    case 'invalid-pattern': text = tr('incomplete.invalidPattern', { name: finding.name }); break;
    case 'unreadable': text = tr('incomplete.unreadable', { name: finding.name }); break;
    default: text = String(finding.rule ?? finding.kind);
  }
  return finding.where ? tr('item.inFile', { item: text, file: finding.where }) : text;
}

export function formatMb(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return String(Math.round(n * 10) / 10);
}

/** The dialog's list: one line per finding, at most MAX_LISTED and a count of the rest. */
export function listItems(findings, tr) {
  const lines = findings.slice(0, MAX_LISTED).map((f) => itemText(f, tr));
  if (findings.length > MAX_LISTED) lines.push(tr('item.more', { count: findings.length - MAX_LISTED }));
  return lines;
}

/** The same as a run of text inside a sentence ("Also check: a; b"). */
export function inlineList(findings, tr) {
  return listItems(findings, tr).join(tr('list.join'));
}

/** Why the findings count: the recipients outside the organisation, when the host names them. */
export function outsideNote(recipients, tr) {
  const list = Array.isArray(recipients) ? recipients.map((r) => String(r ?? '').trim()).filter(Boolean) : [];
  if (!list.length) return tr('outside.noteAny');
  const named = list.slice(0, MAX_RECIPIENTS).join(', ');
  const rest = list.length - MAX_RECIPIENTS;
  return tr('outside.note', { recipients: rest > 0 ? `${named} ${tr('item.more', { count: rest })}` : named });
}

/**
 * The dialog for what matched and what couldn't be checked:
 * { kind: 'alert'|'confirm', title, message, items, detail?, ... }, or null
 * for nothing. A blocking match stops the send; so does a blocking rule
 * that couldn't be checked (fail closed). Warnings, and warning rules that
 * couldn't finish, ask once. `recipients`: the outside recipients the host
 * listed, for the note on rules that count only outside.
 */
export function dialogFor(found, tr, incomplete = [], { recipients } = {}) {
  const blocks = found.filter((f) => f.action === 'block');
  const warns = found.filter((f) => f.action === 'warn');
  const unBlocks = incomplete.filter((f) => f.action === 'block');
  const unWarns = incomplete.filter((f) => f.action === 'warn');
  if (!blocks.length && !warns.length && !unBlocks.length && !unWarns.length) return null;
  const outside = [...found, ...incomplete].some((f) => f.externalOnly) ? outsideNote(recipients, tr) : '';
  const also = warns.length > 0 ? tr('block.also', { list: inlineList(warns, tr) }) : '';
  const detail = (...lines) => {
    const text = lines.filter(Boolean).join('\n');
    return text ? { detail: text } : {};
  };

  if (blocks.length > 0) {
    const unfinished = incomplete.length > 0 ? tr('incomplete.note', { list: inlineList(incomplete, tr) }) : '';
    return { kind: 'alert', title: tr('block.title'), message: tr('block.text'), items: listItems(blocks, tr), ...detail(also, unfinished, outside) };
  }
  if (unBlocks.length > 0) {
    return { kind: 'alert', title: tr('unchecked.title'), message: tr('unchecked.text'), items: listItems(incomplete, tr), ...detail(also, outside) };
  }
  const base = {
    kind: 'confirm',
    title: tr('warn.title'),
    confirmLabel: tr('warn.confirm'),
    cancelLabel: tr('warn.cancel'),
  };
  if (warns.length > 0) {
    const unfinished = unWarns.length ? tr('incomplete.note', { list: inlineList(unWarns, tr) }) : '';
    return { ...base, message: tr('warn.text'), items: listItems(warns, tr), ...detail(unfinished, outside) };
  }
  return { ...base, message: tr('incomplete.warnOnly'), items: listItems(unWarns, tr), ...detail(outside) };
}
