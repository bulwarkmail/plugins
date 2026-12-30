// Text the UI and the notifications show, built from a parcel. `t` is
// api.i18n.t.

import { carrierById } from './carriers/index.js';
import { STATUSES } from './status.js';

const ERROR_CODES = new Set([
  'not_configured', 'auth', 'rate_limit', 'quota', 'timeout', 'unreachable', 'blocked', 'unknown_number', 'service',
]);

export function statusLabel(t, status) {
  return t(`status.${STATUSES.includes(status) ? status : 'pending'}`);
}

export function errorText(t, code) {
  return t(`error.${ERROR_CODES.has(code) ? code : 'service'}`);
}

/** The status a parcel shows: none while an error is all there is. */
export function shownStatus(parcel) {
  return parcel.error && !parcel.status ? null : (parcel.status || null);
}

/** A few words for the sidebar row, next to the parcel's name. */
export function shortStatus(t, parcel) {
  if (parcel.stopped) return t('short.stopped');
  const status = shownStatus(parcel);
  if (!status && parcel.error) return t('short.error');
  return t(`short.${STATUSES.includes(status) ? status : 'pending'}`);
}

const ICONS = {
  pending: 'package', info_received: 'package', in_transit: 'truck', out_for_delivery: 'truck-delivery',
  available_for_pickup: 'building-store', delivered: 'circle-check', failed: 'alert-triangle',
  exception: 'alert-triangle', expired: 'clock', not_found: 'help-circle', unknown: 'help-circle',
};

/** App icon name (UI kit Icon) for a parcel's state. */
export function statusIcon(parcel) {
  const status = shownStatus(parcel);
  if (!status && parcel.error) return 'alert-triangle';
  return ICONS[status] ?? 'package';
}

/** Tone of the reader's info bar (UI kit InfoBar) for a parcel's state. */
export function statusBarTone(parcel) {
  const status = shownStatus(parcel);
  if (!status) return parcel.error ? 'warning' : 'neutral';
  switch (status) {
    case 'delivered': return 'success';
    case 'out_for_delivery':
    case 'available_for_pickup': return 'primary';
    case 'failed':
    case 'exception': return 'danger';
    case 'info_received':
    case 'in_transit': return 'info';
    default: return 'neutral';
  }
}

export function carrierLabel(t, parcel) {
  return parcel.carrierName || t('carrier.other');
}

/** The host cuts button labels at this length. */
const MAX_LABEL = 40;

/** 17TRACK's public page: where parcels without a known carrier are tracked. */
export const publicTrackingUrl = (number) => `https://t.17track.net/en#nums=${encodeURIComponent(number)}`;

/**
 * The site a parcel's link leads to when it is the message's own link and
 * not the carrier's tracking page, else ''.
 */
function linkedSite(parcel) {
  const carrier = carrierById(parcel.carrier);
  if (!parcel.trackingUrl || parcel.trackingUrl === (carrier ? carrier.trackingUrl(parcel.number) : publicTrackingUrl(parcel.number))) return '';
  try {
    return new URL(parcel.trackingUrl).host;
  } catch {
    return '';
  }
}

/**
 * "Track at DHL"; "Track online" when the link opens 17TRACK, whoever the
 * carrier is. A link from the message is named by its site ("Track at
 * shop.example"); a long site name keeps its end, which says whose it is.
 */
export function trackLabel(t, parcel) {
  const site = linkedSite(parcel);
  if (site) {
    const room = MAX_LABEL - t('card.track', { carrier: '' }).length;
    return t('card.track', { carrier: site.length > room ? `…${site.slice(1 - room)}` : site });
  }
  const own = carrierById(parcel.carrier)?.trackingUrl(parcel.number);
  return own && own !== publicTrackingUrl(parcel.number) ? t('card.track', { carrier: carrierLabel(t, parcel) }) : t('card.trackOnline');
}

/** "0034…2557" for long numbers, the number itself for short ones. */
export function shortNumber(number) {
  const n = String(number || '');
  return n.length > 14 ? `${n.slice(0, 4)}…${n.slice(-4)}` : n;
}

/** A tracking-service time ("2026-10-12T07:55:00+02:00") in the user's language. */
export function formatTime(value, locale) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(locale || 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

/** A date alone or at midnight ("2026-10-13T00:00:00+02:00"): a day, whatever the zone. */
const PLAIN_DAY = /^(\d{4}-\d{2}-\d{2})(?:[T ]00:00(?::00(?:\.0+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;

export function formatDate(value, locale) {
  if (!value) return '';
  const day = PLAIN_DAY.exec(String(value).trim())?.[1];
  const d = new Date(day ?? value);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(locale || 'en', { weekday: 'short', day: 'numeric', month: 'short', ...(day ? { timeZone: 'UTC' } : {}) }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

const oneLine = (s, max) => {
  const flat = String(s || '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** The notification for a status change (title ≤ 120, body ≤ 300, one line each). */
export function notificationFor(t, parcel) {
  const title = oneLine(t('notify.title', { status: statusLabel(t, parcel.status) }), 120);
  const what = `${carrierLabel(t, parcel)} ${parcel.number}`;
  const body = oneLine([what, parcel.subject, parcel.text].filter(Boolean).join(', '), 300);
  const tag = `parcel-${String(parcel.number).replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 50)}`;
  return { title, body, tag };
}
