import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { loadPlugin } from '../../test-utils/bundle.mjs';
import { AGENDA_KEY, slotForPosition } from '../src/lib/agenda.js';

// The plugin as the sandbox runs it (node environment: esbuild needs it).
const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'calendar-agenda', 'manifest.json'), 'utf8'));
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const events = [
  { id: 'a', calendarId: 'cal', title: 'Standup', start: '2026-01-01T03:00:00', duration: 'PT15M', utcStart: iso(NOW + 3_600_000), utcEnd: iso(NOW + 4_500_000), isAllDay: false, status: 'confirmed' },
  { id: 'b', calendarId: 'cal', title: 'Review', start: '2026-01-01T03:00:00', duration: 'PT30M', utcStart: iso(NOW + 2 * 86_400_000), utcEnd: iso(NOW + 2 * 86_400_000 + 1_800_000), isAllDay: false, status: 'confirmed' },
];

function apiFor(settings = {}) {
  return fakeApi({
    translations: manifest.locales,
    settings: { daysAhead: 7, ...settings },
    timeZone: 'UTC',
    handlers: { 'calendar.getEvents': async () => events, 'calendar.listCalendars': async () => [] },
  });
}

describe('the place setting', () => {
  it('maps the stored English names to places', () => {
    expect(slotForPosition('Left sidebar')).toBe('sidebar-rows');
    expect(slotForPosition('Side panel')).toBe('side-panel');
    expect(slotForPosition('???')).toBe('sidebar-rows');
  });

  it('offers only the chosen place, and changes it without a reload', async () => {
    const api = apiFor();
    const plugin = await loadPlugin('calendar-agenda', api);
    await plugin.activate();
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls('ui.setOfferedSlots').at(-1).args[0]).toEqual([]);
    expect(api.calls('ui.setSidebarSection').at(-1).args[0].rows.map((r) => r.label)).toEqual(['Standup', 'Review']);

    api.changeSettings({ position: 'Email reading pane' });
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls('ui.setOfferedSlots').at(-1).args[0]).toEqual(['email-detail-sidebar']);
    expect(api.calls('ui.setSidebarSection').at(-1).args[0]).toBeNull();
  });

  it('keeps the agenda in storage for the frames and reads again when an event changes', async () => {
    const api = apiFor();
    const plugin = await loadPlugin('calendar-agenda', api);
    await plugin.activate();
    await new Promise((r) => setTimeout(r, 0));
    expect((await api.storage.get(AGENDA_KEY)).events.map((e) => e.id)).toEqual(['a', 'b']);
    expect(api.calls('calendar.getEvents')).toHaveLength(1);
    plugin.hooks.onAfterEventCreate();
    await new Promise((r) => setTimeout(r, 1700));
    expect(api.calls('calendar.getEvents')).toHaveLength(2);
  });

  it('reads once more when the settings change during a read', async () => {
    let answer;
    let mine = new Promise((resolve) => { answer = resolve; });
    const api = fakeApi({
      translations: manifest.locales, settings: { daysAhead: 7, maxEvents: 1 }, timeZone: 'UTC',
      handlers: { 'calendar.getEvents': () => mine, 'calendar.listCalendars': async () => [] },
    });
    const plugin = await loadPlugin('calendar-agenda', api);
    await plugin.activate();
    api.changeSettings({ maxEvents: 50 });
    mine = Promise.resolve(events);
    answer([events[0]]);
    await new Promise((r) => setTimeout(r, 10));
    expect(api.calls('ui.setSidebarSection').at(-1).args[0].rows).toHaveLength(2);
    expect(api.calls('calendar.getEvents')).toHaveLength(2);
  });

  it('shows the events of the account switched to, and drops a read begun before', async () => {
    let answer;
    let mine = new Promise((resolve) => { answer = resolve; });
    const api = fakeApi({
      translations: manifest.locales, settings: { daysAhead: 7 }, timeZone: 'UTC',
      handlers: { 'calendar.getEvents': () => mine, 'calendar.listCalendars': async () => [] },
    });
    const labels = () => api.calls('ui.setSidebarSection').at(-1).args[0]?.rows.map((r) => r.label);
    const plugin = await loadPlugin('calendar-agenda', api);
    await plugin.activate();
    // The other account's storage.
    await api.storage.set(AGENDA_KEY, { events: [events[1]], error: null, at: NOW });
    plugin.hooks.onAccountSwitch({ accountId: 'b', previousAccountId: 'a' });
    await new Promise((r) => setTimeout(r, 0));
    expect(labels()).toEqual(['Review']);
    mine = Promise.resolve([events[1]]);
    answer([events[0]]);
    await new Promise((r) => setTimeout(r, 10));
    expect(labels()).toEqual(['Review']);
    expect((await api.storage.get(AGENDA_KEY)).events.map((e) => e.id)).toEqual(['b']);
  });

  it('says for the account switched to which place to draw, which the webmail keeps per account', async () => {
    const api = apiFor({ position: 'Top banner' });
    const plugin = await loadPlugin('calendar-agenda', api);
    await plugin.activate();
    const before = api.calls('ui.setOfferedSlots').length;
    api.switchAccount('b');
    plugin.hooks.onAccountSwitch({ accountId: 'b', previousAccountId: 'a' });
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls('ui.setOfferedSlots').slice(before).map((c) => c.args[0])).toEqual([['app-top-banner']]);
  });

  it('opens the event of a clicked row, and the agenda view when the calendar can\'t take it', async () => {
    const api = apiFor();
    const plugin = await loadPlugin('calendar-agenda', api);
    await plugin.activate();
    await new Promise((r) => setTimeout(r, 0));
    const [, review] = api.calls('ui.setSidebarSection').at(-1).args[0].rows;
    await plugin.hooks.onAction({ surface: 'sidebar-rows', actionId: review.id });
    expect(api.calls('ui.openEvent').map((c) => c.args)).toEqual([['b']]);
    // The fake answers undefined, as a host that can't move the tab yet answers false.
    expect(api.calls('ui.openCalendar').map((c) => c.args)).toEqual([[{ view: 'agenda' }]]);

    const opened = fakeApi({
      translations: manifest.locales, settings: { daysAhead: 7 }, timeZone: 'UTC',
      handlers: { 'calendar.getEvents': async () => events, 'calendar.listCalendars': async () => [], 'ui.openEvent': async () => true },
    });
    const again = await loadPlugin('calendar-agenda', opened);
    await again.activate();
    await new Promise((r) => setTimeout(r, 0));
    const [standup] = opened.calls('ui.setSidebarSection').at(-1).args[0].rows;
    await again.hooks.onAction({ surface: 'sidebar-rows', actionId: standup.id });
    expect(opened.calls('ui.openEvent').map((c) => c.args)).toEqual([['a']]);
    expect(opened.calls('ui.openCalendar')).toHaveLength(0);
  });

  it('asks for no permission it does not use', () => {
    expect(manifest.permissions).not.toContain('contacts:read');
  });
});
