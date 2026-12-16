import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { setApi } from '../src/host.js';
import { clockSection } from '../src/lib/clock.js';
import { readSettings } from '../src/lib/settings.js';
import plugin from '../src/index.js';
import manifest from '../manifest.json' with { type: 'json' };

const t = (key) => manifest.locales.en[key] ?? key;
const lastSection = (api) => api.calls('ui.setSidebarSection').at(-1)?.args[0];

describe('world clock', () => {
  afterEach(() => { setApi(null); vi.useRealTimers(); });

  it('is off by default and offers no frame', () => {
    expect(plugin.slots['sidebar-section']).toBeUndefined();
    expect(manifest.settingsSchema.worldClock.default).toBe(false);
    expect(clockSection(readSettings({}), Date.now(), 'en-GB', t)).toBeNull();
  });

  it('gives your zone and the favourites as rows, marking those outside working hours', () => {
    const settings = readSettings({ homeZone: 'Europe/Berlin', favouriteZones: ['New York', 'Tokyo'], worldClock: true });
    const section = clockSection(settings, Date.parse('2026-10-14T13:00:00Z'), 'en-GB', t);
    expect(section.title).toBe('World clock');
    expect(section.rows.map((r) => [r.label, r.detail, r.icon])).toEqual([
      ['Berlin', '15:00', 'sun'], ['New York', '09:00', 'sun'], ['Tokyo', '22:00', 'moon'],
    ]);
    // The tooltip without middle dots.
    expect(section.rows.map((r) => r.title)).toEqual(['UTC+2', 'UTC−4', 'UTC+9, outside working hours']);
  });

  it('marks a zone already on the next day', () => {
    const settings = readSettings({ homeZone: 'Europe/Berlin', favouriteZones: ['Auckland'], worldClock: true });
    const [berlin, auckland] = clockSection(settings, Date.parse('2026-10-14T20:00:00Z'), 'en-GB', t).rows;
    expect(auckland.detail).toBe('09:00 +1');
    expect(berlin.detail).toBe('22:00');
  });

  it('writes the time the way the webmail\'s clock setting says, not the language\'s habit', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-10-14T13:00:00Z'));
    const api = fakeApi({ settings: { homeZone: 'Europe/Berlin', worldClock: true }, translations: manifest.locales, locale: 'en-US', timeFormat: '24h' });
    setApi(api);
    plugin.activate(api);
    expect(lastSection(api).rows[0].detail).toBe('15:00');
  });

  it('comes and goes with the setting at once, and moves on every minute', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-10-14T13:00:30Z'));
    const api = fakeApi({ settings: { homeZone: 'Europe/Berlin' }, translations: manifest.locales, locale: 'en-GB' });
    setApi(api);
    plugin.activate(api);
    expect(lastSection(api)).toBeNull();
    api.changeSettings({ worldClock: true });
    expect(lastSection(api).rows[0].detail).toBe('15:00');
    vi.advanceTimersByTime(31_000);
    expect(lastSection(api).rows[0].detail).toBe('15:01');
    api.changeSettings({ worldClock: false });
    expect(lastSection(api)).toBeNull();
  });
});
