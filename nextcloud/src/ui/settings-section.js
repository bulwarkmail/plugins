// The plugin's section in Settings: connect, see which Nextcloud account is
// used, switch to another one, disconnect.

import { createElement as h } from 'react';
import { ConnectionSettings, useConnection } from './connection-ui.js';
import { PerLogin } from './per-login.js';

export function SettingsSection() {
  return h(PerLogin, { render: (api) => h(Connection, { api }) });
}

function Connection({ api }) {
  const connection = useConnection(api);
  return h(ConnectionSettings, { api, connection });
}
