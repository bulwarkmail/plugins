// Distances and the great circle between two places ({ lat, lon }).
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

export function distanceKm(a, b) {
  const s = Math.sin((b.lat - a.lat) * RAD / 2) ** 2
    + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin((b.lon - a.lon) * RAD / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** The great circle as [lon, lat] points; lon runs on past 180. */
export function greatCircle(a, b, steps = 64) {
  const v = ({ lat, lon }) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)];
  const [p, q] = [v(a), v(b)];
  const angle = Math.acos(Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])));
  if (angle < 1e-6 || Math.PI - angle < 1e-6) return [[a.lon, a.lat], [b.lon, b.lat]];
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const s = Math.sin((1 - i / steps) * angle) / Math.sin(angle);
    const t = Math.sin((i / steps) * angle) / Math.sin(angle);
    const [x, y, z] = [0, 1, 2].map((k) => s * p[k] + t * q[k]);
    let lon = Math.atan2(y, x) * DEG;
    const before = out[out.length - 1]?.[0] ?? a.lon;
    while (lon - before > 180) lon -= 360;
    while (lon - before < -180) lon += 360;
    out.push([lon, Math.atan2(z, Math.hypot(x, y)) * DEG]);
  }
  return out;
}
