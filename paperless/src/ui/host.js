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

export function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    return d.toLocaleDateString(getApi().i18n.getLocale(), { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

export function hostOf(url) {
  try { return new URL(url).host; } catch { return String(url || ''); }
}
