// Which mail account a piece of work belongs to.
//
// The webmail answers every call for the account that is active at that
// moment, and a page, a dialog or an upload can outlive a switch to another
// account. The plugin's storage is kept per account, so an id in it says
// which one is active. The background writes it (noteLogin), after a switch
// with the time, which all frames of the plugin hear.

import { switchedError } from './errors.js';

export const LOGIN_KEY = 'login';

/** The calls that read, keep or send something of the active account, or open a dialog about it. */
const ACCOUNT_CALLS = {
  proxy: ['fetch', 'connect', 'accounts', 'disconnect'],
  storage: ['get', 'set', 'remove'],
  email: ['get', 'getRaw', 'getAttachment'],
  jmap: ['uploadBlob'],
  compose: ['open'],
  composer: ['attach'],
  ui: ['openDialog', 'prompt', 'setOfferedSlots'],
};

async function activeLogin(api) {
  try {
    return (await api.storage.get(LOGIN_KEY))?.id ?? null;
  } catch {
    return null;
  }
}

/** For the background, at start and after each switch: names the active account in its storage. */
export async function noteLogin(api, { switched = false } = {}) {
  const known = await activeLogin(api);
  if (known && !switched) return;
  const id = known ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  try {
    await api.storage.set(LOGIN_KEY, { id, at: Date.now() });
  } catch { /* storage full or blocked */ }
}

/**
 * The api for work of the account that is active now, or of the one `login`
 * names (`login` among a dialog's props). While another account is active,
 * the calls above reject with switchedError() and never reach the webmail.
 * A request that went out before a switch still ends for its own account.
 */
export function ownApi(api, login = activeLogin(api)) {
  const mine = Promise.resolve(login);
  const isActive = async () => {
    const [own, active] = await Promise.all([mine, activeLogin(api)]);
    return own === active;
  };
  const own = Object.create(api, { isActive: { value: isActive } });
  for (const [area, names] of Object.entries(ACCOUNT_CALLS)) {
    const calls = {};
    for (const name of names) {
      if (typeof api[area]?.[name] !== 'function') continue;
      calls[name] = {
        value: async (...args) => {
          if (!(await isActive())) throw switchedError();
          if (name !== 'openDialog') return api[area][name](...args);
          const [options] = args;
          const id = await mine;
          return api.ui.openDialog(id === null ? options : { ...options, extraProps: { ...options.extraProps, login: id } });
        },
      };
    }
    if (api[area]) Object.defineProperty(own, area, { value: Object.create(api[area], calls) });
  }
  return own;
}

/** Calls `listener` once, when another account than that of `own` is active. Returns how to stop. */
export function onOtherLogin(own, listener) {
  let live = true;
  const check = async () => {
    if ((await own.isActive()) || !live) return;
    live = false;
    listener();
  };
  const off = own.storage.onChange?.(LOGIN_KEY, () => { void check(); });
  void check();
  return () => {
    live = false;
    if (typeof off === 'function') off();
  };
}
