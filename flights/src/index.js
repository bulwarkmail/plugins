// Flights: finds the flights a message is about and shows each on a card
// with a map, the times and, while it flies, where the plane is.

import host from '@plugin-host';
import { detectFlights } from './lib/detect.js';
import { flightNotice } from './lib/view.js';
import { FlightCard } from './ui/card.js';

/** Flights of the messages the reader showed, by account and message id. */
const shown = new Map();
const keyOf = (id, accountId) => `${accountId ?? ''}/${id}`;

function flightsIn(email) {
  try {
    return detectFlights(email);
  } catch (err) {
    host.log.warn('flights: could not read the message', err);
    return [];
  }
}

export default {
  slots: { 'plugin-dialog': { component: FlightCard } },
  hooks: {
    onReaderNotices(_notices, { email } = {}) {
      if (!email?.id) return [];
      const flights = flightsIn(email);
      if (!flights.length) return [];
      shown.set(keyOf(email.id, email.accountId), flights);
      if (shown.size > 100) shown.delete(shown.keys().next().value);
      return [flightNotice(host.i18n, flights)];
    },
    async onAction({ surface, actionId, context } = {}) {
      if (surface !== 'reader-notices' || actionId !== 'show') return;
      // The notice of a message seen before outlives this frame.
      const flights = shown.get(keyOf(context.emailId, context.accountId)) ?? shown.get(keyOf(context.emailId))
        ?? flightsIn(await host.email.get(context.emailId, context.accountId));
      if (!flights.length) return;
      await host.ui.openDialog({ title: host.i18n.t('plugin.name'), slot: 'plugin-dialog', extraProps: { flights }, width: 320, anchor: 'trigger' });
    },
  },
};
