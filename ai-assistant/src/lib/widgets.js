// Widgets: small interactive cards in the chat. The model asks for one by
// writing `<widget>{json}</widget>` on its own line (prompts.js tells it the
// shapes), and the lookups (tools.js) bring their own. Everything is checked
// here, so a malformed or oversized widget is dropped rather than drawn.
//
// Kinds:
//   choices    { items: [string] }                       quick replies
//   checklist  { title?, mail?, items: [{ text, due?, mail? }] }  to-dos to add to the user's tasks, with a copy button (mail: the message they came from)
//   tasks      { items: [{ id, title?, due? }] }         tasks the user already has (the model never writes this one's titles)
//   times      { items: [{ start, end?, label? }] }      time slots to use in the message
//   contacts   { items: [{ name?, email }] }             people, address to copy or insert
//   emails     { items: [{ id, subject, from?, date? }] } messages to summarise
//   calendar   { from, to, days: [{ date, events: [{ title, start?, end?, allDay? }] }] }  busy and free days
//   table      { columns: [string], rows: [[string]] }

import { messageRef } from './accounts.js';
import { dateIn } from './clock.js';

export const WIDGET_KINDS = ['choices', 'checklist', 'tasks', 'times', 'contacts', 'emails', 'calendar', 'table'];
const MAX_ITEMS = 30;
const MAX_TEXT = 300;

const str = (v, max = MAX_TEXT) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v) => (Array.isArray(v) ? v.slice(0, MAX_ITEMS) : []);
const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const date = (v) => (typeof v === 'string' && DATE_RE.test(v.trim()) ? v.trim() : '');

/** A checked widget, or null when it is not one we draw. */
export function normalizeWidget(raw) {
  if (!raw || typeof raw !== 'object' || !WIDGET_KINDS.includes(raw.type)) return null;
  switch (raw.type) {
    case 'choices': {
      const items = list(raw.items).map((i) => str(typeof i === 'string' ? i : i?.text, 120)).filter(Boolean);
      return items.length ? { type: 'choices', items } : null;
    }
    case 'checklist': {
      // `mail`: the message the to-dos came from ("open", or a message id), for the card or one item.
      const mail = (v) => (str(v, 300) ? { mail: str(v, 300) } : {});
      const items = list(raw.items).map((i) => (typeof i === 'string' ? { text: str(i), due: '' } : { text: str(i?.text), due: date(i?.due), ...mail(i?.mail) })).filter((i) => i.text);
      return items.length ? { type: 'checklist', title: str(raw.title, 80), items, ...mail(raw.mail) } : null;
    }
    case 'tasks': {
      const items = list(raw.items).map((i) => ({ id: str(i?.id, 200), title: str(i?.title), due: date(i?.due) })).filter((i) => i.id);
      return items.length ? { type: 'tasks', items } : null;
    }
    case 'times': {
      const items = list(raw.items).map((i) => ({ start: date(i?.start), end: date(i?.end), label: str(i?.label, 120) })).filter((i) => i.start || i.label);
      return items.length ? { type: 'times', items } : null;
    }
    case 'contacts': {
      const items = list(raw.items).map((i) => ({ name: str(i?.name, 120), email: str(i?.email, 200) })).filter((i) => i.email || i.name);
      return items.length ? { type: 'contacts', items } : null;
    }
    case 'emails': {
      const items = list(raw.items).map((i) => ({ id: str(i?.id, 200), subject: str(i?.subject, 200), from: str(i?.from, 200), date: str(i?.date, 40) })).filter((i) => i.id);
      return items.length ? { type: 'emails', items } : null;
    }
    case 'calendar': {
      const days = list(raw.days).map((d) => ({
        date: date(d?.date).slice(0, 10),
        events: list(d?.events).map((e) => ({ title: str(e?.title, 120), start: str(e?.start, 40), end: str(e?.end, 40), allDay: e?.allDay === true })),
      })).filter((d) => d.date);
      return days.length ? { type: 'calendar', from: date(raw.from).slice(0, 10), to: date(raw.to).slice(0, 10), days } : null;
    }
    case 'table': {
      const columns = list(raw.columns).map((c) => str(c, 60));
      const rows = list(raw.rows).map((r) => list(r).map((c) => str(c, 200)));
      return columns.length && rows.length ? { type: 'table', columns, rows } : null;
    }
    default:
      return null;
  }
}

/** The widget in a `<widget>` block's text, or null. */
export function parseWidgetJson(text) {
  try {
    return normalizeWidget(JSON.parse(String(text ?? '').trim()));
  } catch {
    return null;
  }
}

function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** First and last day of an all-day event, from its start and its duration (whole days). */
export function allDaySpan(event) {
  const first = String(event?.start ?? '').slice(0, 10);
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(\d+)H)?/.exec(String(event?.duration ?? ''));
  const days = m ? Number(m[1] ?? 0) * 7 + Number(m[2] ?? 0) + Math.ceil(Number(m[3] ?? 0) / 24) : 1;
  return { first, last: first && days > 1 ? addDays(first, days - 1) : first };
}

/** The days of an all-day event for the model: "2026-05-04 (all day)", "2026-05-04 to 2026-05-08 (all day)". */
export function allDayText(event) {
  const { first, last } = allDaySpan(event);
  return `${first}${last !== first ? ` to ${last}` : ''} (all day)`;
}

/** First and last day an event covers, in the user's zone. */
export function daySpan(event, zone) {
  if (event.isAllDay) return allDaySpan(event);
  const dayOf = (at) => (zone ? dateIn(zone, at) : new Date(at).toISOString().slice(0, 10));
  const first = event.utcStart ? dayOf(event.utcStart) : String(event.start ?? '').slice(0, 10);
  // One that ends at midnight doesn't cover the day that begins then.
  const end = Date.parse(event.utcEnd ?? '');
  const last = Number.isNaN(end) ? first : dayOf(end - 1);
  return { first, last: last > first ? last : first };
}

/** The days of a calendar lookup with their events, busy or free; an event over several days is on each of them. */
export function calendarWidget(events, { from, to, zone }) {
  const days = [];
  const spans = events.map((e) => ({ e, ...daySpan(e, zone) }));
  for (let day = from; day && to && day <= to && days.length < 31; day = addDays(day, 1)) {
    const todays = spans.filter((s) => s.first <= day && day <= s.last);
    days.push({
      date: day,
      // A timed event takes the days between its first and its last whole.
      events: todays.slice(0, 20).map(({ e, first, last }) => ({ title: e.title || '', start: e.utcStart ?? e.start ?? '', end: e.utcEnd ?? '', allDay: e.isAllDay === true || (first < day && day < last) })),
    });
  }
  return normalizeWidget({ type: 'calendar', from, to, days });
}

/**
 * Name, addresses and company of a JSContact card (api.contacts.search):
 * name { full, components }, emails and organizations keyed by id.
 */
export function contactParts(c) {
  const components = Array.isArray(c?.name?.components) ? c.name.components : [];
  const part = (kind) => components.filter((p) => p?.kind === kind).map((p) => p.value).join(' ');
  const name = c?.name?.full || [part('given'), part('surname')].filter(Boolean).join(' ');
  const emails = Object.values(c?.emails ?? {})
    .filter((e) => e?.address)
    .sort((a, b) => (a.pref ?? 100) - (b.pref ?? 100))
    .map((e) => e.address);
  const company = Object.values(c?.organizations ?? {}).map((o) => o?.name).filter(Boolean).join(', ');
  return { name, emails, company };
}

export function contactsWidget(contacts) {
  return normalizeWidget({
    type: 'contacts',
    items: contacts.slice(0, 8).flatMap((c) => {
      const { name, emails } = contactParts(c);
      return (emails.length ? emails : ['']).map((email) => ({ name, email }));
    }),
  });
}

/** Messages found, the newest of each subject and sender (newsletters arrive twice), at most 6. `accountId`: the account they are in when that is another one. */
export function emailsWidget(messages, accountId) {
  const seen = new Set();
  const items = [];
  for (const m of messages) {
    const from = m.from?.[0]?.name || m.from?.[0]?.email || '';
    const key = `${(m.subject || '').trim().toLowerCase()}|${from.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ id: messageRef(m.id, accountId), subject: m.subject || '', from, date: m.receivedAt || '' });
    if (items.length === 6) break;
  }
  return normalizeWidget({ type: 'emails', items });
}
