// The plugin's settings in storage: the tabs (`config`) and the moved
// senders (`senderOverrides`). Both are kept with the account, so every
// browser sorts by the same rules. What doesn't fit in the synced storage
// (16 KB per plugin) stays in this browser, under `<key>.local`.

import { normalizeConfig } from './rules.js';

const SYNC = { sync: true };
const localKey = (key) => `${key}.local`;

/** The stored value, null when nothing is stored. */
export async function read(api, key) {
  return (await api.storage.get(localKey(key))) ?? (await api.storage.get(key)) ?? null;
}

export async function save(api, key, value) {
  try {
    await api.storage.set(key, value, SYNC);
  } catch (err) {
    if (!/synced plugin storage is full/i.test(String(err?.message ?? err))) throw err;
    await api.storage.set(localKey(key), value);
    return;
  }
  if ((await api.storage.get(localKey(key))) != null) await api.storage.remove(localKey(key));
}

/** Calls `fn` after every change of `key`, from any tab or browser. */
export function watch(api, key, fn) {
  const stops = [api.storage.onChange(key, fn), api.storage.onChange(localKey(key), fn)];
  return () => { for (const stop of stops) stop?.(); };
}

/** Names the account whose storage this is: `{ id, at }`. Written by the background, so the settings page hears of a switch. */
export const ACCOUNT_KEY = 'account';

export async function accountId(api) {
  return (await api.storage.get(ACCOUNT_KEY))?.id ?? null;
}

/** For the background, at start and after each switch. */
export async function noteAccount(api, { switched = false } = {}) {
  const known = await accountId(api);
  if (known && !switched) return;
  await api.storage.set(ACCOUNT_KEY, { id: known ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`, at: Date.now() });
}

/** The account's tabs and mode, null when none were saved yet. */
export async function savedConfig(api) {
  const stored = await read(api, 'config');
  return stored ? normalizeConfig(stored) : null;
}

export async function loadConfig(api) {
  return (await savedConfig(api)) ?? normalizeConfig(null);
}

export async function loadOverrides(api) {
  const stored = await read(api, 'senderOverrides');
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
}

/**
 * Settings saved in this browser only go to the account, once per browser.
 * The account's own win when it has some. Stops once `isCurrent` says that
 * another account is in use, whose storage these are not for.
 */
export async function shareSettings(api, isCurrent = () => true) {
  if (await api.storage.get('shared')) return;
  for (const key of ['config', 'senderOverrides']) {
    const stored = await api.storage.get(key);
    if (!isCurrent()) return;
    if (stored != null) await save(api, key, stored);
  }
  if (isCurrent()) await api.storage.set('shared', true);
}
