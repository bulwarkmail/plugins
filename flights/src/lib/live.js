// Where a flight is now, from free services without a key, asked through the
// webmail's server so they don't see who is asking:
// - adsbdb.com: the route and radio callsign of a flight number
// - adsb.lol: the position volunteers' ADS-B receivers hear for a callsign
// Only the flight number is sent, and only around the time of the flight or
// when the mail doesn't name the airports.

import { airport } from './airports.js';
import { distanceKm } from './geo.js';
import { addDays, hasTime, instant } from './time.js';

const HOUR = 3_600_000;
/** The descent is slower than the speed the rest is reckoned with. */
const APPROACH_MS = 10 * 60_000;

/** When the plane may be moving: { start, end, timed }, or null without a departure airport. */
function flightWindow(flight, from, to) {
  const day = instant(`${flight.date}T00:00`, from.zone);
  const dep = hasTime(flight.dep) ? instant(flight.dep, from.zone) : NaN;
  const arr = hasTime(flight.arr) ? instant(flight.arr, to.zone) : NaN;
  if (Number.isNaN(dep)) return { start: day, end: instant(`${addDays(flight.date, 2)}T00:00`, from.zone), timed: false };
  const planned = arr > dep ? arr : dep + (distanceKm(from, to) / 750 + 0.7) * HOUR;
  return { start: dep - HOUR / 2, dep, arr: planned, end: planned + 8 * HOUR, timed: true };
}

/** adsb.lol's answer → { state, position, left }, or null when the plane isn't on this route. */
export function readPosition(answer, from, to, now) {
  for (const a of Array.isArray(answer?.ac) ? answer.ac : []) {
    const at = { lat: a?.lat, lon: a?.lon };
    if (!Number.isFinite(at.lat) || !Number.isFinite(at.lon)) continue;
    const [gone, togo, whole] = [distanceKm(from, at), distanceKm(at, to), distanceKm(from, to)];
    if (a.alt_baro === 'ground') {
      if (togo < 15) return { state: 'landed', position: null, left: 0 };
      continue;
    }
    // The same callsign on another leg is somewhere else.
    if (gone + togo > whole * 1.5 + 300) continue;
    const track = Number.isFinite(a.track) ? a.track : undefined;
    const left = a.gs > 100 ? togo / (a.gs * 1.852) * HOUR + APPROACH_MS : 0;
    return { state: 'in_air', position: { ...at, track }, left, at: now };
  }
  return null;
}

async function getJson(api, credential, url) {
  const res = await api.proxy.fetch(credential, url, { responseType: 'text' });
  if (res?.status === 404 && !res.proxyError) return null;
  if (!res?.ok) throw new Error(res?.proxyError || `HTTP ${res?.status}`);
  return JSON.parse(res.body);
}

/** { route?, live?, error? }: error is 'no_position' or 'service'. */
export async function lookUp(api, flight, now = Date.now()) {
  let from = airport(flight.from);
  let to = airport(flight.to);
  if (from && to) {
    const w = flightWindow(flight, from, to);
    if (now < w.start || now > w.end) return {};
  }
  const out = {};
  try {
    const name = `${flight.code}${flight.number}`;
    const known = (await getJson(api, 'adsbdb', `https://api.adsbdb.com/v0/callsign/${name}`))?.response?.flightroute;
    if (!from || !to) {
      from = airport(known?.origin?.iata_code);
      to = airport(known?.destination?.iata_code);
      if (!from || !to) return {};
      out.route = { from: from.code, to: to.code };
    }
    const w = flightWindow(flight, from, to);
    if (now < w.start || now > w.end) return out;
    const callsign = /^[A-Z]{3}[A-Z0-9]{1,5}$/.test(known?.callsign_icao ?? '') ? known.callsign_icao : '';
    const live = callsign ? readPosition(await getJson(api, 'adsblol', `https://api.adsb.lol/v2/callsign/${callsign}`), from, to, now) : null;
    if (live) out.live = live;
    else if (w.timed && now > w.dep + HOUR / 2 && now < w.arr) out.error = 'no_position';
  } catch (err) {
    api.log.warn('flights: lookup failed', err);
    out.error = 'service';
  }
  return out;
}
