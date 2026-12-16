// Calendar events in the test account over JMAP, for end-to-end tests that
// need a saved event to open. Same account the webmail signs in to
// (BULWARK_USER / BULWARK_PASSWORD), on STALWART_JMAP_URL.

import { PASSWORD, USER } from './helpers.mjs';

const JMAP_URL = process.env.STALWART_JMAP_URL || 'http://localhost:18025/jmap/';
const USING = ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:calendars'];
const auth = 'Basic ' + Buffer.from(`${USER}:${PASSWORD}`).toString('base64');
let accountId = null;

async function jmap(methodCalls) {
  if (!accountId) {
    const res = await fetch(new URL('/jmap/session', JMAP_URL), { headers: { Authorization: auth } });
    if (!res.ok) throw new Error(`JMAP session: HTTP ${res.status}`);
    const s = await res.json();
    accountId = s.primaryAccounts['urn:ietf:params:jmap:calendars'] ?? s.primaryAccounts['urn:ietf:params:jmap:mail'];
  }
  const calls = methodCalls.map(([name, args], i) => [name, { accountId, ...args }, String(i)]);
  const res = await fetch(JMAP_URL, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ using: USING, methodCalls: calls }),
  });
  if (!res.ok) throw new Error(`JMAP: HTTP ${res.status} ${await res.text()}`);
  const body = await res.json();
  for (const [name, result] of body.methodResponses) if (name === 'error') throw new Error(`JMAP error: ${JSON.stringify(result)}`);
  return body.methodResponses.map(([, result]) => result);
}

/** The account's default calendar: its id and colour. */
export async function defaultCalendar() {
  const [got] = await jmap([['Calendar/get', {}]]);
  const cal = got.list.find((c) => c.isDefault) ?? got.list[0];
  if (!cal) throw new Error('the test account has no calendar');
  return cal;
}

/** The day `days` from now in `zone`, as "2026-12-18". */
export function dayFromNow(days, zone = 'Europe/Berlin') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(Date.now() + days * 86_400_000));
}

/**
 * Create events: [{ title, start: "2026-12-18T10:00:00", timeZone?, minutes?, meetingLink?, location? }]
 * -> their ids, in order. `start` is the wall clock in `timeZone` (default Europe/Berlin, the
 * zone the specs run the browser in).
 */
export async function createEvents(events) {
  const cal = await defaultCalendar();
  const create = Object.fromEntries(events.map((e, i) => [`e${i}`, {
    '@type': 'Event',
    calendarIds: { [cal.id]: true },
    title: e.title,
    start: e.start,
    timeZone: e.timeZone ?? 'Europe/Berlin',
    duration: `PT${e.minutes ?? 60}M`,
    ...(e.location ? { locations: { l1: { '@type': 'Location', name: e.location } } } : {}),
    ...(e.meetingLink ? { virtualLocations: { v1: { '@type': 'VirtualLocation', uri: e.meetingLink } } } : {}),
  }]));
  const [result] = await jmap([['CalendarEvent/set', { create }]]);
  if (result.notCreated && Object.keys(result.notCreated).length) throw new Error(`Events not created: ${JSON.stringify(result.notCreated)}`);
  return events.map((_, i) => result.created[`e${i}`].id);
}

export async function deleteEvents(ids) {
  if (ids.length) await jmap([['CalendarEvent/set', { destroy: ids }]]);
}

/** Ids of the events whose title contains `text`, to clean up after an earlier run. */
export async function eventsTitled(text) {
  const [, got] = await jmap([
    ['CalendarEvent/query', {}],
    ['CalendarEvent/get', { '#ids': { resultOf: '0', name: 'CalendarEvent/query', path: '/ids' }, properties: ['id', 'title'] }],
  ]);
  return got.list.filter((e) => String(e.title ?? '').includes(text)).map((e) => e.id);
}
