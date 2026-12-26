// Papra for Bulwark: attach documents from Papra to the message you are
// writing, and save attachments and whole messages to Papra. Every request
// goes through the webmail's proxy with the user's "personal" credential,
// so the API key never reaches the plugin.

import { createElement as h } from 'react';
import { createBackground } from './lib/background.js';
import { noteLogin } from './lib/login.js';
import { setApi } from './ui/host.js';
import { PerLogin } from './ui/PerLogin.jsx';
import { Picker } from './ui/Picker.jsx';
import { SaveDialog } from './ui/SaveDialog.jsx';
import { Settings } from './ui/Settings.jsx';

let background = null;

export async function activate(api) {
  setApi(api);
  await noteLogin(api);
  background = createBackground(api);
  await background.start();
  api.i18n.onLocaleChange(() => { void background.registerUi(); });
}

// Hooks answer at once; the work runs on (the host gives up on slow hooks).
export const hooks = {
  onAction(event) {
    if (background) void Promise.resolve(background.onAction(event)).catch(() => {});
  },
  onAccountSwitch() {
    if (background) void background.accountSwitched().catch(() => {});
  },
  // Disconnect in Settings: the key stays in Papra; the plugin says so.
  onDisconnect(event) {
    background?.onDisconnect(event);
  },
};

function DialogView(props) {
  if (props.view === 'save') return h(SaveDialog, props);
  return h(Picker, { composerId: props.composerId, base: props.base, onClose: (attached) => props.onResult?.({ attached }) });
}

function Dialog(props) {
  return h(PerLogin, { login: props.login, onClose: () => props.onResult?.(null), render: () => h(DialogView, props) });
}

export const slots = {
  // The picker draws its list at once (remembered documents or placeholder lines), so it doesn't grow.
  'plugin-dialog': { component: Dialog, placeholderHeight: 420 },
  // Offered while there is something to set: Connect, or the organization when there are several.
  'settings-section': { component: () => h(PerLogin, { render: () => h(Settings) }), placeholderHeight: 64 },
};
