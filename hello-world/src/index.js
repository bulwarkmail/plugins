/**
 * Hello World: the smallest Bulwark Mail plugin. No UI of its own; it
 * greets once in the plugin log and writes what happens there. A plugin
 * says nothing on screen when it starts: a toast nobody asked for covers
 * the app.
 *
 *   activate()  runs once in the plugin's hidden background frame.
 *   hooks       handlers the host calls there; each needs its permission in
 *               manifest.json (onEmailOpen needs email:read).
 *
 * The api crosses a frame boundary, so most of it returns promises.
 * Strings people see come from `locales` in manifest.json (api.i18n.t).
 * For anything on screen, start from the plugin template: it shows the
 * parts the host draws for you.
 */

const api = require('@plugin-host');

export async function activate() {
  const count = ((await api.storage.get('activationCount')) || 0) + 1;
  await api.storage.set('activationCount', count);
  if (count === 1) api.log.info(api.i18n.t('welcome'));
  api.log.info(`activated (${count} times so far)`);
}

export const hooks = {
  onAppReady() {
    api.log.info('app ready');
  },
  onEmailOpen(email) {
    api.log.info(`opened "${email?.subject ?? ''}"`);
  },
  onNewEmailReceived(email) {
    api.log.info(`new mail "${email?.subject ?? ''}"`);
  },
  // Before the user removes the plugin. The host deletes the plugin's
  // storage itself; remove here only what the plugin put elsewhere.
  onUninstall({ reason }) {
    api.log.info(`removed by the ${reason}`);
  },
};
