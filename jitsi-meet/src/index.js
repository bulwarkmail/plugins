/**
 * Jitsi Meet: "Add Jitsi meeting" and "Join as moderator" in the event form.
 *
 * The buttons are declared as data (api.ui.setActions on
 * calendar-event-actions) and drawn by the form, on phones too. A click
 * arrives as onAction; "Add" answers { virtualLocation } with a room link
 * the /api/jitsi sidecar made, which the form puts into its meeting link
 * field.
 */

import { SURFACE, eventActions, onEventAction } from './lib/actions.js';

let pluginApi = null;

function register(api) {
  Promise.resolve(api.ui.setActions(SURFACE, eventActions((key) => api.i18n.t(key))))
    .catch((err) => api.log.warn('could not add the event form buttons', err));
}

export const hooks = {
  async onAction({ surface, actionId, context } = {}) {
    if (!pluginApi || surface !== SURFACE) return undefined;
    return onEventAction(pluginApi, actionId, context?.eventData ?? {});
  },
};

export function activate(api) {
  pluginApi = api;
  register(api);
  api.i18n.onLocaleChange(() => register(api));
}
