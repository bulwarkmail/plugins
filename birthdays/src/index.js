// Birthday reminders for Bulwark Mail.
//
// The logic lives in plain modules under ./lib (unit-tested without the
// host); this file only wires it to the plugin api. Everything runs in the
// background frame: the sidebar section is rows the host draws
// (api.ui.setSidebarSection), so the plugin has no frame of its own.

const api = require('@plugin-host');

import { createBackground } from './lib/background.js';

const background = createBackground(api);

export const hooks = background.hooks;

export function activate() {
  background.activate();
}
