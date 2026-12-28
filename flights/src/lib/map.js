// The flat map behind a route: which OpenFreeMap vector tiles it needs, and
// their water, borders and place names in the picture's pixels.
import { greatCircle } from './geo.js';

/** The width a tile has at least: the smaller, the more of them to load. */
const TILE = 280;
const MAX_ZOOM = 6;
const MAX_CITIES = 9;
const MAX_COUNTRIES = 8;
const RAD = Math.PI / 180;

/** Web Mercator, the whole world 0 to 1; x runs on past 1 like lon past 180. */
const project = (lon, lat) => [lon / 360 + 0.5, 0.5 - Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, lat)) * RAD / 2)) / (2 * Math.PI)];

/**
 * { tiles: [{ key, path, x, y, size }], route, ends, plane } for a picture of
 * width x height. `position` is the aircraft's { lat, lon, track }, or null:
 * then the plane stands at `progress` (0 or 1) of the route.
 */
export function layOut({ from, to, width, height, position = null, progress = 0 }) {
  const world = greatCircle(from, to).map(([lon, lat]) => project(lon, lat));
  const xs = world.map((p) => p[0]);
  const ys = world.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // Pixels of the whole world.
  const scale = Math.min((width - 90) / Math.max(x1 - x0, 1e-6), (height - 80) / Math.max(y1 - y0, 1e-6), TILE * 2 ** (MAX_ZOOM + 1));
  const left = (x0 + x1) / 2 * scale - width / 2;
  const top = (y0 + y1) / 2 * scale - height / 2;
  const toPixels = ([x, y]) => [x * scale - left, y * scale - top];
  const points = world.map(toPixels);

  const zoom = Math.max(0, Math.min(MAX_ZOOM, Math.floor(Math.log2(scale / TILE))));
  const count = 2 ** zoom;
  const size = scale / count;
  const tiles = [];
  for (let ty = Math.max(0, Math.floor(top / size)); ty < count && ty * size < top + height; ty++) {
    for (let tx = Math.floor(left / size); tx * size < left + width; tx++) {
      const wrapped = ((tx % count) + count) % count;
      tiles.push({ key: `${tx}/${ty}`, path: `${zoom}/${wrapped}/${ty}`, x: tx * size - left, y: ty * size - top, size });
    }
  }

  const heading = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD + 90;
  const last = points.length - 1;
  let plane = progress >= 1
    ? { x: points[last][0], y: points[last][1], angle: heading(points[last - 1], points[last]) }
    : { x: points[0][0], y: points[0][1], angle: heading(points[0], points[1]) };
  if (position) {
    const [x, y] = project(position.lon, position.lat);
    const middle = (x0 + x1) / 2;
    const [px, py] = toPixels([x + Math.round(middle - x), y]);
    plane = { x: px, y: py, angle: Number.isFinite(position.track) ? position.track : plane.angle };
  }
  const label = ([x, y], other, code) => {
    // Away from the route, and inside the picture.
    const side = x === other[0] ? 1 : Math.sign(x - other[0]);
    const room = side > 0 ? width - x : x;
    return room > 46 ? { x, y, code, lx: x + side * 14, ly: y, anchor: side > 0 ? 'start' : 'end' } : { x, y, code, lx: x, ly: y + (y < other[1] ? -18 : 18), anchor: 'middle' };
  };
  return {
    tiles, plane, points, width, height,
    route: points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(''),
    ends: [label(points[0], points[last], from.code), label(points[last], points[0], to.code)],
  };
}

const nameIn = (p, locale) => {
  const own = { 'zh-TW': 'name:zh-Hant', zh: 'name:zh-Hans', nb: 'name:no' }[locale] ?? `name:${locale.split('-')[0]}`;
  return p[own] || p[`name:${locale.split('-')[0]}`] || p['name:latin'] || p.name || '';
};

/**
 * What the tiles add to a layout: { water: [path], borders } and the
 * place names there is room for. `loaded` maps a tile's path to its layers.
 */
export function drawTiles(map, loaded, locale) {
  const { width, height, points } = map;
  // Tiles overlap a little, so each piece of water is a path of its own.
  const water = [];
  let borders = '';
  const places = [];
  for (const tile of map.tiles) {
    const layers = loaded[tile.path];
    if (!layers) continue;
    const pixels = (extent) => ([x, y]) => [tile.x + x / extent * tile.size, tile.y + y / extent * tile.size];
    const path = (line, at, close) => {
      let d = '', px = 0, py = 0, n = 0;
      for (const [i, point] of line.entries()) {
        const [x, y] = at(point);
        // Less than a pixel can't be seen.
        if (n && i < line.length - 1 && Math.abs(x - px) + Math.abs(y - py) < 0.9) continue;
        d += `${n ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
        px = x; py = y; n++;
      }
      return n > (close ? 2 : 1) ? d + (close ? 'Z' : '') : '';
    };
    for (const f of layers.water?.features ?? []) {
      const at = pixels(layers.water.extent);
      const d = f.lines.map((line) => path(line, at, true)).join('');
      if (d) water.push(d);
    }
    for (const f of layers.boundary?.features ?? []) {
      if (f.properties.admin_level !== 2 || f.properties.maritime) continue;
      const at = pixels(layers.boundary.extent);
      for (const line of f.lines) borders += path(line, at, false);
    }
    for (const f of layers.place?.features ?? []) {
      const kind = f.properties.class;
      const text = (kind === 'city' || kind === 'country') && nameIn(f.properties, locale);
      if (!text || !f.lines[0]) continue;
      const [x, y] = pixels(layers.place.extent)(f.lines[0][0]);
      if (x > 0 && x < width && y > 0 && y < height) places.push({ kind, text, x, y, rank: f.properties.rank ?? 99 });
    }
  }

  // The route and its ends come first; then countries and cities by rank, with room around each.
  const boxes = points.map(([x, y]) => ({ left: x - 4, right: x + 4, top: y - 4, bottom: y + 4 }));
  const boxAt = (x, y, text, size, anchor) => {
    const w = [...text].reduce((sum, c) => sum + (c.codePointAt(0) > 0x2e80 ? 1 : 0.58), 0) * size;
    const left = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
    return { left, right: left + w, top: y - size * 0.6, bottom: y + size * 0.6 };
  };
  for (const e of map.ends) boxes.push(boxAt(e.lx, e.ly, e.code, 14, e.anchor));
  boxes.push({ left: map.plane.x - 14, right: map.plane.x + 14, top: map.plane.y - 14, bottom: map.plane.y + 14 });
  // The credits at the bottom.
  boxes.push({ left: 0, right: width, top: height - 16, bottom: height });
  const free = (b, room) => b.left > 4 && b.right < width - 4 && b.top > 4
    && !boxes.some((o) => b.left - room < o.right && b.right + room > o.left && b.top - room < o.bottom && b.bottom + room > o.top);
  const names = [];
  const seen = new Set();
  const count = { city: 0, country: 0 };
  places.sort((a, b) => a.rank - b.rank || a.text.localeCompare(b.text));
  for (const kind of ['country', 'city']) {
    for (const p of places) {
      if (p.kind !== kind || seen.has(p.text) || count[kind] >= (kind === 'city' ? MAX_CITIES : MAX_COUNTRIES)) continue;
      const spots = kind === 'country' ? [[p.x, p.y, 'middle']] : [[p.x + 6, p.y, 'start'], [p.x - 6, p.y, 'end']];
      const spot = spots.map(([lx, ly, anchor]) => ({ lx, ly, anchor, b: boxAt(lx, ly, p.text, 11, anchor) })).find((s) => free(s.b, kind === 'city' ? 10 : 4));
      if (!spot) continue;
      boxes.push(spot.b);
      seen.add(p.text);
      count[kind]++;
      names.push({ kind, text: p.text, x: p.x, y: p.y, lx: spot.lx, ly: spot.ly, anchor: spot.anchor });
    }
  }
  return { water, borders, names };
}
