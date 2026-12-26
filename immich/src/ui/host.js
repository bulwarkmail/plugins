// The api object for UI code. In the background instance activate() sets it;
// in a slot iframe it is the host module `@plugin-host`, and while a part is
// drawn for one mail account (PerLogin) that account's own (startLogin).

import { ownApi } from '../lib/login.js';

let current = null;
let own = null;

export function setApi(api) {
  current = api;
  own = null;
}

export function getApi() {
  if (own) return own;
  if (current) return current;
  // eslint-disable-next-line no-undef -- provided by the sandbox (CommonJS bundle)
  current = require('@plugin-host');
  return current;
}

/** From here on getApi() is that of the active account, or of the one `login` names. */
export function startLogin(login) {
  own = null;
  own = ownApi(getApi(), login);
  return own;
}

export function t(key, vars) {
  return getApi().i18n.t(key, vars);
}

export function hostOf(url) {
  try { return new URL(url).host; } catch { return String(url || ''); }
}

/** A date in the user's language and zone; with `localTime` as the clock in `iso` says, whatever the zone. */
export function formatDate(iso, { localTime = false } = {}) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    return d.toLocaleDateString(getApi().i18n.getLocale(), { year: 'numeric', month: 'short', day: 'numeric', ...(localTime ? { timeZone: 'UTC' } : {}) });
  } catch {
    return d.toISOString().slice(0, 10);
  }
}
