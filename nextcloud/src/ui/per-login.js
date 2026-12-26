// A page or settings row that starts anew when another mail account becomes
// active: nothing on screen, and nothing still running, carries over.

import { Fragment, createElement as h, useEffect, useState } from 'react';
import { getApi } from '../lib/host.js';
import { onOtherLogin, ownApi } from '../lib/login.js';

/** `render(api)` draws the part, with the api of the account it is for. */
export function PerLogin({ render }) {
  const [now, setNow] = useState(() => ({ turn: 0, api: ownApi(getApi()) }));
  useEffect(() => onOtherLogin(now.api, () => setNow({ turn: now.turn + 1, api: ownApi(getApi()) })), [now]);
  return h(Fragment, { key: now.turn }, render(now.api));
}
