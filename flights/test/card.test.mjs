import { describe, expect, it } from 'vitest';
import { lookUp } from '../src/lib/live.js';
import { airport } from '../src/lib/airports.js';
import { drawTiles, layOut } from '../src/lib/map.js';
import { readTile } from '../src/lib/vector-tile.js';
import { instant } from '../src/lib/time.js';
import { flightView } from '../src/lib/view.js';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import manifest from '../manifest.json' with { type: 'json' };

const FLIGHT = { code: 'OU', number: '415', airline: 'Croatia Airlines', date: '2027-01-01', from: 'FRA', to: 'ZAG', dep: '2027-01-01T20:55', arr: '2027-01-01T22:20', depTerminal: '1', arrTerminal: '' };
const at = Date.parse('2027-01-01T20:30:00Z');
const ROUTE = { response: { flightroute: { callsign_icao: 'CTN415', origin: { iata_code: 'FRA' }, destination: { iata_code: 'ZAG' } } } };
const plane = (o = {}) => ({ ac: [{ flight: 'CTN415', lat: 48.1, lon: 12, alt_baro: 36000, gs: 430, track: 130, ...o }] });

function services(position, route = ROUTE) {
  const urls = [];
  const api = fakeApi({ id: 'flights', handlers: { 'proxy.fetch': async (id, url) => {
    urls.push(url);
    const body = id === 'adsbdb' ? route : position;
    return body === 429 ? { status: 429, ok: false, headers: {}, body: '' } : proxyResponse(JSON.stringify(body));
  } } });
  return { api, urls };
}

describe('live position', () => {
  it('finds the plane while it flies, sending only the flight number', async () => {
    const { api, urls } = services(plane());
    const { live } = await lookUp(api, FLIGHT, at);
    expect(live).toMatchObject({ state: 'in_air', position: { lat: 48.1, lon: 12, track: 130 } });
    expect(live.left / 60_000).toBeGreaterThan(30);
    expect(live.left / 60_000).toBeLessThan(60);
    expect(urls).toEqual(['https://api.adsbdb.com/v0/callsign/OU415', 'https://api.adsb.lol/v2/callsign/CTN415']);
  });
  it('asks nobody days before or after the flight', async () => {
    const { api, urls } = services(plane());
    expect(await lookUp(api, FLIGHT, at - 3 * 86_400_000)).toEqual({});
    expect(await lookUp(api, FLIGHT, at + 3 * 86_400_000)).toEqual({});
    expect(urls).toEqual([]);
  });
  it('sees a landing', async () => {
    expect((await lookUp(services(plane({ lat: 45.74, lon: 16.06, alt_baro: 'ground', gs: 10 })).api, FLIGHT, at)).live.state).toBe('landed');
  });
  it("doesn't show a plane with that callsign on another route", async () => {
    expect(await lookUp(services(plane({ lat: 38, lon: 23.7 })).api, FLIGHT, at)).toEqual({ error: 'no_position' });
  });
  it('says when the service fails', async () => {
    expect(await lookUp(services(429).api, FLIGHT, at)).toEqual({ error: 'service' });
  });
  it('fills in the airports the mail leaves out', async () => {
    const { api, urls } = services(plane());
    expect(await lookUp(api, { ...FLIGHT, from: '', to: '', dep: '', arr: '' }, at - 5 * 86_400_000)).toEqual({ route: { from: 'FRA', to: 'ZAG' } });
    expect(urls).toHaveLength(1);
  });
});

describe('the card', () => {
  it('reckons the duration across time zones', () => {
    expect(flightView({ ...FLIGHT, from: 'FRA', to: 'JFK', dep: '2027-03-12T10:55', arr: '2027-03-12T13:45' }).duration).toBe((8 * 60 + 50 - 60) * 60_000 + 60 * 60_000);
  });
  it('knows daylight saving time', () => {
    expect(new Date(instant('2027-07-01T12:00', 'Europe/Berlin')).toISOString()).toBe('2027-07-01T10:00:00.000Z');
  });
});

describe('the map', () => {
  const place = (code) => airport(code);
  const draw = (from, to, extra) => layOut({ from: place(from), to: place(to), width: 360, height: 210, ...extra });
  it.each([['FRA', 'ZAG'], ['FRA', 'JFK'], ['LHR', 'SYD'], ['NRT', 'SFO'], ['AKL', 'SCL']])('covers %s to %s with a handful of tiles', (from, to) => {
    const m = draw(from, to);
    for (const e of m.ends) { expect(e.x).toBeGreaterThan(20); expect(e.x).toBeLessThan(340); expect(e.y).toBeGreaterThan(20); expect(e.y).toBeLessThan(190); }
    expect(m.tiles.length).toBeLessThanOrEqual(6);
    for (const t of m.tiles) expect(t.path).toMatch(/^\d\/\d+\/\d+$/);
    expect(Math.min(...m.tiles.map((t) => t.x))).toBeLessThanOrEqual(0);
    expect(Math.max(...m.tiles.map((t) => t.x + t.size))).toBeGreaterThanOrEqual(360);
  });
  it('crosses the date line the short way, plane included', () => {
    const m = draw('NRT', 'SFO', { position: { lat: 48, lon: -170, track: 80 } });
    expect(m.ends[1].x).toBeGreaterThan(m.ends[0].x);
    expect(m.plane.x).toBeGreaterThan(m.ends[0].x);
    expect(m.plane.x).toBeLessThan(m.ends[1].x);
  });
});

describe('vector tiles', () => {
  // A tile by hand: protobuf fields as [number, bytes | varint].
  const pb = (...fields) => fields.flatMap(([n, v]) => (typeof v === 'number' ? [n << 3, ...varint(v)] : [(n << 3) | 2, ...varint(v.length), ...v]));
  const varint = (v) => (v < 128 ? [v] : [(v & 127) | 128, ...varint(v >> 7)]);
  /** The number 2 as a double, as OpenFreeMap writes ranks and border levels. */
  const RANK = [25, 0, 0, 0, 0, 0, 0, 0, 64];
  const str = (s) => [...new TextEncoder().encode(s)];
  const zig = (v) => (v < 0 ? -v * 2 - 1 : v * 2);
  const layer = (name, tags, keys, values, commands) => [3, pb([1, str(name)], [2, pb([2, tags], [4, commands.flatMap(varint)])], ...keys.map((k) => [3, str(k)]), ...values.map((v) => [4, v === RANK ? RANK : pb(v)]), [5, 4096])];
  const bytes = new Uint8Array(pb(
    layer('water', [], [], [], [9, zig(0), zig(0), 18, zig(4096), zig(0), zig(-4096), zig(4096), 15]),
    layer('place', [0, 0, 1, 1, 2, 2, 3, 3], ['class', 'name:de', 'name', 'rank'], [[1, str('city')], [1, str('Wien')], [1, str('Vienna')], RANK], [9, zig(2048), zig(1024)]),
    layer('park', [], [], [], [9, 0, 0]),
  ));
  it('reads the layers asked for', () => {
    const tile = readTile(bytes, ['water', 'place']);
    expect(Object.keys(tile)).toEqual(['water', 'place']);
    expect(tile.water.features[0].lines).toEqual([[[0, 0], [4096, 0], [0, 4096]]]);
    expect(tile.place.features[0]).toEqual({ properties: { class: 'city', 'name:de': 'Wien', name: 'Vienna', rank: 2 }, lines: [[[2048, 1024]]] });
  });
  it('names places in the user\'s language', () => {
    const map = { width: 300, height: 300, points: [[10, 290], [20, 290]], ends: [], plane: { x: 10, y: 290 }, tiles: [{ path: '0/0/0', x: 0, y: 0, size: 300 }] };
    const drawn = (locale) => drawTiles(map, { '0/0/0': readTile(bytes, ['water', 'place']) }, locale);
    expect(drawn('de').names).toMatchObject([{ kind: 'city', text: 'Wien', x: 150, y: 75 }]);
    expect(drawn('fr').names[0].text).toBe('Vienna');
    expect(drawn('de').water).toEqual(['M0.0 0.0L300.0 0.0L0.0 300.0Z']);
  });
});

it('every language has every text with the same placeholders', () => {
  const holes = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
  expect(Object.keys(manifest.locales)).toHaveLength(27);
  for (const [locale, table] of Object.entries(manifest.locales)) {
    for (const [key, text] of Object.entries(manifest.locales.en)) expect(holes(table[key] ?? 'missing {x}'), `${locale} ${key}`).toBe(holes(text));
  }
});
