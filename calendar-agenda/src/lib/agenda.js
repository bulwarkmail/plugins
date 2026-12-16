// The agenda: upcoming events, read in the background frame and kept in
// plugin storage, drawn for the place the user picked:
//   - Left sidebar: rows the host draws (api.ui.setSidebarSection), no frame.
//   - Email reading pane, Side panel: a frame with the events per day.
//   - Top banner: a frame with a one-line bar naming the next events.
// The frames render what the background stored, at once, and follow its
// changes (api.storage.onChange); they never load events themselves.

import {
  ColorDot, EmptyState, ErrorState, Heading, InfoBar, List, ListRow, Panel, Row, SectionHeader, Skeleton, Stack, Text,
} from '@plugin-host/ui';

/** Where the background keeps the agenda: `{ events, error, at }`. */
export const AGENDA_KEY = 'agenda';
/** A frame asks the background to read again (Try again). */
export const REFRESH_KEY = 'refreshRequest';
/** Events shown in the top banner on a wide screen. */
export const BANNER_EVENTS = 3;
/** The host draws at most 50 sidebar rows. */
export const SIDEBAR_ROWS = 50;
export const RETRY_ACTION = 'retry';
/** What the calendar view uses for a calendar without a colour. */
export const DEFAULT_COLOR = '#3b82f6';

export const POSITION_TO_SLOT = {
  'Left sidebar': 'sidebar-rows',
  'Email reading pane': 'email-detail-sidebar',
  'Top banner': 'app-top-banner',
  'Side panel': 'side-panel',
};
export const FRAME_SLOTS = ['email-detail-sidebar', 'app-top-banner', 'side-panel'];
export const DEFAULT_SLOT = 'sidebar-rows';

export function slotForPosition(position) {
  return POSITION_TO_SLOT[position] || DEFAULT_SLOT;
}

// ─── Days in the user's time zone ───────────────────────────

/** "2026-10-14": the day an instant falls on in `zone`. */
export function dayKey(instant, zone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone || undefined, year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(instant));
  } catch {
    return new Date(instant).toISOString().slice(0, 10);
  }
}

const keyToUtc = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

/** Whole days from `from` to `to`, both day keys. */
export function daysBetween(from, to) {
  return Math.round((keyToUtc(to) - keyToUtc(from)) / 86_400_000);
}

function addDays(key, days) {
  return new Date(keyToUtc(key) + days * 86_400_000).toISOString().slice(0, 10);
}

// ─── Reading ────────────────────────────────────────────────

/** `2026-10-22T07:30:00Z`, the UTC form calendar.getEvents takes (no milliseconds). */
function utcBound(date) {
  return `${new Date(date).toISOString().slice(0, 19)}Z`;
}

/** Milliseconds in an ISO 8601 duration such as PT1H30M or P1D. */
export function durationMs(duration) {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(duration || '');
  if (!m) return 0;
  const [, w = 0, d = 0, h = 0, min = 0, s = 0] = m;
  return (((+w * 7 + +d) * 24 + +h) * 3600 + +min * 60 + +s) * 1000;
}

/**
 * An event from api.calendar.getEvents as the agenda keeps it. A timed
 * event's `start` is wall-clock time in its own zone, so its UTC start
 * places it; an all-day event is its date and a number of days, the same
 * in every zone.
 */
export function toAgendaEvent(view, colors = new Map()) {
  const allDay = !!view.isAllDay;
  const base = {
    id: view.id,
    title: (view.title || '').trim(),
    allDay,
    cancelled: view.status === 'cancelled',
    location: view.location || '',
    calendarId: view.calendarId || '',
    color: colors.get(view.calendarId) || '',
  };
  if (allDay) {
    const days = Math.max(1, Math.round(durationMs(view.duration) / 86_400_000) || 1);
    return { ...base, date: String(view.start).slice(0, 10), days };
  }
  const start = view.utcStart ? new Date(view.utcStart) : new Date(view.start);
  const end = view.utcEnd ? new Date(view.utcEnd) : new Date(start.getTime() + durationMs(view.duration));
  return { ...base, start: start.toISOString(), end: end.toISOString() };
}

/** Calendar id → colour. If this fails the agenda still loads, every dot in the default colour. */
async function calendarColors(api) {
  try {
    const calendars = (await api.calendar.listCalendars()) || [];
    return new Map(calendars.filter((c) => c?.id && c.color).map((c) => [c.id, c.color]));
  } catch (err) {
    api.log.warn('calendar-agenda: listCalendars failed', err);
    return new Map();
  }
}

/** The day key an event is listed under: its first day, or today while it runs. */
export function listDay(ev, today, zone) {
  const first = ev.allDay ? ev.date : dayKey(ev.start, zone);
  return first < today ? today : first;
}

function endsAfter(ev, now, today) {
  return ev.allDay ? addDays(ev.date, ev.days) > today : Date.parse(ev.end) >= now.getTime();
}

/**
 * Events still running or starting in the next `days` days, earliest first.
 * Reads through api.calendar (calendar:read), which covers shared calendars
 * and expands recurring series.
 */
export async function loadAgenda(api, { days, limit, now = new Date() }) {
  const zone = api.i18n.timeZone;
  const today = dayKey(now, zone);
  // A day on each side: all-day events are dates, the bounds are instants.
  const from = new Date(keyToUtc(today) - 86_400_000);
  const to = new Date(now.getTime() + (days + 1) * 86_400_000);
  const [views, colors] = await Promise.all([
    api.calendar.getEvents({ from: utcBound(from), to: utcBound(to) }),
    calendarColors(api),
  ]);
  const last = addDays(today, days);
  return (views || [])
    .filter((v) => typeof v?.start === 'string' && !Number.isNaN(Date.parse(v.start)))
    .map((v) => toAgendaEvent(v, colors))
    .filter((ev) => endsAfter(ev, now, today) && listDay(ev, today, zone) <= last)
    .sort((a, b) => {
      const da = listDay(a, today, zone);
      const db = listDay(b, today, zone);
      if (da !== db) return da < db ? -1 : 1;
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      const sa = a.allDay ? a.date : a.start;
      const sb = b.allDay ? b.date : b.start;
      return sa < sb ? -1 : sa > sb ? 1 : 0;
    })
    .slice(0, limit);
}

/** Events in one group per day of the user's zone, in order. */
export function groupByDay(events, now, zone) {
  const today = dayKey(now, zone);
  const groups = [];
  for (const ev of events) {
    const day = listDay(ev, today, zone);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.events.push(ev);
    else groups.push({ key: day, day, events: [ev] });
  }
  return groups;
}

/** What went wrong, as one of the plain-words messages. */
export function errorKind(err) {
  return /no active session/i.test(String(err?.message ?? err)) ? 'unauth' : 'failed';
}

// ─── Words ──────────────────────────────────────────────────

export function makeFormat(api, now = () => new Date()) {
  const t = (key, vars) => api.i18n.t(key, vars);
  const zone = () => api.i18n.timeZone;
  const today = () => dayKey(now(), zone());

  /** "Today", "Tomorrow", "Fri, Oct 24" for a day key. */
  function dayLabel(key) {
    const diff = daysBetween(today(), key);
    if (diff === 0) return t('day.today');
    if (diff === 1) return t('day.tomorrow');
    // Noon UTC of that date, drawn in UTC: the date itself in every zone.
    return api.i18n.formatDate(keyToUtc(key) + 43_200_000, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  /** "Fri" within the week, "Oct 24" after it: the short form for a sidebar row. */
  function shortDay(key) {
    const diff = daysBetween(today(), key);
    if (diff === 0) return t('day.today');
    const opts = diff < 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' };
    return api.i18n.formatDate(keyToUtc(key) + 43_200_000, { ...opts, timeZone: 'UTC' });
  }

  function timeLabel(ev) {
    if (ev.allDay) return t('event.all_day');
    return api.i18n.formatTime(ev.start, { hour: '2-digit', minute: '2-digit' });
  }

  const day = (ev) => listDay(ev, today(), zone());

  /** "14:00" today, "Fri 09:30" within the week, "Oct 24" after it: a row's short detail. */
  function when(ev) {
    const key = day(ev);
    if (key === today()) return timeLabel(ev);
    return ev.allDay ? shortDay(key) : `${shortDay(key)} ${timeLabel(ev)}`;
  }

  const titleOf = (ev) => ev.title || t('event.untitled');

  /** The tooltip: the title, then when and where. */
  function tooltip(ev) {
    const place = [dayLabel(day(ev)), ev.allDay ? t('event.all_day') : timeLabel(ev)].join(' ');
    return `${titleOf(ev)}\n${[place, ev.location].filter(Boolean).join(', ')}`;
  }

  return { t, dayLabel, timeLabel, when, titleOf, tooltip, day };
}

/** The message for a stored error, or for an empty agenda; null when there are events. */
export function messageFor(state, fmt, days) {
  if (state?.error === 'unauth') return fmt.t('state.unauth');
  if (state?.error) return fmt.t('state.failed');
  if (!state?.events?.length) return fmt.t('state.empty', { days });
  return null;
}

/** A sidebar row's id for an event (the host takes up to 64 plain characters). */
export function rowId(ev) {
  return `ev:${String(ev.id).replace(/[^a-z0-9_.:-]/gi, '_').slice(0, 59)}`;
}

/** The stored event a sidebar row stands for, or null. */
export function eventForRow(state, id) {
  return (state?.events ?? []).find((ev) => rowId(ev) === id) ?? null;
}

/**
 * The left-sidebar agenda as host-drawn rows under a heading per day
 * ("Today", "Tomorrow", then dates), each with its calendar's colour dot.
 * Cancelled events are left out.
 */
export function sectionFor(state, fmt, days) {
  const events = (state?.events ?? []).filter((ev) => !ev.cancelled).slice(0, SIDEBAR_ROWS);
  const message = state?.error ? messageFor(state, fmt, days) : fmt.t('state.empty', { days });
  return {
    title: fmt.t('header.title'),
    order: 15,
    rows: state?.error ? [] : events.map((ev) => ({
      id: rowId(ev),
      // The calendar's colour dot in the icon's place; the icon for an event
      // stored before the agenda kept calendar ids.
      ...(ev.calendarId ? { calendarId: ev.calendarId } : { icon: 'calendar-event' }),
      group: fmt.dayLabel(fmt.day(ev)),
      label: fmt.titleOf(ev),
      detail: fmt.timeLabel(ev),
      title: fmt.tooltip(ev),
    })),
    actions: state?.error && state.error !== 'unauth' ? [{ id: RETRY_ACTION, label: fmt.t('state.retry'), icon: 'refresh' }] : [],
    empty: message,
  };
}

/**
 * Open an event as a click on it in the calendar does; the agenda view when
 * the calendar can't take it yet or the event is gone.
 */
export async function openEvent(api, ev) {
  try {
    if (await api.ui.openEvent(ev.id)) return;
  } catch (err) {
    api.log.warn('calendar-agenda: openEvent failed', err);
  }
  await api.ui.openCalendar({ view: 'agenda' });
}

// ─── Frames ─────────────────────────────────────────────────

export function makeAgenda(React, api, { slot = 'side-panel', now } = {}) {
  const { createElement: h, useEffect, useState } = React;
  const clock = now ?? (() => new Date());
  const fmt = makeFormat(api, clock);
  const { t } = fmt;
  const days = () => Number(api.plugin?.settings?.daysAhead) || 7;
  const retry = () => { void api.storage.set(REFRESH_KEY, Date.now()); };

  /** The stored agenda, and every change the background makes to it. */
  function useAgenda() {
    const [state, setState] = useState(undefined);
    useEffect(() => {
      let live = true;
      void Promise.resolve(api.storage.get(AGENDA_KEY)).then((value) => { if (live) setState(value ?? null); }, () => { if (live) setState(null); });
      const off = api.storage.onChange(AGENDA_KEY, ({ value }) => { if (live) setState(value ?? null); });
      return () => { live = false; if (typeof off === 'function') off(); };
    }, []);
    return state;
  }

  const titleOf = (ev) => (ev.cancelled ? h('del', null, fmt.titleOf(ev)) : fmt.titleOf(ev));

  function PanelAgenda({ hostShowsTitle } = {}) {
    const state = useAgenda();
    // The pane's own title is drawn by the host where it has one.
    const heading = slot === 'email-detail-sidebar' && !hostShowsTitle ? h(Heading, { level: 3 }, t('header.title')) : null;
    let body;
    if (state === undefined || (state === null)) body = h(Skeleton, { lines: 3 });
    else if (state.error) {
      body = state.error === 'unauth'
        ? h(EmptyState, { compact: true, icon: 'calendar', title: t('state.unauth') })
        : h(ErrorState, { compact: true, title: t('state.failed'), onRetry: retry, retryLabel: t('state.retry') });
    } else if (!state.events?.length) body = h(EmptyState, { compact: true, icon: 'calendar', title: t('state.empty', { days: days() }) });
    else {
      body = h(Stack, { gap: 3 }, ...groupByDay(state.events, clock(), api.i18n.timeZone).map((g) => h(SectionHeader, { key: g.key, title: fmt.dayLabel(g.day) },
        h(List, { label: fmt.dayLabel(g.day) }, ...g.events.map((ev) => h(ListRow, {
          key: ev.id,
          icon: h(ColorDot, { color: ev.color || DEFAULT_COLOR }),
          title: titleOf(ev),
          subtitle: [fmt.timeLabel(ev), ev.location].filter(Boolean).join(', '),
          onClick: () => { void openEvent(api, ev); },
        }))))));
    }
    return h(Panel, null, heading, body);
  }

  /** Narrow frames (phones) name only the next event. */
  function useNarrow() {
    const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 600);
    useEffect(() => {
      const on = () => setNarrow(window.innerWidth < 600);
      window.addEventListener('resize', on);
      return () => window.removeEventListener('resize', on);
    }, []);
    return narrow;
  }

  function BannerAgenda() {
    const state = useAgenda();
    const narrow = useNarrow();
    if (state === undefined) return null;
    const message = messageFor(state, fmt, days());
    if (message) return h(InfoBar, { compact: true, icon: 'calendar', title: message });
    const upcoming = state.events.filter((ev) => !ev.cancelled).slice(0, narrow ? 1 : BANNER_EVENTS);
    if (!upcoming.length) return h(InfoBar, { compact: true, icon: 'calendar', title: t('state.empty', { days: days() }) });
    // One line: the title, then its time in the muted colour, per event.
    const item = (ev) => h('span', { key: ev.id, title: fmt.tooltip(ev) }, h(Row, { gap: 1, wrap: false, align: 'baseline' },
      h(Text, { weight: 'medium', truncate: true }, fmt.titleOf(ev)), h(Text, { tone: 'muted' }, fmt.when(ev))));
    return h(InfoBar, { compact: true, icon: 'calendar', title: h(Row, { gap: 4 }, ...upcoming.map(item)) });
  }

  return slot === 'app-top-banner' ? BannerAgenda : PanelAgenda;
}
