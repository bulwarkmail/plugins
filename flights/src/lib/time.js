// Flight times are wall-clock times at an airport ("2027-01-01T20:55").

const DAY = 86_400_000;
const WALL = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/;

/** A wall-clock time as if it were UTC: for sums and for formatting with timeZone 'UTC'. */
export function wallMs(wall) {
  const m = WALL.exec(wall ?? '');
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0)) : NaN;
}

export const toWall = (ms) => new Date(ms).toISOString().slice(0, 16);
export const dayOf = (wall) => String(wall ?? '').slice(0, 10);
export const addDays = (day, n) => toWall(wallMs(day) + n * DAY).slice(0, 10);
export const hasTime = (wall) => /T\d{2}:\d{2}/.test(wall ?? '');

/** What a clock in `zone` shows at an instant, as wallMs. */
function clockAt(ms, zone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(ms).map((p) => [p.type, p.value]));
  return Date.UTC(+parts.year, parts.month - 1, +parts.day, +parts.hour, +parts.minute);
}

/** The instant (ms) of a wall-clock time in a zone; NaN when it can't be told. */
export function instant(wall, zone) {
  const target = wallMs(wall);
  if (Number.isNaN(target) || !zone || !hasTime(wall)) return NaN;
  try {
    let ms = target;
    for (let i = 0; i < 2; i++) ms += target - clockAt(ms, zone);
    return ms;
  } catch {
    return NaN;
  }
}

/** The day a flight lands: the first one on which `time` comes after the departure. */
export function arrivalWall(dep, depZone, time, arrZone) {
  const start = instant(dep, depZone);
  if (Number.isNaN(start)) return `${dayOf(dep)}T${time}`;
  for (const days of [-1, 0, 1, 2]) {
    const wall = `${addDays(dayOf(dep), days)}T${time}`;
    if (instant(wall, arrZone) > start) return wall;
  }
  return `${dayOf(dep)}T${time}`;
}

/** "1 hr 25 min" in the user's language. */
export function formatDuration(ms, locale) {
  const minutes = Math.round(ms / 60_000);
  if (!(minutes > 0)) return '';
  const unit = (value, name) => new Intl.NumberFormat(locale || 'en', { style: 'unit', unit: name, unitDisplay: 'short' }).format(value);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? unit(h, 'hour') : '', m || !h ? unit(m, 'minute') : ''].filter(Boolean).join(' ');
}
