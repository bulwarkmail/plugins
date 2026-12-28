// The flight card, in a popover beside the notice (a sheet on a phone).
import * as React from 'react';
import host from '@plugin-host';
import { Divider, Stack, Tabs, Text } from '@plugin-host/ui';
import { lookUp } from '../lib/live.js';
import { formatDuration } from '../lib/time.js';
import { flightView, formatWhen } from '../lib/view.js';
import { FlightMap, PLANE } from './map.js';

const h = React.createElement;
const t = (key, vars) => host.i18n.t(key, vars);
const COLORS = { in_air: 'var(--color-info)', landed: 'var(--color-success)' };
const FIVE_MIN = 5 * 60_000;

/** Two columns, the second one at the end of the line. */
function Pair({ start, end, middle }) {
  return h('div', { style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 } },
    h('div', { style: { minWidth: 0, flex: '1 1 0' } }, start),
    middle,
    h('div', { style: { minWidth: 0, flex: '1 1 0', textAlign: 'end' } }, end));
}

function Place({ place }) {
  return h(React.Fragment, null,
    h(Text, null, place.city),
    h('div', { style: { fontSize: '1.625rem', lineHeight: 1.15, fontWeight: 700 } }, place.code),
    place.terminal ? h(Text, { tone: 'muted' }, t('card.terminal', { name: place.terminal })) : null);
}

function When({ label, place }) {
  return h(React.Fragment, null,
    h(Text, { tone: 'muted' }, label),
    h(Text, { weight: 'medium' }, formatWhen(host.i18n, place.time)));
}

function Fact({ label, value }) {
  return h(Pair, { start: h(Text, { tone: 'muted' }, label), end: h(Text, null, value) });
}

function Flight({ flight }) {
  const [answer, setAnswer] = React.useState(null);
  React.useEffect(() => {
    let gone = false;
    setAnswer(null);
    void lookUp(host, flight).then((a) => { if (!gone) setAnswer(a); });
    return () => { gone = true; };
  }, [flight]);

  const locale = host.i18n.getLocale();
  const view = flightView(flight, answer?.route);
  const { from, to } = view;
  const live = answer?.live;
  const facts = [
    view.duration ? [t('card.duration'), formatDuration(view.duration, locale)] : null,
    live?.left ? [t('card.left'), `≈ ${formatDuration(Math.max(1, Math.round(live.left / FIVE_MIN)) * FIVE_MIN, locale)}`] : null,
  ].filter(Boolean);

  return h('div', null,
    view.hasRoute ? h(FlightMap, {
      from, to, locale, position: live?.position ?? null, progress: live?.state === 'landed' ? 1 : 0,
      label: t('notice.route', { from: from.city, to: to.city }),
    }) : null,
    h('div', { style: { padding: 12 } }, h(Stack, { gap: 2 },
      h(Pair, {
        start: h(React.Fragment, null,
          h('div', { style: { fontSize: '1rem', fontWeight: 600 } }, view.airline || view.name),
          view.airline ? h(Text, { tone: 'muted' }, view.name) : null),
        end: live ? h('div', { role: 'status' },
          h(Text, { tone: 'muted' }, t('card.status')),
          h('div', { style: { color: COLORS[live.state], fontWeight: 500 } }, t(`state.${live.state}`))) : null,
      }),
      view.hasRoute ? h(React.Fragment, null, h(Divider), h(Pair, {
        start: h(Place, { place: from }), end: h(Place, { place: to }),
        middle: h('svg', { viewBox: '0 0 24 24', width: 22, height: 22, 'aria-hidden': true, style: { flexShrink: 0, alignSelf: 'center', transform: `rotate(${document.dir === 'rtl' ? -90 : 90}deg)` } },
          h('path', { d: PLANE, fill: 'var(--color-muted-foreground)' })),
      })) : null,
      h(Divider),
      h(Pair, {
        start: h(When, { label: t('card.departing'), place: from }),
        end: to.time ? h(When, { label: t('card.arriving'), place: to }) : null,
      }),
      facts.map(([label, value]) => h(React.Fragment, { key: label }, h(Divider), h(Fact, { label, value }))),
      answer?.error ? h('div', { role: 'status' }, h(Text, { tone: 'muted' }, t(`error.${answer.error}`))) : null)));
}

export function FlightCard({ flights }) {
  const [shown, setShown] = React.useState('0');
  if (!Array.isArray(flights) || !flights.length) return null;
  const flight = flights[Number(shown)] ?? flights[0];
  return h('div', null,
    flights.length > 1 ? h(Tabs, {
      label: t('notice.several'), value: shown, onChange: setShown,
      tabs: flights.map((f, i) => ({ id: String(i), label: `${f.code}${f.number}` })),
    }) : null,
    h(Flight, { key: shown, flight }));
}
