// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import {
  AGENDA_KEY, REFRESH_KEY, durationMs, groupByDay, loadAgenda, makeAgenda, makeFormat, sectionFor,
} from '../src/lib/agenda.js';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'calendar-agenda', 'manifest.json'), 'utf8'));
const ZONE = 'Europe/Berlin';
// October 14, 2026, 09:00 in Berlin.
const NOW = new Date('2026-10-14T07:00:00Z');
const clock = () => NOW;

afterEach(cleanup);

/** A timed event as api.calendar.getEvents returns it. */
function timed(id, title, utcStart, minutes, extra = {}) {
  const start = new Date(utcStart);
  return {
    id, uid: id, calendarId: 'cal', title, description: '',
    // Wall-clock time in the event's own zone, which is not the viewer's.
    start: '2026-01-01T03:00:00', timeZone: 'Pacific/Kiritimati', duration: `PT${minutes}M`,
    utcStart: start.toISOString(), utcEnd: new Date(start.getTime() + minutes * 60_000).toISOString(),
    isAllDay: false, location: '', status: 'confirmed', ...extra,
  };
}

function allDay(id, title, date, extra = {}) {
  return {
    id, uid: id, calendarId: 'cal', title, description: '',
    start: `${date}T00:00:00`, timeZone: null, duration: 'P1D', utcStart: null, utcEnd: null,
    isAllDay: true, location: '', status: 'confirmed', ...extra,
  };
}

const events = [
  timed('a', 'Standup', '2026-10-14T08:00:00Z', 15, { location: 'Room 1' }),
  allDay('b', 'Offsite', '2026-10-15'),
  timed('c', 'Dropped', '2026-10-15T13:30:00Z', 30, { status: 'cancelled' }),
];
const calendars = [{ id: 'cal', name: 'Work', color: '#ef4444' }];

function apiFor({ getEvents = async () => events, settings = {}, locale = 'en', timeZone = ZONE, timeFormat = '24h' } = {}) {
  return fakeApi({
    translations: manifest.locales,
    settings: { daysAhead: 7, ...settings },
    locale,
    timeZone,
    timeFormat,
    handlers: { 'calendar.getEvents': getEvents, 'calendar.listCalendars': async () => calendars },
  });
}

describe('reading the agenda', () => {
  it('asks api.calendar for today through the next N days, in the UTC form it accepts', async () => {
    const api = apiFor();
    await loadAgenda(api, { days: 7, limit: 50, now: NOW });
    const { from, to } = api.calls('calendar.getEvents')[0].args[0];
    expect(from).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(Date.parse(from)).toBeLessThanOrEqual(Date.parse('2026-10-13T22:00:00Z'));
    expect(Date.parse(to)).toBeGreaterThanOrEqual(Date.parse('2026-10-21T07:00:00Z'));
  });

  it('keeps running events, drops finished ones and those past the window, sorts and caps', async () => {
    const api = apiFor({
      getEvents: async () => [
        timed('later', 'Later', '2026-10-14T12:00:00Z', 30),
        timed('done', 'Done', '2026-10-14T05:00:00Z', 30),
        timed('now', 'Running', '2026-10-14T06:30:00Z', 60),
        allDay('trip', 'Trip', '2026-10-13', { duration: 'P3D' }),
        allDay('far', 'Too far', '2026-10-30'),
      ],
    });
    const list = await loadAgenda(api, { days: 7, limit: 3, now: NOW });
    expect(list.map((e) => e.id)).toEqual(['trip', 'now', 'later']);
  });

  it('places a timed event by its UTC start, not the wall clock of its own zone', async () => {
    const [ev] = await loadAgenda(apiFor({ getEvents: async () => [events[0]] }), { days: 7, limit: 50, now: NOW });
    expect(ev.start).toBe('2026-10-14T08:00:00.000Z');
    expect(ev.color).toBe('#ef4444');
  });

  it('reads ISO durations', () => {
    expect(durationMs('PT1H30M')).toBe(5_400_000);
    expect(durationMs('P1D')).toBe(86_400_000);
    expect(durationMs('nonsense')).toBe(0);
  });

  it('groups by the day in the user\'s time zone, not the browser\'s', async () => {
    // 23:30 UTC on the 14th is the 15th in Tokyo.
    const api = apiFor({ timeZone: 'Asia/Tokyo', getEvents: async () => [timed('x', 'Late', '2026-10-14T23:30:00Z', 30)] });
    const list = await loadAgenda(api, { days: 7, limit: 50, now: NOW });
    expect(groupByDay(list, NOW, 'Asia/Tokyo').map((g) => g.day)).toEqual(['2026-10-15']);
    expect(makeFormat(api, clock).when(list[0])).toBe('Thu 08:30');
  });
});

describe('sidebar rows', () => {
  const stored = async (api) => ({ events: await loadAgenda(api, { days: 7, limit: 50, now: NOW }), error: null });

  it('hands the host one row per event under a heading per day, with its time, and leaves cancelled ones out', async () => {
    const api = apiFor();
    const section = sectionFor(await stored(api), makeFormat(api, clock), 7);
    expect(section.title).toBe('Agenda');
    expect(section.rows.map((r) => [r.group, r.label, r.detail])).toEqual([['Today', 'Standup', '10:00'], ['Tomorrow', 'Offsite', 'All day']]);
    // The tooltip has the day, the time and the place, without middle dots.
    expect(section.rows[0].title).toBe('Standup\nToday 10:00, Room 1');
  });

  it('marks each row with its calendar\'s colour dot instead of an icon', async () => {
    const api = apiFor();
    const [row] = sectionFor(await stored(api), makeFormat(api, clock), 7).rows;
    expect(row.calendarId).toBe('cal');
    expect(row.icon).toBeUndefined();
    // An agenda stored by the version before has no calendar ids: the icon stays.
    const old = sectionFor({ events: [{ id: 'x', title: 'Old', allDay: true, date: '2026-10-14', days: 1 }] }, makeFormat(api, clock), 7).rows[0];
    expect(old).toMatchObject({ icon: 'calendar-event' });
    expect(old.calendarId).toBeUndefined();
  });

  it('heads later days with their date', async () => {
    const api = apiFor({ getEvents: async () => [allDay('f', 'Friday', '2026-10-16'), timed('n', 'Next week', '2026-10-21T08:00:00Z', 30)], settings: { daysAhead: 14 } });
    const list = await loadAgenda(api, { days: 14, limit: 50, now: NOW });
    expect(sectionFor({ events: list }, makeFormat(api, clock), 14).rows.map((r) => [r.group, r.detail]))
      .toEqual([['Fri, Oct 16', 'All day'], ['Wed, Oct 21', '10:00']]);
  });

  it('says why when there is nothing to show, without raw errors', () => {
    const api = apiFor();
    const f = makeFormat(api, clock);
    expect(sectionFor({ events: [] }, f, 7)).toMatchObject({ rows: [], empty: 'No events in the next 7 day(s).', actions: [] });
    expect(sectionFor({ events: [], error: 'failed' }, f, 7)).toMatchObject({
      empty: 'Couldn’t load your agenda. Try again in a moment.', actions: [{ id: 'retry', label: 'Try again' }],
    });
    expect(sectionFor({ events: [], error: 'unauth' }, f, 7).empty).toBe('Sign in to see your agenda.');
  });
});

describe('frames', () => {
  async function show(slot, api, props = {}) {
    const Agenda = makeAgenda(React, api, { slot, now: clock });
    await act(async () => { render(React.createElement(Agenda, props)); });
  }

  it('draws the stored agenda at once, per day, and follows the background\'s changes', async () => {
    const api = apiFor();
    await api.storage.set(AGENDA_KEY, { events: await loadAgenda(api, { days: 7, limit: 50, now: NOW }), error: null });
    await show('side-panel', api, { hostShowsTitle: true });
    expect(api.calls('calendar.getEvents')).toHaveLength(1);
    expect(screen.getAllByRole('list').map((l) => l.getAttribute('aria-label'))).toEqual(['Today', 'Tomorrow']);
    expect(screen.getByText('10:00, Room 1')).toBeTruthy();
    // The host draws the panel's title.
    expect(screen.queryByRole('heading', { name: 'Agenda' })).toBeNull();
    await act(async () => { await api.storage.set(AGENDA_KEY, { events: [], error: null }); });
    expect(screen.getByText('No events in the next 7 day(s).')).toBeTruthy();
  });

  it('marks each event with its calendar colour and strikes cancelled ones through', async () => {
    const api = apiFor();
    await api.storage.set(AGENDA_KEY, { events: await loadAgenda(api, { days: 7, limit: 50, now: NOW }), error: null });
    await show('email-detail-sidebar', api);
    expect(document.querySelector('[data-color]').getAttribute('data-color')).toBe('#ef4444');
    expect(document.querySelector('del').textContent).toBe('Dropped');
  });

  it('opens the clicked event in the calendar', async () => {
    const api = fakeApi({
      translations: manifest.locales, settings: { daysAhead: 7 }, timeZone: ZONE, timeFormat: '24h',
      handlers: { 'calendar.getEvents': async () => events, 'calendar.listCalendars': async () => calendars, 'ui.openEvent': async () => true },
    });
    await api.storage.set(AGENDA_KEY, { events: await loadAgenda(api, { days: 7, limit: 50, now: NOW }), error: null });
    await show('side-panel', api, { hostShowsTitle: true });
    await act(async () => { fireEvent.click(screen.getByText('Offsite')); });
    expect(api.calls('ui.openEvent').map((c) => c.args)).toEqual([['b']]);
    expect(api.calls('ui.openCalendar')).toHaveLength(0);
  });

  it('shows a failure with Try again, which asks the background to read again', async () => {
    const api = apiFor();
    await api.storage.set(AGENDA_KEY, { events: [], error: 'failed' });
    await show('email-detail-sidebar', api);
    expect(screen.getByText('Couldn’t load your agenda. Try again in a moment.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await api.storage.get(REFRESH_KEY)).toBeTruthy();
  });

  it('names the next events in the top banner, without an eyebrow or chips', async () => {
    const api = apiFor();
    await api.storage.set(AGENDA_KEY, { events: await loadAgenda(api, { days: 7, limit: 50, now: NOW }), error: null });
    await show('app-top-banner', api);
    const bar = document.querySelector('.bk-infobar');
    expect(bar.textContent).toBe('Standup10:00OffsiteThu');
    expect(bar.textContent).not.toMatch(/Agenda/);
  });
});
