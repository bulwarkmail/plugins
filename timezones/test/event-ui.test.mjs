// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { setApi } from '../src/host.js';
import { EventZones } from '../src/ui/event-zones.jsx';
import manifest from '../manifest.json' with { type: 'json' };
import { button, click, mount, pickOption } from './dom.mjs';

const view = (participants, extra = {}) => ({
  start: '2026-10-14T15:00:00', duration: 'PT1H', timeZone: 'Europe/Berlin', isAllDay: false,
  participants: participants.map((email) => ({ name: '', email, role: 'attendee', status: 'needs-action' })),
  ...extra,
});

/** A zone's lines: the time, then "City, UTC+9: who". */
const zoneRows = (ui) => [...ui.container.firstChild.children].slice(1).filter((el) => /UTC/.test(el.textContent));
const zoneRow = (ui, city) => zoneRows(ui).find((r) => r.lastChild.textContent.startsWith(`${city},`));

async function setup({ zones = {}, settings = {} } = {}) {
  const api = fakeApi({ settings: { homeZone: 'Europe/Berlin', ...settings }, translations: manifest.locales, locale: 'en-GB' });
  await api.storage.set('addressZones', zones);
  setApi(api);
  return api;
}

describe('event form section', () => {
  afterEach(() => setApi(null));

  it('shows the time for each participant zone and marks late ones', async () => {
    await setup({ zones: { 'kei@example.jp': 'Asia/Tokyo', 'bob@example.org': 'America/Chicago' } });
    const ui = await mount(EventZones, { event: view(['kei@example.jp', 'bob@example.org']) });
    const rows = zoneRows(ui);
    expect(rows.map((r) => r.lastChild.textContent)).toEqual(['Tokyo, UTC+9: kei@example.jp', 'Chicago, UTC−5: bob@example.org']);
    expect(rows[0].firstChild.textContent).toBe('22:00–23:00, outside working hours');
    expect(rows[1].firstChild.textContent).toBe('08:00–09:00');
    // No pill: the words say it, in the normal text colour.
    expect(ui.$('[data-tone="warning"], [data-tone="danger"]')).toBeNull();
    // The warning sentence is the form's own (onCheckEventConflicts); the
    // section only marks the rows, so the form doesn't show it twice.
    expect(ui.$('[role="status"][data-tone="warning"]')).toBeNull();
    await ui.unmount();
  });

  it('shows favourites and the next-day hint', async () => {
    await setup({ settings: { favouriteZones: 'Auckland' } });
    const ui = await mount(EventZones, { event: view([]) });
    const row = zoneRow(ui, 'Auckland');
    expect(row.firstChild.textContent).toBe('02:00–03:00, next day, outside working hours');
    expect(row.lastChild.textContent).toBe('Auckland, UTC+13: favourite');
    expect(ui.$('[data-tone="warning"][role="status"]')).toBeNull();
    await ui.unmount();
  });

  it('lets the user set a missing zone, which then shows up', async () => {
    const api = await setup();
    const ui = await mount(EventZones, { event: view(['new@example.com']) });
    expect(ui.text()).toContain('No time zone for new@example.com');
    await click(button(ui.container, 'Time zone for new@example.com'));
    await pickOption(ui.container, 'Chicago');
    await click(button(ui.container, 'Save'));
    expect(api.storageSnapshot().addressZones).toEqual({ 'new@example.com': 'America/Chicago' });
    expect(zoneRow(ui, 'Chicago').textContent).toContain('new@example.com');
    expect(ui.text()).not.toContain('No time zone for');
    await ui.unmount();
  });

  it('saves nothing until a zone is picked from the list', async () => {
    const api = await setup();
    const ui = await mount(EventZones, { event: view(['new@example.com']) });
    await click(button(ui.container, 'Time zone for new@example.com'));
    expect(button(ui.container, 'Save').disabled).toBe(true);
    expect(api.storageSnapshot().addressZones).toEqual({});
    await ui.unmount();
  });

  it('shows a zone saved in another frame without polling', async () => {
    const api = await setup();
    const ui = await mount(EventZones, { event: view(['late@example.com']) });
    expect(ui.text()).toContain('No time zone for late@example.com');
    await api.storage.set('addressZones', { 'late@example.com': 'Asia/Tokyo' });
    await ui.rerender({ event: view(['late@example.com']) });
    expect(zoneRow(ui, 'Tokyo').lastChild.textContent).toContain('late@example.com');
    await ui.unmount();
  });

  it('shows nothing for all-day events or without zones', async () => {
    await setup({ zones: { 'kei@example.jp': 'Asia/Tokyo' } });
    const a = await mount(EventZones, { event: view(['kei@example.jp'], { isAllDay: true }) });
    expect(a.container.innerHTML).toBe('');
    await a.unmount();
    const b = await mount(EventZones, { event: view([]) });
    expect(b.container.innerHTML).toBe('');
    await b.unmount();
  });
});
