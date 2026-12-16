// The user's settings, read once into plain values with defaults filled in.

import { browserZone, parseZoneList, resolveZone } from './zones.js';

export const DEFAULTS = {
  favouriteZones: [],
  homeZone: '',
  workStart: 8,
  workEnd: 20,
  worldClock: false,
};

function hour(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(24, Math.max(0, Math.round(n)));
}

/**
 * `{ home, favourites, unknown, homeUnknown, workStart, workEnd, worldClock }`.
 * `home` is the zone the user set here, else `fallbackZone` (the zone in the
 * webmail's settings), else the browser's. `favourites` never contains `home`.
 */
export function readSettings(raw = {}, fallbackZone = null) {
  const s = { ...DEFAULTS, ...(raw || {}) };
  const homeEntry = String(s.homeZone ?? '').trim();
  const homeResolved = homeEntry ? resolveZone(homeEntry) : null;
  const home = homeResolved || resolveZone(fallbackZone) || browserZone();
  const { zones, unknown } = parseZoneList(s.favouriteZones);
  let workStart = hour(s.workStart, DEFAULTS.workStart);
  let workEnd = hour(s.workEnd, DEFAULTS.workEnd);
  if (workEnd <= workStart) {
    workStart = DEFAULTS.workStart;
    workEnd = DEFAULTS.workEnd;
  }
  return {
    home,
    homeUnknown: homeEntry && !homeResolved ? homeEntry : null,
    favourites: zones.filter((z) => z !== home),
    unknown,
    workStart,
    workEnd,
    worldClock: s.worldClock === true || s.worldClock === 'true',
  };
}
