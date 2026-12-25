import { describe, expect, it } from 'vitest';
import {
  addDays, browserZone, formatWhen, fromInputs, isZone, quickChoices, resolveZone, toInputs, zoneOffset, zoneParts,
  zonedToUtc,
} from '../src/lib/time.js';

const utc = (...args) => Date.UTC(...args);
const HOUR = 3600000;

describe('zones', () => {
  it('knows a zone when it sees one', () => {
    expect(isZone('Europe/Berlin')).toBe(true);
    expect(isZone('UTC')).toBe(true);
    expect(isZone('Mars/Base')).toBe(false);
    expect(isZone('')).toBe(false);
  });

  it('resolves a setting to a zone', () => {
    expect(resolveZone('Europe/Berlin')).toBe('Europe/Berlin');
    expect(resolveZone(' Europe/Berlin ')).toBe('Europe/Berlin');
    expect(resolveZone('')).toBe(browserZone());
    expect(resolveZone('Mars/Base')).toBe(browserZone());
    expect(resolveZone(undefined)).toBe(browserZone());
  });

  it('reads the clock of a zone', () => {
    // 09:00 UTC on 20 December 2026 is 10:00 in Berlin (UTC+1), a Sunday.
    expect(zoneParts(utc(2026, 11, 20, 9, 0), 'Europe/Berlin')).toEqual(
      { weekday: 0, month: 12, day: 20, year: 2026, hour: 10, minute: 0 },
    );
  });

  it('writes midnight as 0, not 24', () => {
    expect(zoneParts(utc(2026, 11, 20, 23, 0), 'Europe/Berlin').hour).toBe(0);
  });

  it('knows the offsets, also half hours and days with other rules', () => {
    expect(zoneOffset(utc(2026, 11, 20, 9, 0), 'Europe/Berlin')).toBe(HOUR);
    expect(zoneOffset(utc(2026, 6, 20, 9, 0), 'Europe/Berlin')).toBe(2 * HOUR);
    expect(zoneOffset(utc(2026, 11, 20, 9, 0), 'Asia/Kolkata')).toBe(5.5 * HOUR);
    expect(zoneOffset(utc(2026, 11, 20, 9, 0), 'America/New_York')).toBe(-5 * HOUR);
    expect(zoneOffset(utc(2026, 11, 20, 9, 0), 'UTC')).toBe(0);
  });
});

describe('zonedToUtc', () => {
  const local = (year, month, day, hour, minute = 0) => ({ year, month, day, hour, minute });

  it('converts in winter and summer time', () => {
    expect(zonedToUtc(local(2026, 12, 20, 8), 'Europe/Berlin')).toBe(utc(2026, 11, 20, 7, 0));
    expect(zonedToUtc(local(2027, 7, 1, 8), 'Europe/Berlin')).toBe(utc(2027, 6, 1, 6, 0));
  });

  it('converts for zones behind UTC and for half-hour zones', () => {
    expect(zonedToUtc(local(2026, 12, 20, 8), 'America/New_York')).toBe(utc(2026, 11, 20, 13, 0));
    expect(zonedToUtc(local(2026, 12, 20, 8, 30), 'Asia/Kolkata')).toBe(utc(2026, 11, 20, 3, 0));
    expect(zonedToUtc(local(2026, 12, 20, 8), 'Pacific/Auckland')).toBe(utc(2026, 11, 19, 19, 0));
  });

  it('is the identity in UTC', () => {
    expect(zonedToUtc(local(2026, 12, 20, 9, 5), 'UTC')).toBe(utc(2026, 11, 20, 9, 5));
  });

  it('takes the earlier instant of a clock time that occurs twice', () => {
    // Berlin goes back from 03:00 CEST to 02:00 CET on 25 October 2026.
    expect(zonedToUtc(local(2026, 10, 25, 2, 30), 'Europe/Berlin')).toBe(utc(2026, 9, 25, 0, 30));
  });

  it('takes the instant after the skip for a clock time that does not occur', () => {
    // Berlin skips 02:00-03:00 on 28 March 2027: 02:30 does not exist.
    const at = zonedToUtc(local(2027, 3, 28, 2, 30), 'Europe/Berlin');
    expect(at).toBe(utc(2027, 2, 28, 1, 30));
    expect(zoneParts(at, 'Europe/Berlin')).toMatchObject({ hour: 3, minute: 30 });
  });

  it('round-trips with zoneParts across a year of mornings', () => {
    for (const zone of ['Europe/Berlin', 'America/New_York', 'Australia/Sydney', 'Asia/Kolkata']) {
      for (let day = 0; day < 365; day += 7) {
        const date = addDays({ year: 2026, month: 1, day: 1 }, day);
        const at = zonedToUtc({ ...date, hour: 8, minute: 0 }, zone);
        expect(zoneParts(at, zone)).toMatchObject({ ...date, hour: 8, minute: 0 });
      }
    }
  });
});

describe('addDays', () => {
  it('counts on the calendar', () => {
    expect(addDays({ year: 2026, month: 12, day: 31 }, 1)).toEqual({ year: 2027, month: 1, day: 1 });
    expect(addDays({ year: 2026, month: 2, day: 28 }, 1)).toEqual({ year: 2026, month: 3, day: 1 });
    expect(addDays({ year: 2028, month: 2, day: 28 }, 1)).toEqual({ year: 2028, month: 2, day: 29 });
    expect(addDays({ year: 2026, month: 3, day: 1 }, -1)).toEqual({ year: 2026, month: 2, day: 28 });
  });
});

describe('quickChoices', () => {
  const berlin = 'Europe/Berlin';
  const ids = (choices) => choices.map((c) => c.id);
  const at = (choices, id) => choices.find((c) => c.id === id)?.at;

  it('offers this evening, tomorrow, next Monday and next week, from a Wednesday morning', () => {
    // Wednesday 16 December 2026, 10:00 in Berlin.
    const now = zonedToUtc({ year: 2026, month: 12, day: 16, hour: 10, minute: 0 }, berlin);
    const choices = quickChoices(now, berlin);
    expect(ids(choices)).toEqual(['evening', 'tomorrow', 'nextMonday', 'nextWeek']);
    expect(at(choices, 'evening')).toBe(utc(2026, 11, 16, 17, 0)); // 18:00 Berlin
    expect(at(choices, 'tomorrow')).toBe(utc(2026, 11, 17, 7, 0)); // Thursday 08:00
    expect(at(choices, 'nextMonday')).toBe(utc(2026, 11, 21, 7, 0)); // Monday 21 December
    expect(at(choices, 'nextWeek')).toBe(utc(2026, 11, 23, 7, 0)); // Wednesday 23 December
  });

  it('leaves out this evening once it is over', () => {
    const now = zonedToUtc({ year: 2026, month: 12, day: 16, hour: 18, minute: 0 }, berlin);
    expect(ids(quickChoices(now, berlin))).toEqual(['tomorrow', 'nextMonday', 'nextWeek']);
    const before = zonedToUtc({ year: 2026, month: 12, day: 16, hour: 17, minute: 59 }, berlin);
    expect(ids(quickChoices(before, berlin))).toContain('evening');
  });

  it('offers only in one week, not next Monday as well, when it is Monday', () => {
    const monday = zonedToUtc({ year: 2026, month: 12, day: 14, hour: 9, minute: 0 }, berlin);
    const choices = quickChoices(monday, berlin);
    expect(ids(choices)).toEqual(['evening', 'tomorrow', 'nextWeek']);
    expect(at(choices, 'nextWeek')).toBe(utc(2026, 11, 21, 7, 0)); // Monday 21 December, 08:00 Berlin
    expect(new Set(choices.map((c) => c.at)).size).toBe(choices.length);
  });

  it('offers only tomorrow, not next Monday as well, when it is Sunday', () => {
    const sunday = zonedToUtc({ year: 2026, month: 12, day: 20, hour: 9, minute: 0 }, berlin);
    const choices = quickChoices(sunday, berlin);
    expect(ids(choices)).toEqual(['evening', 'tomorrow', 'nextWeek']);
    expect(at(choices, 'tomorrow')).toBe(utc(2026, 11, 21, 7, 0)); // Monday 21 December, 08:00 Berlin
    expect(new Set(choices.map((c) => c.at)).size).toBe(choices.length);
  });

  it('offers four different times from Tuesday to Saturday', () => {
    // Tuesday 15 to Saturday 19 December 2026.
    for (let day = 15; day <= 19; day++) {
      const choices = quickChoices(zonedToUtc({ year: 2026, month: 12, day, hour: 9, minute: 0 }, berlin), berlin);
      expect(ids(choices), `December ${day}`).toEqual(['evening', 'tomorrow', 'nextMonday', 'nextWeek']);
      expect(new Set(choices.map((c) => c.at)).size, `December ${day}`).toBe(4);
    }
  });

  it('uses the zone for what day it is', () => {
    // 23:30 UTC on Wednesday is already Thursday 00:30 in Berlin.
    const now = utc(2026, 11, 16, 23, 30);
    expect(at(quickChoices(now, berlin), 'tomorrow')).toBe(utc(2026, 11, 18, 7, 0)); // Friday 08:00 Berlin
    expect(at(quickChoices(now, 'UTC'), 'tomorrow')).toBe(utc(2026, 11, 17, 8, 0));
  });

  it('uses the hours of the settings, and the default for a bad one', () => {
    const now = zonedToUtc({ year: 2026, month: 12, day: 16, hour: 10, minute: 0 }, berlin);
    const choices = quickChoices(now, berlin, { morningHour: 6, eveningHour: 20 });
    expect(at(choices, 'tomorrow')).toBe(utc(2026, 11, 17, 5, 0));
    expect(at(choices, 'evening')).toBe(utc(2026, 11, 16, 19, 0));
    const bad = quickChoices(now, berlin, { morningHour: 25, eveningHour: -1 });
    expect(at(bad, 'tomorrow')).toBe(utc(2026, 11, 17, 7, 0));
    expect(at(bad, 'evening')).toBe(utc(2026, 11, 16, 17, 0));
  });

  it('keeps 08:00 local across the change to summer time', () => {
    // Saturday 27 March 2027, 12:00 Berlin: tomorrow morning is after the clocks went forward.
    const now = zonedToUtc({ year: 2027, month: 3, day: 27, hour: 12, minute: 0 }, berlin);
    expect(at(quickChoices(now, berlin), 'tomorrow')).toBe(utc(2027, 2, 28, 6, 0));
  });
});

describe('inputs', () => {
  it('writes the values of a date and a time input', () => {
    expect(toInputs(utc(2026, 11, 20, 9, 5), 'Europe/Berlin')).toEqual({ date: '2026-12-20', time: '10:05' });
    expect(toInputs(utc(2026, 11, 20, 23, 30), 'Europe/Berlin')).toEqual({ date: '2026-12-21', time: '00:30' });
  });

  it('reads them back', () => {
    expect(fromInputs('2026-12-20', '10:05', 'Europe/Berlin')).toBe(utc(2026, 11, 20, 9, 5));
  });

  it('refuses what is not a date or a time', () => {
    for (const [date, time] of [['', '10:00'], ['2026-12-20', ''], ['2026-13-01', '10:00'], ['2026-02-30', '10:00'],
      ['2026-12-20', '24:00'], ['2026-12-20', '10:60'], ['20.12.2026', '10:00'], ['2026-12-20', '9:00'], [null, null]]) {
      expect(fromInputs(date, time, 'UTC')).toBeNull();
    }
  });
});

describe('formatWhen', () => {
  const at = utc(2026, 11, 21, 7, 0);

  it('writes the time in the zone and the language', () => {
    expect(formatWhen(at, 'Europe/Berlin', 'en')).toMatch(/Mon/);
    expect(formatWhen(at, 'Europe/Berlin', 'en')).toMatch(/8:00/);
    expect(formatWhen(at, 'Europe/Berlin', 'de')).toMatch(/Mo/);
    expect(formatWhen(at, 'UTC', 'en')).toMatch(/7:00/);
  });

  it('has a long form for a sentence', () => {
    expect(formatWhen(at, 'Europe/Berlin', 'en', { long: true })).toMatch(/December 21, 2026/);
  });

  it('uses the clock the user chose, whatever the language', () => {
    const evening = utc(2026, 11, 21, 18, 0);
    expect(formatWhen(evening, 'UTC', 'en', { hour12: false })).toMatch(/18:00$/);
    expect(formatWhen(evening, 'UTC', 'en', { hour12: false, long: true })).toMatch(/18:00$/);
    expect(formatWhen(evening, 'UTC', 'de', { hour12: true })).toMatch(/6:00\sPM/);
  });

  it('does not fail on a language it does not know', () => {
    expect(formatWhen(at, 'UTC', 'xx-not-a-locale')).toMatch(/7:00/);
  });
});
