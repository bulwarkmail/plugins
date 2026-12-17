// The snooze keyword: the contract between this plugin and whatever brings
// the mail back (a job on the mail server that reads the same keyword).
//
// A snoozed message carries one keyword with the time it comes back: the
// prefix, the date as YYYYMMDD, the letter t and the time as HHMM, always in
// UTC and in lower case: "snooze-20261220t0900" is 20 December 2026, 09:00
// UTC. Servers may fold keywords to lower case, so a keyword is read without
// regard to case. It has no "$" in front, since that namespace belongs to
// IANA. A message with several of these comes back at the latest one.

export const DEFAULT_PREFIX = 'snooze-';

// What Bulwark accepts as a keyword: letters, digits and $ _ . : -, up to 128.
// A prefix is lower case letters, digits and . _ - , not starting with - or $.
const PREFIX_OK = /^[a-z0-9][a-z0-9._-]*$/;

const pad = (n, width) => String(n).padStart(width, '0');

/** A prefix in the form the keyword uses; the default when it is not usable. */
export function normalizePrefix(prefix) {
  const p = String(prefix ?? '').trim().toLowerCase();
  return PREFIX_OK.test(p) && p.length <= 100 ? p : DEFAULT_PREFIX;
}

/** The keyword that snoozes a message until `ms` (epoch milliseconds). */
export function dueKeyword(prefix, ms) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) throw new RangeError('not a time');
  const date = `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1, 2)}${pad(d.getUTCDate(), 2)}`;
  const time = `${pad(d.getUTCHours(), 2)}${pad(d.getUTCMinutes(), 2)}`;
  return `${normalizePrefix(prefix)}${date}t${time}`;
}

/** The time a snooze keyword names, in epoch milliseconds; null for any other keyword. */
export function parseDueKeyword(prefix, keyword) {
  const p = normalizePrefix(prefix);
  const k = String(keyword ?? '').toLowerCase();
  if (!k.startsWith(p)) return null;
  const rest = k.slice(p.length);
  if (rest.length !== 13 || rest[8] !== 't') return null;
  const digits = rest.slice(0, 8) + rest.slice(9);
  if (!/^[0-9]{12}$/.test(digits)) return null;
  const year = Number(digits.slice(0, 4));
  const month = Number(digits.slice(4, 6));
  const day = Number(digits.slice(6, 8));
  const hour = Number(digits.slice(8, 10));
  const minute = Number(digits.slice(10, 12));
  const ms = Date.UTC(year, month - 1, day, hour, minute);
  // Date.UTC rolls 13 months or 32 days over; a real keyword never does.
  const d = new Date(ms);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day
    || d.getUTCHours() !== hour || d.getUTCMinutes() !== minute) return null;
  return ms;
}

/**
 * Every snooze keyword among `keywords` (an array of strings or an object
 * with true values), as { keyword, at }, oldest first.
 */
export function snoozeKeywords(prefix, keywords) {
  const list = Array.isArray(keywords)
    ? keywords
    : Object.entries(keywords ?? {}).filter(([, on]) => on).map(([k]) => k);
  const found = [];
  for (const keyword of list) {
    const at = parseDueKeyword(prefix, keyword);
    if (at !== null) found.push({ keyword, at });
  }
  return found.sort((a, b) => a.at - b.at);
}

/** The time a message comes back: the latest of its snooze keywords; null if it has none. */
export function dueOf(prefix, keywords) {
  const found = snoozeKeywords(prefix, keywords);
  return found.length ? found[found.length - 1].at : null;
}

/** The pattern for `hasKeyword` / `notKeyword` of an action: any snooze keyword. */
export function keywordPattern(prefix) {
  return `${normalizePrefix(prefix)}*`;
}
