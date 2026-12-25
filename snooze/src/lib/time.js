// Times and time zones, with nothing but Intl: a plugin runs in a sandboxed
// frame and bundles no date library.
//
// A time is epoch milliseconds. A "local" time is { year, month (1-12), day,
// hour, minute } as a clock on the wall of a time zone shows it.

/** The browser's own time zone, or UTC where it does not say. */
export function browserZone() {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** A time zone name Intl knows. */
export function isZone(name) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** The zone a setting asks for; the browser's when it is empty or not a zone. */
export function resolveZone(setting) {
  const name = String(setting ?? '').trim();
  return name && isZone(name) ? name : browserZone();
}

const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const formatters = new Map();

function formatter(zone) {
  let f = formatters.get(zone);
  if (!f) {
    // en-US with Latin digits, so the parts parse the same in every language.
    f = new Intl.DateTimeFormat('en-US-u-nu-latn', {
      timeZone: zone,
      hourCycle: 'h23',
      weekday: 'short',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    });
    formatters.set(zone, f);
  }
  return f;
}

/** The clock of a zone at `ms`: { year, month, day, hour, minute, weekday (0 = Sunday) }. */
export function zoneParts(ms, zone) {
  const out = {};
  for (const part of formatter(zone).formatToParts(new Date(ms))) {
    if (part.type === 'weekday') out.weekday = WEEKDAYS[part.value];
    else if (part.type !== 'literal') out[part.type] = Number(part.value);
  }
  // Some engines write midnight as 24.
  if (out.hour === 24) out.hour = 0;
  return out;
}

const asUtc = (p) => Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);

/** How far the zone's clock is ahead of UTC at `ms`, in milliseconds. */
export function zoneOffset(ms, zone) {
  const rounded = Math.floor(ms / 60000) * 60000;
  return asUtc(zoneParts(rounded, zone)) - rounded;
}

const sameClock = (a, b) => a.year === b.year && a.month === b.month && a.day === b.day
  && a.hour === b.hour && a.minute === b.minute;

/**
 * The instant at which a zone's clock shows `local`. A clock time that occurs
 * twice (the hour the clocks go back) is the earlier instant; one that does
 * not occur (the hour they skip) is the instant after the skip.
 */
export function zonedToUtc(local, zone) {
  const guess = asUtc(local);
  const DAY = 86400000;
  const candidates = [...new Set([zoneOffset(guess - DAY, zone), zoneOffset(guess + DAY, zone)])]
    .map((offset) => guess - offset)
    .filter((ms) => sameClock(zoneParts(ms, zone), local))
    .sort((a, b) => a - b);
  if (candidates.length) return candidates[0];
  // The clock skips this time: it is the later of the two readings.
  return Math.max(guess - zoneOffset(guess - DAY, zone), guess - zoneOffset(guess + DAY, zone));
}

/** { year, month, day } n days after `date`, on the calendar. */
export function addDays(date, n) {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + n));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

const clampHour = (h, fallback) => (Number.isInteger(h) && h >= 0 && h <= 23 ? h : fallback);

/**
 * The quick choices at `now`: this evening (only while it is still ahead),
 * tomorrow morning, the next Monday morning (not on a Sunday or a Monday,
 * when that is tomorrow or in a week), a week from now in the morning. Returns [{ id, at }] in that order.
 */
export function quickChoices(now, zone, { morningHour = 8, eveningHour = 18 } = {}) {
  const morning = clampHour(morningHour, 8);
  const evening = clampHour(eveningHour, 18);
  const today = zoneParts(now, zone);
  const at = (date, hour) => zonedToUtc({ ...date, hour, minute: 0 }, zone);
  const choices = [];
  const tonight = at(today, evening);
  if (tonight > now) choices.push({ id: 'evening', at: tonight });
  choices.push({ id: 'tomorrow', at: at(addDays(today, 1), morning) });
  const untilMonday = ((1 - today.weekday + 7) % 7) || 7;
  // On a Sunday the next Monday is tomorrow, on a Monday it is in one week:
  // one button is enough.
  if (untilMonday > 1 && untilMonday < 7) choices.push({ id: 'nextMonday', at: at(addDays(today, untilMonday), morning) });
  choices.push({ id: 'nextWeek', at: at(addDays(today, 7), morning) });
  return choices;
}

const pad = (n) => String(n).padStart(2, '0');

/** { date: 'YYYY-MM-DD', time: 'HH:MM' } for the values of date and time inputs. */
export function toInputs(ms, zone) {
  const p = zoneParts(ms, zone);
  return { date: `${String(p.year).padStart(4, '0')}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` };
}

/** The instant of a date input ("2026-12-20") and a time input ("09:30") in a zone; null if either is not valid. */
export function fromInputs(date, time, zone) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? ''));
  const t = /^(\d{2}):(\d{2})$/.exec(String(time ?? ''));
  if (!d || !t) return null;
  const local = { year: Number(d[1]), month: Number(d[2]), day: Number(d[3]), hour: Number(t[1]), minute: Number(t[2]) };
  const check = new Date(Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute));
  if (check.getUTCFullYear() !== local.year || check.getUTCMonth() !== local.month - 1 || check.getUTCDate() !== local.day
    || local.hour > 23 || local.minute > 59) return null;
  return zonedToUtc(local, zone);
}

/**
 * A time for people, in the language and zone given: a short form for a badge
 * ("Mon, Dec 21, 8:00 AM") or a long form for a sentence. `hour12`: the clock
 * the user chose; the language's own without it.
 */
export function formatWhen(ms, zone, locale, { long = false, hour12 } = {}) {
  const options = {
    timeZone: zone,
    ...(long ? { dateStyle: 'full', timeStyle: 'short' } : { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }),
    ...(typeof hour12 === 'boolean' ? { hour12 } : {}),
  };
  try {
    return new Intl.DateTimeFormat(locale || undefined, options).format(new Date(ms));
  } catch {
    return new Intl.DateTimeFormat('en', options).format(new Date(ms));
  }
}
