// Dates in a mail's text, whatever language it is written in.
import { addDays, dayOf, wallMs } from './time.js';

const LOCALES = ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'ca', 'cs', 'da', 'nb', 'sv', 'fi', 'pl', 'sk', 'hu', 'hr', 'sl', 'ro', 'tr', 'lv', 'lt', 'et', 'ru', 'uk', 'el', 'bg'];
const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\.$/, '');

let months = null;
function monthOf(word) {
  if (!months) {
    months = new Map();
    for (const locale of LOCALES) {
      for (const options of [{ month: 'long' }, { month: 'short' }, { day: 'numeric', month: 'long' }, { day: 'numeric', month: 'short' }]) {
        const format = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
        for (let m = 0; m < 12; m++) {
          const name = plain(format.formatToParts(Date.UTC(2026, m, 1)).find((p) => p.type === 'month').value);
          // The first language that has a word keeps it.
          if (/^\p{L}{3,}$/u.test(name) && !months.has(name)) months.set(name, m + 1);
        }
      }
    }
  }
  return months.get(plain(word)) ?? 0;
}

const pad = (n) => String(n).padStart(2, '0');

function day(year, month, date) {
  const y = year < 100 ? 2000 + year : year;
  const d = new Date(Date.UTC(y, month - 1, date));
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === date ? `${y}-${pad(month)}-${pad(date)}` : '';
}

const PATTERNS = [
  [/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g, (m) => [+m[1], +m[2], +m[3]]],
  [/(\d{4})[年년]\s?(\d{1,2})[月월]\s?(\d{1,2})[日일]/g, (m) => [+m[1], +m[2], +m[3]]],
  [/(?<![\d年년]\s?)(\d{1,2})[月월]\s?(\d{1,2})[日일]/g, (m) => [0, +m[1], +m[2]]],
  [/(?<![\d./])(\d{1,2})([./])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/g, (m, monthFirst) => {
    const [a, b] = [+m[1], +m[3]];
    return b > 12 || (monthFirst && m[2] === '/' && a <= 12) ? [+m[4], a, b] : [+m[4], b, a];
  }],
  [/(?<!\d)(\d{1,2})(?:\.|st|nd|rd|th|er)?\s{0,2}(?:de\s|d')?(\p{L}{3,12})\.?,?(?:\s{0,2}(?:de\s)?(\d{4}|\d{2}(?![\d:.]|\s?[:h])))?(?!\d)/gu, (m) => [+(m[3] ?? 0), monthOf(m[2]), +m[1]]],
  [/(?<!\p{L})(\p{L}{3,12})\.?\s(\d{1,2})(?:st|nd|rd|th)?(?![\d:.])(?:,?\s(\d{4}))?/gu, (m) => [+(m[3] ?? 0), monthOf(m[1]), +m[2]]],
];

/**
 * The dates in a text as [{ index, day: 'yyyy-mm-dd' }], in order. A date
 * without a year is the next one after the mail came. Dates more than a
 * year away from the mail are no flight dates.
 */
export function findDates(text, received, monthFirst = false) {
  const base = dayOf(received);
  const out = [];
  for (const [re, read] of PATTERNS) {
    for (const m of text.matchAll(re)) {
      const [year, month, date] = read(m, monthFirst);
      if (!month) continue;
      let found = day(year || +base.slice(0, 4), month, date);
      if (found && !year && found < addDays(base, -2)) found = day(+base.slice(0, 4) + 1, month, date);
      if (!found || Math.abs(wallMs(found) - wallMs(base)) > 370 * 86_400_000) continue;
      if (!out.some((d) => d.index === m.index)) out.push({ index: m.index, day: found });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}
