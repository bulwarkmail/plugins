import * as React from 'react';
import host from '@plugin-host';
import { drawTiles, layOut } from '../lib/map.js';
import { readTile } from '../lib/vector-tile.js';

const h = React.createElement;
const WIDTH = 360;
const HEIGHT = 210;
const TILES = 'https://tiles.openfreemap.org';
export const PLANE = 'M12 2c1.1 0 2 .9 2 2v5l8 5v2.5l-8-2.5v5l2 1.5V22l-4-1-4 1v-1.5L10 19v-5l-8 2.5V14l8-5V4c0-1.1.9-2 2-2z';
const STYLE = `.flight-map{--land:#f0f2ec;--water:#bcdcee;--border:#c3cabd;--country:#8b9385;--city:#59605a}
.dark .flight-map{--land:#2b302d;--water:#152935;--border:#505954;--country:#87918b;--city:#bcc4bf}`;
const halo = (color) => ({ paintOrder: 'stroke', stroke: color, strokeWidth: 3, strokeLinejoin: 'round' });

const get = async (url) => {
  const load = async () => {
    const res = await host.http.fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  };
  return load().catch(() => new Promise((r) => { setTimeout(r, 1000); }).then(load));
};

/** The tiles' layers by path, or null until they are there. Without them the route stands on plain land. */
function useTiles(tiles) {
  const [loaded, setLoaded] = React.useState(null);
  const wanted = [...new Set(tiles.map((t) => t.path))].join(' ');
  React.useEffect(() => {
    let gone = false;
    (async () => {
      // The address changes with each week's data; the browser keeps the tiles.
      const template = JSON.parse((await get(`${TILES}/planet`)).bodyText).tiles[0];
      const entries = await Promise.all(wanted.split(' ').map(async (path) => {
        const [z, x, y] = path.split('/');
        const { bodyBytes } = await get(template.replace('{z}', z).replace('{x}', x).replace('{y}', y));
        return [path, readTile(bodyBytes, ['water', 'boundary', 'place'])];
      }));
      if (!gone) setLoaded(Object.fromEntries(entries));
    })().catch((err) => host.log.warn('flights: could not load the map', err));
    return () => { gone = true; };
  }, [wanted]);
  return loaded;
}

function Credit({ url, children }) {
  return h('a', { href: url, onClick: (e) => { e.preventDefault(); void host.ui.openExternalUrl(url); }, style: { color: 'inherit', textDecoration: 'none' } }, children);
}

export function FlightMap({ from, to, position, progress, label, locale }) {
  const map = React.useMemo(() => layOut({ from, to, width: WIDTH, height: HEIGHT, position, progress }), [from.code, to.code, position, progress]);
  const loaded = useTiles(map.tiles);
  const drawn = React.useMemo(() => (loaded ? drawTiles(map, loaded, locale) : null), [map, loaded, locale]);
  const name = (n) => h('text', {
    key: `${n.kind}${n.text}`, x: n.lx, y: n.ly, textAnchor: n.anchor, dominantBaseline: 'central',
    fontSize: 11, fill: `var(--${n.kind})`, fontWeight: n.kind === 'country' ? 600 : 400, style: halo('var(--land)'),
  }, n.text);
  return h('div', { className: 'flight-map', dir: 'ltr', style: { position: 'relative', aspectRatio: `${WIDTH} / ${HEIGHT}`, overflow: 'hidden', background: 'var(--land)' } },
    h('style', null, STYLE),
    h('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: 'img', 'aria-label': label, style: { position: 'absolute', inset: 0, width: '100%', height: '100%' } },
      drawn ? h(React.Fragment, null,
        drawn.water.map((d, i) => h('path', { key: `w${i}`, d, fill: 'var(--water)', fillRule: 'evenodd' })),
        h('path', { d: drawn.borders, fill: 'none', stroke: 'var(--border)', strokeWidth: 1, strokeLinejoin: 'round' }),
        drawn.names.map((n) => (n.kind === 'city' ? h('circle', { key: `dot${n.text}`, cx: n.x, cy: n.y, r: 1.8, fill: 'var(--city)' }) : null)),
        drawn.names.map(name)) : null,
      h('path', { d: map.route, fill: 'none', stroke: 'var(--color-primary)', strokeWidth: 2.5, strokeLinecap: 'round' }),
      map.ends.map((e) => h('g', { key: e.code },
        h('circle', { cx: e.x, cy: e.y, r: 4.5, fill: 'var(--land)', stroke: 'var(--color-primary)', strokeWidth: 2.5 }),
        h('text', { x: e.lx, y: e.ly, textAnchor: e.anchor, dominantBaseline: 'central', fontSize: 14, fontWeight: 700, fill: 'var(--color-foreground)', style: halo('var(--land)') }, e.code))),
      h('path', {
        d: PLANE, transform: `translate(${map.plane.x} ${map.plane.y}) rotate(${map.plane.angle}) scale(1.15) translate(-12 -12)`,
        fill: 'var(--color-foreground)', stroke: 'var(--land)', strokeWidth: 3, strokeLinejoin: 'round', style: { paintOrder: 'stroke' },
      })),
    h('div', { style: { position: 'absolute', right: 6, bottom: 2, display: 'flex', gap: 6, fontSize: 9, lineHeight: '13px', color: 'var(--city)' } },
      h(Credit, { url: 'https://openfreemap.org' }, 'OpenFreeMap'),
      h(Credit, { url: 'https://www.openmaptiles.org/' }, '© OpenMapTiles'),
      h(Credit, { url: 'https://www.openstreetmap.org/copyright' }, '© OpenStreetMap'),
      position ? h(Credit, { url: 'https://www.adsb.lol/' }, 'adsb.lol') : null));
}
