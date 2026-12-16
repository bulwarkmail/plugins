/**
 * Jitsi Meet: "Add Jitsi meeting" in the event form and "Join as moderator"
 * in the event's details.
 *
 * The buttons are declared as data (api.ui.setActions on
 * calendar-event-actions and calendar-event-detail) and drawn by the
 * calendar, on phones too; it shows Add only on an event without a meeting
 * link and Join only on one with a link on the Jitsi server. A click arrives
 * as onAction; "Add" answers { virtualLocation } with a room link the
 * /api/jitsi sidecar made, which the form puts into its meeting link field.
 */

import { DETAIL, FORM, SERVER_KEY, detailActions, formActions, onDetailAction, onFormAction } from './lib/actions.js';

let pluginApi = null;
let server = null;

function register(api) {
  const t = (key) => api.i18n.t(key);
  for (const [surface, actions] of [[FORM, formActions(t)], [DETAIL, detailActions(t, server)]]) {
    Promise.resolve(api.ui.setActions(surface, actions))
      .catch((err) => api.log.warn('could not add the event buttons', err));
  }
}

export const hooks = {
  async onAction({ surface, actionId, context } = {}) {
    if (!pluginApi) return undefined;
    if (surface === FORM) return onFormAction(pluginApi, actionId, context?.eventData ?? {});
    if (surface === DETAIL) await onDetailAction(pluginApi, actionId, context?.event ?? {});
    return undefined;
  },
};

export async function activate(api) {
  pluginApi = api;
  api.i18n.onLocaleChange(() => register(api));
  // The server learnt here or in another browser of the account.
  api.storage.onChange(SERVER_KEY, ({ value }) => {
    server = typeof value === 'string' ? value : null;
    register(api);
  });
  try {
    const stored = await api.storage.get(SERVER_KEY);
    server = typeof stored === 'string' ? stored : null;
  } catch {
    server = null;
  }
  register(api);
}
