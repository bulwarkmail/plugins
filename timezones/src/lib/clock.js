// The optional world clock in the mail sidebar: the time now in your zone and
// in each favourite zone, a sun in working hours and a moon outside them. The
// background hands the host the rows (api.ui.setSidebarSection) and renews
// them on every new minute.

import { dayShift, formatOffset, formatTime, isOutsideHours, offsetMinutes, zoneCity } from './zones.js';

/** A row id the host takes for a zone. */
const rowId = (zone) => `zone:${zone.replace(/[^a-z0-9_.:-]/gi, '_')}`.slice(0, 64);

/** What api.ui.setSidebarSection gets, or null while the clock is off. */
export function clockSection(settings, now, loc, t) {
  if (!settings.worldClock) return null;
  const zones = [settings.home, ...settings.favourites];
  return {
    title: t('clock.heading'),
    order: 20,
    rows: zones.map((zone) => {
      const shift = dayShift(now, zone, settings.home);
      const off = isOutsideHours(now, now, zone, settings.workStart, settings.workEnd);
      return {
        id: rowId(zone),
        icon: off ? 'moon' : 'sun',
        label: zoneCity(zone),
        detail: `${formatTime(now, zone, loc)}${shift > 0 ? ' +1' : shift < 0 ? ' −1' : ''}`,
        title: [formatOffset(offsetMinutes(zone, now)), ...(off ? [t('event.outside')] : [])].join(', '),
      };
    }),
    actions: [],
  };
}

/** Milliseconds until the next whole minute. */
export function untilNextMinute(now) {
  return 60_000 - (now % 60_000) + 50;
}
