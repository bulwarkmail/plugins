/**
 * Email stats: three counters in the mail sidebar.
 *
 * Everything runs in the background frame. The hooks count, the counts live
 * in plugin storage, and the section is handed to the host as rows
 * (api.ui.setSidebarSection), which draws it like Folders and Tags without
 * a frame and remembers it for the next page load.
 */

import { RESET_ACTION, createCounter, sectionFor } from './lib/stats.js';

let pluginApi = null;
let counter = null;

function show() {
  if (!pluginApi || !counter) return;
  Promise.resolve(pluginApi.ui.setSidebarSection(sectionFor(counter.stats, pluginApi.plugin.settings, pluginApi.i18n)))
    .catch((err) => pluginApi.log.warn('email-stats: could not show the section', err));
}

async function confirmReset(api) {
  const ok = await api.ui.confirm({
    title: api.i18n.t('reset.title'),
    message: api.i18n.t('reset.message'),
    confirmLabel: api.i18n.t('reset.confirm'),
  });
  if (ok) await counter.reset();
}

export const hooks = {
  onEmailOpen() {
    if (pluginApi?.plugin.settings.trackOpens === false) return;
    return counter?.bump('opened');
  },
  onAfterEmailSend() {
    if (pluginApi?.plugin.settings.trackSent === false) return;
    return counter?.bump('sent');
  },
  onNewEmailReceived(email) {
    return counter?.bump('received', email?.id ? `${email.accountId || ''}:${email.id}` : undefined);
  },
  onAccountSwitch() {
    return counter?.switched();
  },
  async onAction({ surface, actionId } = {}) {
    if (surface === 'sidebar-rows' && actionId === RESET_ACTION && pluginApi) await confirmReset(pluginApi);
  },
};

export async function activate(api) {
  pluginApi = api;
  counter = createCounter(api, { onChange: show });
  await counter.load();
  api.storage.onChange('lifetime', ({ value }) => counter.changed(value));
  api.plugin.onSettingsChange(show);
  api.i18n.onLocaleChange(show);
}
