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

  it('asks for no permission it does not use', () => {
    expect(manifest.permissions).not.toContain('contacts:read');
  });
});
