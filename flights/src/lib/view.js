// What the card and the notice say about a flight.
import { airport } from './airports.js';
import { hasTime, instant, wallMs } from './time.js';

/** Both ends with their places, and how long the flight takes. */
export function flightView(flight, route) {
  const end = (code, time, terminal) => {
    const place = airport(code);
    return { code: place?.code ?? '', city: place?.city ?? '', lat: place?.lat, lon: place?.lon, time, at: instant(time, place?.zone), terminal };
  };
  const from = end(flight.from || route?.from, flight.dep || flight.date, flight.depTerminal);
  const to = end(flight.to || route?.to, flight.arr, flight.arrTerminal);
  return {
    name: `${flight.code}${flight.number}`, airline: flight.airline, from, to,
    duration: to.at > from.at ? to.at - from.at : 0,
    hasRoute: !!from.code && !!to.code && from.code !== to.code,
  };
}

/** "Fri, 1 Jan, 20:55" at the airport, in the user's language and clock. */
export function formatWhen(i18n, wall) {
  const ms = wallMs(wall);
  if (Number.isNaN(ms)) return '';
  return i18n.formatDate(new Date(ms), {
    weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC',
    ...(hasTime(wall) ? { hour: '2-digit', minute: '2-digit', hour12: i18n.hour12 } : {}),
  });
}

/** The reader notice for a message's flights: one, however many there are. */
export function flightNotice(i18n, flights) {
  const t = (key, vars) => i18n.t(key, vars);
  const views = flights.map((f) => flightView(f));
  const line = (v) => {
    const route = v.from.city && v.to.city ? t('notice.route', { from: v.from.city, to: v.to.city }) : '';
    return [route, formatWhen(i18n, v.from.time)].filter(Boolean).join(', ');
  };
  const name = (v) => [v.airline, v.name].filter(Boolean).join(' ');
  const one = views.length === 1;
  return {
    id: 'flights', icon: 'plane',
    title: one ? name(views[0]) : t('notice.several'),
    text: views.map((v) => (one ? line(v) : `${v.name}: ${line(v)}`)).join('\n'),
    actions: [{ id: 'show', label: t(one ? 'notice.show' : 'notice.show_several'), primary: true }],
  };
}

