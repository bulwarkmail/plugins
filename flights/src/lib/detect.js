// Finds flights in a message: first what the airline marked up itself
// (schema.org FlightReservation in JSON-LD), else flight numbers in the text.
//
// "A4 12" or "B6 100" are flight numbers and a lot of other things, so one in
// the text counts only with a date and two of these: the word "flight" before
// it, the airline's name in the mail, two airports next to it.

import { airlineName, airport } from './airports.js';
import { findDates } from './dates.js';
import { arrivalWall, dayOf, hasTime } from './time.js';

export const MAX_FLIGHTS = 8;
const MAX_TEXT = 100_000;
const MAX_CANDIDATES = 200;
const NUMBER = /(?<![\p{L}\p{N}-])([A-Z]{2}|[A-Z]\d|\d[A-Z])[ \u00a0-]?(\d{1,4})(?![\p{L}\p{N}]|[-.,:/]\d)/gu;
const FLIGHT_WORD = /(?<!\p{L})(?:flights?|flug(?:nummer|nr)?|vols?|vuelos?|vol[io]|voos?|vlucht(?:nummer)?|fly(?:vning|nummer|rute)?|flyg(?:ning|nummer)?|lento|lot(?:u|nr)?|let(?:u)?|járat(?:szám)?|zbor(?:ul)?|uçuş|sefer|рейс|рейсу|lidojum\p{L}*|skrydis|lend|πτήση|полет|нислэг|flightno|pnr)(?!\p{L})|航班|便名|フライト|항공편|편명|رحلة|پرواز|טיסה/iu;
const NOT_A_FLIGHT_TIME = /(?:boarding|check-?in|gate|einstieg|einsteigen|embarque|embarquement|imbarco|schlie\p{L}+)[^\n\d]{0,25}$/iu;

const str = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/** The key a flight is known by: "OU415:2027-01-01". */
export const flightKey = (f) => `${f.code}${f.number}:${f.date}`;

function withRoute(flight) {
  const airline = flight.airline || airlineName(flight.code);
  return { from: '', to: '', dep: '', arr: '', depTerminal: '', arrTerminal: '', ...flight, airline };
}

// ── schema.org ──

function jsonLd(html) {
  const out = [];
  const open = /<script\b[^>]{0,500}application\/ld\+json[^>]{0,500}>/gi;
  let m;
  while (out.length < 50 && (m = open.exec(html))) {
    const end = html.indexOf('</script', open.lastIndex);
    if (end < 0) break;
    try {
      out.push(JSON.parse(html.slice(open.lastIndex, end).trim().replace(/^<!--|-->$/g, '')));
    } catch { /* not JSON */ }
    open.lastIndex = end;
  }
  return out;
}

const isType = (node, type) => list(node['@type']).some((t) => str(t).replace(/^https?:\/\/schema\.org\//, '') === type);

function collectFlights(node, out, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 12 || out.length >= 50) return;
  if (!Array.isArray(node) && isType(node, 'Flight')) out.push(node);
  for (const value of Object.values(node)) collectFlights(value, out, depth + 1);
}

function fromMarkup(html) {
  const nodes = [];
  for (const data of jsonLd(html)) collectFlights(data, nodes);
  const out = [];
  for (const f of nodes) {
    const carrier = list(f.airline)[0] ?? list(f.provider)[0] ?? list(f.seller)[0] ?? {};
    const raw = str(f.flightNumber).toUpperCase().replace(/[\s-]/g, '');
    const m = /^([A-Z]{2}|[A-Z]\d|\d[A-Z])?0*(\d{1,4})$/.exec(raw);
    const code = m?.[1] ?? str(carrier.iataCode).toUpperCase();
    const dep = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?/.exec(str(f.departureTime))?.[0] ?? '';
    if (!m || !/^[A-Z0-9]{2}$/.test(code) || !dep) continue;
    const place = (a) => str(list(a)[0]?.iataCode).toUpperCase();
    out.push(withRoute({
      code, number: m[2], airline: str(carrier.name).slice(0, 80), date: dayOf(dep),
      from: place(f.departureAirport), to: place(f.arrivalAirport),
      dep: hasTime(dep) ? dep : '', arr: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.exec(str(f.arrivalTime))?.[0] ?? '',
      depTerminal: str(f.departureTerminal).replace(/^terminal\s+/i, '').slice(0, 10),
      arrTerminal: str(f.arrivalTerminal).replace(/^terminal\s+/i, '').slice(0, 10),
    }));
  }
  return out;
}

// ── Text ──

/** Airport codes in a piece of text: in brackets, as a pair ("FRA - ZAG"), or beside their city. */
function airportsIn(text) {
  const found = new Map();
  const add = (code, index) => { if (airport(code)) found.set(index, code); };
  for (const m of text.matchAll(/[([]([A-Z]{3})(?![\p{L}\p{N}])/gu)) add(m[1], m.index + 1);
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])([A-Z]{3})(\s{0,3}(?:-|–|—|→|➔|>|\/|to|nach|à|a)\s{0,3})([A-Z]{3})(?![\p{L}\p{N}])/gu)) {
    if (airport(m[1]) && airport(m[3])) {
      add(m[1], m.index);
      add(m[3], m.index + 3 + m[2].length);
    }
  }
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])([A-Z]{3})(?![\p{L}\p{N}])/gu)) {
    const a = airport(m[1]);
    if (a && text.slice(Math.max(0, m.index - 40), m.index + 43).toLowerCase().includes(a.city.toLowerCase())) add(m[1], m.index);
  }
  return [...found].sort((a, b) => a[0] - b[0]).map(([index, code]) => ({ index, code }));
}

/** The first two different airports, in order. */
function routeIn(text) {
  const all = airportsIn(text);
  const to = all.find((a) => a.code !== all[0].code);
  return to ? { from: all[0], to } : null;
}

function timesIn(text) {
  const out = [];
  for (const m of text.matchAll(/(?<![\d:+])([01]?\d|2[0-3])[:h]([0-5]\d)(?![\d:])(?:\s?([ap])\.?m\b)?(?!\s?(?:h|hrs?|hours|std)\b)/gi)) {
    if (NOT_A_FLIGHT_TIME.test(text.slice(Math.max(0, m.index - 40), m.index))) continue;
    const half = m[3]?.toLowerCase();
    const hour = half ? (+m[1] % 12) + (half === 'p' ? 12 : 0) : +m[1];
    out.push(`${String(hour).padStart(2, '0')}:${m[2]}`);
  }
  return out;
}

function namesAirline(message, name) {
  if (!name) return false;
  const words = name.toLowerCase().split(/\s+/);
  const short = words[0].length >= 5 ? words[0] : words.slice(0, 2).join(' ');
  return message.includes(short);
}

function fromText(message) {
  const text = `${str(message.subject)}\n${str(message.text)}`.slice(0, MAX_TEXT);
  const received = str(message.receivedAt) || new Date().toISOString();
  const whole = `${list(message.from).map((a) => `${a?.name ?? ''} ${a?.email ?? ''}`).join(' ')}\n${text}`.toLowerCase();
  const monthFirst = /\d\s?[ap]\.?m\b/i.test(text);

  const hits = [];
  for (const m of text.matchAll(NUMBER)) {
    if (hits.length >= MAX_CANDIDATES) break;
    const airline = airlineName(m[1]);
    const number = m[2].replace(/^0+/, '');
    if (airline && number) hits.push({ code: m[1], number, airline, start: m.index, end: m.index + m[0].length });
  }
  if (!hits.length) return [];

  for (const [i, hit] of hits.entries()) {
    const other = (h) => h.code !== hit.code || h.number !== hit.number;
    const next = hits.slice(i + 1).find(other)?.start ?? Infinity;
    const prev = hits.slice(0, i).reverse().find(other)?.end ?? 0;
    hit.after = text.slice(hit.end, Math.min(next, hit.end + 600));
    hit.before = text.slice(Math.max(prev, hit.start - 300), hit.start);
    hit.word = FLIGHT_WORD.test(text.slice(Math.max(0, hit.start - 40), hit.start));
  }
  // Some mails put the number under the route instead of over it: then what
  // follows a number belongs to the next flight. The last flight tells.
  const last = hits[hits.length - 1];
  const numberLast = !routeIn(last.after) && !!routeIn(last.before);
  const dates = findDates(text, received, monthFirst);

  const out = [];
  for (const hit of hits) {
    const near = numberLast ? hit.before : hit.after;
    const at = numberLast ? hit.start - hit.before.length : hit.end;
    const route = routeIn(near);
    if (Number(hit.word) + Number(namesAirline(whole, hit.airline)) + Number(!!route) < 2) continue;
    const own = dates.find((d) => d.index >= at && d.index < at + near.length);
    const date = (own ?? dates.filter((d) => d.index < hit.start).pop() ?? dates[0])?.day;
    if (!date) continue;

    const flight = { code: hit.code, number: hit.number, airline: hit.airline, date, own: !!own };
    if (route) {
      flight.from = route.from.code;
      flight.to = route.to.code;
      const terminal = (s) => /\bterminal\s+([A-Z0-9]{1,3})\b/i.exec(s)?.[1].toUpperCase() ?? '';
      flight.depTerminal = terminal(near.slice(route.from.index, route.to.index));
      flight.arrTerminal = terminal(near.slice(route.to.index, route.to.index + 80));
      const [dep, arr] = timesIn(near);
      if (dep) flight.dep = `${date}T${dep}`;
      if (dep && arr) flight.arr = arrivalWall(flight.dep, airport(flight.from).zone, arr, airport(flight.to).zone);
    }
    out.push(flight);
  }
  return out;
}

/** The HTML part in the plugin view's `source` ("View source" text). */
function htmlOf(source) {
  const marker = '--- HTML Version ---';
  const at = typeof source === 'string' ? source.indexOf(marker) : -1;
  return at < 0 ? '' : source.slice(at + marker.length, at + marker.length + 300_000);
}

/** The flights a message is about, in the order they leave, at most eight. */
export function detectFlights(message) {
  const marked = fromMarkup(typeof message?.html === 'string' ? message.html : htmlOf(message?.source));
  const found = marked.length ? marked : fromText(message ?? {});
  // A second mention of a flight adds what the first one lacks; one without
  // a date of its own is the same flight.
  const byKey = new Map();
  for (const f of [...found].sort((a, b) => Number(b.own ?? 1) - Number(a.own ?? 1))) {
    const same = byKey.get(flightKey(f)) ?? (f.own === false ? [...byKey.values()].find((x) => x.code === f.code && x.number === f.number) : undefined);
    if (!same) { byKey.set(flightKey(f), { ...f }); continue; }
    if (!same.from && f.from) Object.assign(same, { from: f.from, to: f.to, depTerminal: f.depTerminal, arrTerminal: f.arrTerminal });
    if (!same.dep && f.dep && dayOf(f.dep) === same.date) Object.assign(same, { dep: f.dep, arr: f.arr ?? '' });
  }
  return [...byKey.values()]
    .map(({ own, ...f }) => withRoute(f))
    .sort((a, b) => (a.dep || a.date).localeCompare(b.dep || b.date))
    .slice(0, MAX_FLIGHTS);
}
