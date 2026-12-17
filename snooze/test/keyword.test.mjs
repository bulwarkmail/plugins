import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFIX, dueKeyword, dueOf, keywordPattern, normalizePrefix, parseDueKeyword, snoozeKeywords,
} from '../src/lib/keyword.js';

// The keyword is in UTC whatever zone the machine runs in: test it in one that
// is not UTC, or a keyword written in local time would pass on a CI in UTC.
process.env.TZ = 'America/Los_Angeles';

const utc = (...args) => Date.UTC(...args);

// The same cases as the tests of the Go job that brings the mail back
// (jmap-snooze): the two must agree on what a keyword means.
describe('parseDueKeyword', () => {
  const cases = [
    ['valid', 'snooze-20261220t0900', utc(2026, 11, 20, 9, 0)],
    ['upper case, as a server may return it', 'SNOOZE-20261220T0900', utc(2026, 11, 20, 9, 0)],
    ['midnight', 'snooze-20270101t0000', utc(2027, 0, 1, 0, 0)],
    ['last minute of the day', 'snooze-20261231t2359', utc(2026, 11, 31, 23, 59)],
    ['another prefix', 'wv-20261220t0900', null],
    ['a system keyword', '$seen', null],
    ['no time', 'snooze-', null],
    ['too short', 'snooze-20261220t090', null],
    ['too long', 'snooze-20261220t09000', null],
    ['no t', 'snooze-20261220x0900', null],
    ['letters instead of digits', 'snooze-2026122at0900', null],
    ['month 13', 'snooze-20261320t0900', null],
    ['day 32', 'snooze-20261232t0900', null],
    ['February 30', 'snooze-20260230t0900', null],
    ['hour 24', 'snooze-20261220t2400', null],
    ['minute 60', 'snooze-20261220t0960', null],
    ['a sign in the digits', 'snooze-2026-220t0900', null],
    ['not a string', undefined, null],
  ];
  for (const [name, keyword, want] of cases) {
    it(name, () => expect(parseDueKeyword('snooze-', keyword)).toBe(want));
  }
});

describe('dueKeyword', () => {
  it('is in UTC and lower case', () => {
    expect(dueKeyword('snooze-', utc(2026, 11, 20, 9, 0))).toBe('snooze-20261220t0900');
    expect(dueKeyword('Snooze-', utc(2026, 11, 20, 9, 0))).toBe('snooze-20261220t0900');
  });

  it('drops the seconds', () => {
    expect(dueKeyword('snooze-', utc(2026, 0, 2, 3, 4, 59, 999))).toBe('snooze-20260102t0304');
  });

  it('round-trips', () => {
    for (const at of [utc(2026, 11, 20, 9, 0), utc(2027, 0, 1, 0, 0), utc(2030, 5, 15, 23, 59), utc(2026, 1, 28, 12, 30)]) {
      expect(parseDueKeyword('snooze-', dueKeyword('snooze-', at))).toBe(at);
    }
  });

  it('refuses what is not a time', () => {
    expect(() => dueKeyword('snooze-', Number.NaN)).toThrow(RangeError);
  });

  it('uses the prefix that was configured', () => {
    expect(dueKeyword('wv-', utc(2026, 11, 20, 9, 0))).toBe('wv-20261220t0900');
    expect(parseDueKeyword('wv-', 'wv-20261220t0900')).toBe(utc(2026, 11, 20, 9, 0));
    expect(parseDueKeyword('wv-', 'snooze-20261220t0900')).toBeNull();
  });
});

describe('normalizePrefix', () => {
  it('lower-cases and keeps a usable prefix', () => {
    expect(normalizePrefix('WV-')).toBe('wv-');
    expect(normalizePrefix(' later_ ')).toBe('later_');
  });

  it('falls back to the default for one Bulwark or the job would not accept', () => {
    for (const bad of ['', undefined, null, '$snooze-', '-snooze', 'my snooze-', 'snooze*', 'x'.repeat(101)]) {
      expect(normalizePrefix(bad)).toBe(DEFAULT_PREFIX);
    }
  });
});

describe('snoozeKeywords and dueOf', () => {
  it('reads an array of keywords', () => {
    const found = snoozeKeywords('snooze-', ['$seen', 'snooze-20261221t0800', 'snooze-20261220t0900', '$label:work']);
    expect(found.map((f) => f.keyword)).toEqual(['snooze-20261220t0900', 'snooze-20261221t0800']);
  });

  it('reads an object of keywords and ignores the ones that are off', () => {
    const found = snoozeKeywords('snooze-', { '$seen': true, 'snooze-20261220t0900': true, 'snooze-20261221t0800': false });
    expect(found).toEqual([{ keyword: 'snooze-20261220t0900', at: utc(2026, 11, 20, 9, 0) }]);
  });

  it('takes the latest when a message carries several, as the job does', () => {
    expect(dueOf('snooze-', ['snooze-20261220t0900', 'snooze-20261221t0800'])).toBe(utc(2026, 11, 21, 8, 0));
  });

  it('has no due time without a snooze keyword', () => {
    expect(dueOf('snooze-', ['$seen'])).toBeNull();
    expect(dueOf('snooze-', undefined)).toBeNull();
  });
});

describe('keywordPattern', () => {
  it('is the pattern an action filters on', () => {
    expect(keywordPattern('snooze-')).toBe('snooze-*');
    expect(keywordPattern('')).toBe('snooze-*');
  });
});
