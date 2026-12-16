/**
 * Calendar agenda: upcoming events where the user wants them.
 *
 * The background frame reads the events (api.calendar.getEvents, which
 * covers shared calendars and expands recurring series) when the app
 * starts, soon after an event changes, every few minutes and when the day
 * changes, and keeps the result in plugin storage.
 *
 *   - Left sidebar: the background hands the host rows
 *     (api.ui.setSidebarSection); no frame.
 *   - Email reading pane, Side panel, Top banner: a frame that draws the
 *     stored agenda at once and follows its changes.
 *
 * Only the slot of the chosen place is offered (api.ui.setOfferedSlots), so
 * a change of the setting applies without a reload.
 */

const React = require('react');
const api = require('@plugin-host');

import {
  AGENDA_KEY, FRAME_SLOTS, REFRESH_KEY, RETRY_ACTION, dayKey, errorKind, eventForRow, loadAgenda, makeAgenda, makeFormat, openEvent,
  sectionFor, slotForPosition,
} from './lib/agenda.js';

export const slots = {
  'email-detail-sidebar': { component: makeAgenda(React, api, { slot: 'email-detail-sidebar' }), order: 15, placeholderHeight: 160 },
  'app-top-banner': { component: makeAgenda(React, api, { slot: 'app-top-banner' }), order: 15, placeholderHeight: 37 },
  'side-panel': { component: makeAgenda(React, api, { slot: 'side-panel' }), order: 15 },
};

// ─── Background ─────────────────────────────────────────────

const CHANGE_DELAY_MS = 1500;
let state = null;
let lastDay = null;
let refreshTimer = null;
let changeTimer = null;
let running = null;

const settings = () => api.plugin.settings || {};
const days = () => Number(settings().daysAhead) || 7;
const place = () => slotForPosition(settings().position);

function showSection() {
  const section = place() === 'sidebar-rows' && state ? sectionFor(state, makeFormat(api), days()) : null;
  Promise.resolve(api.ui.setSidebarSection(section)).catch((err) => api.log.warn('calendar-agenda: setSidebarSection failed', err));
}

/** Read the events again and store them; one read at a time. */
async function refresh() {
  if (running) return running;
  running = (async () => {
    try {
      const events = await loadAgenda(api, { days: days(), limit: Number(settings().maxEvents) || 50 });
      state = { events, error: null, at: Date.now() };
    } catch (err) {
      api.log.warn('calendar-agenda: reading the events failed', err);
      // Events read earlier stay; the error shows only without them.
      state = state?.events?.length && !state.error ? state : { events: [], error: errorKind(err), at: Date.now() };
    }
    lastDay = dayKey(new Date(), api.i18n.timeZone);
    await api.storage.set(AGENDA_KEY, state);
    showSection();
  })();
  try {
    await running;
  } finally {
    running = null;
  }
}

function refreshSoon() {
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => { void refresh(); }, CHANGE_DELAY_MS);
}

function schedule() {
  clearInterval(refreshTimer);
  const minutes = Math.max(1, Number(settings().refreshMinutes) || 10);
  refreshTimer = setInterval(() => { void refresh(); }, minutes * 60_000);
}

async function applyPlace() {
  const slot = place();
  await api.ui.setOfferedSlots(FRAME_SLOTS.includes(slot) ? [slot] : []);
  if (slot === 'side-panel') await api.ui.setSidePanel({ title: api.i18n.t('header.title'), icon: 'calendar' });
  showSection();
}

export const hooks = {
  onAfterEventCreate: refreshSoon,
  onAfterEventUpdate: refreshSoon,
  onAfterEventDelete: refreshSoon,
  onEventsImport: refreshSoon,
  onEventRsvp: refreshSoon,
  onCalendarChange: refreshSoon,
  onICalSubscriptionChange: refreshSoon,
  // Once a minute: a new day moves "Tomorrow" to "Today".
  onInterval() {
    if (lastDay && dayKey(new Date(), api.i18n.timeZone) !== lastDay) void refresh();
  },
  async onAction({ surface, actionId } = {}) {
    if (surface !== 'sidebar-rows') return;
    if (actionId === RETRY_ACTION) return refresh();
    const ev = eventForRow(state, actionId);
    if (ev) await openEvent(api, ev);
    else await api.ui.openCalendar({ view: 'agenda' });
  },
};

export async function activate() {
  state = (await api.storage.get(AGENDA_KEY)) ?? null;
  await applyPlace();
  schedule();
  void refresh();
  api.storage.onChange(REFRESH_KEY, () => { void refresh(); });
  api.plugin.onSettingsChange(() => {
    void applyPlace();
    schedule();
    void refresh();
  });
  api.i18n.onLocaleChange(() => { void applyPlace(); });
}
