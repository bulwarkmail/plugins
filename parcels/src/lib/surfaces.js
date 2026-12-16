// What the host draws for the plugin, as plain data: a reader notice per
// parcel a message mentions, and the Deliveries section of the mail
// sidebar as rows with Refresh and Add as header buttons. `t` is
// api.i18n.t, `locale` the app's language.

import { carrierLabel, errorText, formatDate, formatTime, shortNumber, shortStatus, shownStatus, statusIcon, statusLabel, trackLabel } from './view.js';

/** A tracking-service time with the host's formatter (the user's 12/24-hour setting), else Intl's. */
function when(value, locale, formatWhen) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return formatWhen ? formatWhen(d) : formatTime(value, locale);
}

/** Notices per message: at most three a plugin. */
export const MAX_NOTICES = 3;
/** Rows the section shows before "Show all". */
export const COLLAPSED = 5;

/** The host's tones for a parcel's state. */
export function statusTone(parcel) {
  const status = shownStatus(parcel);
  if (parcel.received) return 'success';
  if (!status) return parcel.error ? 'warning' : 'neutral';
  switch (status) {
    case 'delivered': return 'success';
    case 'failed':
    case 'exception': return 'danger';
    case 'expired':
    case 'not_found': return 'warning';
    default: return 'info';
  }
}

/** The notice for one parcel: the status, then carrier and number, the latest scan, when, and what is expected. */
export function parcelNotice(t, parcel, locale, formatWhen) {
  const status = shownStatus(parcel);
  const lines = [`${carrierLabel(t, parcel)} ${parcel.number}`];
  if (parcel.text) lines.push(parcel.location ? `${parcel.text}, ${parcel.location}` : parcel.text);
  const at = when(parcel.time, locale, formatWhen);
  if (at) lines.push(at);
  if (parcel.eta && status !== 'delivered' && !parcel.received) {
    const eta = formatDate(parcel.eta.to || parcel.eta.from, locale);
    if (eta) lines.push(t('card.eta', { date: eta }));
  }
  if (parcel.stopped) lines.push(t('widget.stopped'));
  if (parcel.error) lines.push(errorText(t, parcel.error));
  return {
    id: `p-${String(parcel.number).replace(/[^A-Za-z0-9]/g, '').slice(0, 60)}`,
    tone: statusTone(parcel),
    icon: parcel.received ? 'circle-check' : statusIcon(parcel),
    title: parcel.received ? t('card.received') : statusLabel(t, status || 'pending'),
    text: lines.join('\n'),
    actions: [
      { id: `track:${parcel.number}`, label: trackLabel(t, parcel), icon: 'external-link', primary: true },
      parcel.received
        ? { id: `follow:${parcel.number}`, label: t('card.followAgain') }
        : { id: `received:${parcel.number}`, label: t('card.markReceived'), icon: 'check' },
    ],
  };
}

export function readerNotices(t, parcels, locale, formatWhen) {
  return parcels.slice(0, MAX_NOTICES).map((p) => parcelNotice(t, p, locale, formatWhen));
}

/** Title of the parcel's dialog and label of its row. */
export function parcelName(t, parcel) {
  return parcel.subject || `${carrierLabel(t, parcel)} ${parcel.number}`;
}

/** Row labels; parcels from the same mail share a subject, so those get the carrier in front. */
export function rowLabels(t, parcels) {
  const count = new Map();
  for (const p of parcels) if (p.subject) count.set(p.subject, (count.get(p.subject) ?? 0) + 1);
  return parcels.map((p) => (p.subject && count.get(p.subject) > 1 ? `${carrierLabel(t, p)}: ${p.subject}` : parcelName(t, p)));
}

/**
 * The Deliveries section. `parcels` are the visible ones (newest first),
 * `lastChecked` the newest lookup time (ms) or 0, `formatClock` the host's
 * time format.
 */
export function sidebarSection(t, parcels, { expanded = false, lastChecked = 0, formatClock = (d) => d.toISOString() } = {}) {
  const shown = expanded ? parcels : parcels.slice(0, COLLAPSED);
  const labels = rowLabels(t, shown);
  const rows = shown.map((p, i) => ({
    id: `p-${String(p.number).replace(/[^A-Za-z0-9]/g, '').slice(0, 60)}`,
    icon: statusIcon(p),
    label: labels[i],
    detail: shortStatus(t, p),
    tone: statusTone(p) === 'info' ? undefined : statusTone(p),
    title: [p.subject, `${carrierLabel(t, p)} ${shortNumber(p.number)}`].filter(Boolean).join('\n'),
  }));
  if (parcels.length > COLLAPSED) {
    rows.push({ id: 'more', icon: 'dots', label: expanded ? t('widget.showLess') : t('widget.showAll', { count: parcels.length }) });
  }
  return {
    title: t('widget.title'),
    rows,
    actions: [
      { id: 'refresh', icon: 'refresh', label: lastChecked ? t('header.refresh_at', { time: formatClock(new Date(lastChecked)) }) : t('card.refresh') },
      { id: 'add', icon: 'plus', label: t('widget.add') },
    ],
    empty: t('widget.empty'),
    order: 60,
  };
}

/** The tracking number a row id or action id names, from the parcels known. */
export function parcelForRow(rowId, parcels) {
  return parcels.find((p) => `p-${String(p.number).replace(/[^A-Za-z0-9]/g, '').slice(0, 60)}` === rowId) ?? null;
}
