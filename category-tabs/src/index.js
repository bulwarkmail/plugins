// Inbox category tabs: Primary, Social, Promotions and Updates above the
// inbox, or the user's own tabs, sorted by rules they set.
//
// - src/lib/rules.js: the tabs, their rules, the search filters and the
//   Sieve section (pure).
// - src/lib/background.js: registers the tabs (api.tabs.set), keeps the
//   Sieve section in step with the mode, remembers senders the user moved,
//   and removes what it put on the server when the plugin goes.
// - src/ui/settings.js: the tab editor under the plugin's page in Settings.
//   It only writes plugin storage; the background follows through
//   api.storage.onChange.

import * as React from 'react';
import { createBackground } from './lib/background.js';
import { makeSettings } from './ui/settings.js';

const hostApi = require('@plugin-host');
const background = createBackground(hostApi);
const Settings = makeSettings(React, hostApi);

export default {
  activate: () => background.activate(),
  hooks: background.hooks,
  slots: {
    'settings-section': {
      component: () => React.createElement(Settings),
      order: 60,
    },
  },
};
