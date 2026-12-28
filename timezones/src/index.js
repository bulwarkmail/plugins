// Time zone helper: the user's favourite zones and the zones of people they
// write to, shown where times matter.
//
// Drawn by the host, no frame: the line above a message (a reader notice,
// onReaderNotices), the world clock in the sidebar (rows,
// api.ui.setSidebarSection) and the composer's Options entry (an action).
// Frames drawn with the UI kit where the content needs layout: the event
// form's zones, the row in the message details, the composer dialog and the
// list of people on the settings page.

import { getApi, locale, t, userZone } from './host.js';
import { SWITCHED_KEY, loadAddressZones } from './lib/address-zones.js';
import { clockSection, untilNextMinute } from './lib/clock.js';
import { eventZones, outsideHoursWarning } from './lib/event.js';
import { senderNotice, senderTime } from './lib/sender.js';
import { readSettings } from './lib/settings.js';
import { zoneCity } from './lib/zones.js';
import { ComposeDialog, INSERT_ACTION, OPTIONS_SURFACE, composerActions, openComposeDialog } from './ui/compose-time.jsx';
import { EventZones } from './ui/event-zones.jsx';
import { SenderDetails } from './ui/sender-time.jsx';
import { SettingsSection } from './ui/settings-section.jsx';

const settingsNow = (api) => readSettings(api?.plugin?.settings ?? {}, userZone());

export const slots = {
  'settings-section': { component: SettingsSection, placeholderHeight: 120 },
  'calendar-event-form': { component: EventZones },
  'plugin-dialog': { component: ComposeDialog },
  'email-details-section': {
    component: SenderDetails,
    // One row under "Recipients & routing", where the Sent date is.
    shouldShow: (ctx) => ctx?.category === 'recipients_routing' && !!senderTime(ctx?.email, {}),
  },
};

export const hooks = {
  /** The line above the message: when the sender wrote it, on their clock and on yours. */
  async onReaderNotices(_notices, { email } = {}) {
    const api = getApi();
    if (!api) return [];
    const settings = settingsNow(api);
    const zones = await loadAddressZones(api.storage);
    const info = senderTime(email, { home: settings.home, addressZones: zones, locale: locale() });
    const notice = senderNotice(info, settings.home, t, zoneCity);
    return notice ? [notice] : [];
  },

  /** The Options menu entry: the dialog, which inserts into that composer. */
  onAction({ surface, actionId, context } = {}) {
    const api = getApi();
    if (!api || surface !== OPTIONS_SURFACE || actionId !== INSERT_ACTION) return;
    const composerId = context?.composerId;
    if (typeof composerId !== 'string' || !composerId) return;
    // Not awaited: the host times hooks out, the dialog stays open longer.
    void Promise.resolve(openComposeDialog(api, composerId)).catch(() => {});
  },

  /** Another mail account: the settings page lists its people. */
  onAccountSwitch() {
    void Promise.resolve(getApi()?.storage.set(SWITCHED_KEY, Date.now())).catch(() => {});
  },

  /** Adds "Outside 08:00–20:00 for …" to the event form's warnings. */
  async onCheckEventConflicts(warnings, context) {
    const api = getApi();
    const list = Array.isArray(warnings) ? warnings : [];
    if (!api) return list;
    const settings = settingsNow(api);
    const info = eventZones(context?.event, settings, await loadAddressZones(api.storage));
    const warning = outsideHoursWarning(info, settings, api.i18n.t, locale());
    return warning ? [...list, warning] : list;
  },
};

// ─── World clock ────────────────────────────────────────────

let clockTimer = null;

function showClock(api) {
  clearTimeout(clockTimer);
  const settings = settingsNow(api);
  const now = Date.now();
  Promise.resolve(api.ui.setSidebarSection(clockSection(settings, now, locale(), t)))
    .catch((err) => api.log?.warn?.('world clock: setSidebarSection failed', err));
  // The times change on the minute; nothing to renew while the clock is off.
  if (settings.worldClock) clockTimer = setTimeout(() => showClock(api), untilNextMinute(now));
}

async function registerActions(api) {
  await api.ui.setActions(OPTIONS_SURFACE, composerActions());
}

export function activate(api) {
  const register = () => registerActions(api).catch((err) => api.log?.warn?.('setActions failed', err));
  void register();
  showClock(api);
  api.plugin.onSettingsChange(() => showClock(api));
  api.i18n.onLocaleChange(() => { void register(); showClock(api); });
}

export default { slots, hooks, activate };
