// The folders this browser remembers for the connected account: the listings
// seen last, so a folder draws at once and refreshes (`listing:<path>`), and
// where the picker and Save to Nextcloud were. Disconnecting forgets them.

import { SAVE_FOLDER_KEY } from './save.js';

export const PICKER_FOLDER_KEY = 'pickerPath';
const LISTING_PREFIX = 'listing:';
const LISTING_INDEX = 'listings';
const MAX_LISTINGS = 12;
const MAX_ENTRIES = 300;

async function listedPaths(api) {
  const index = await api.storage.get(LISTING_INDEX);
  return Array.isArray(index) ? index : [];
}

/** The entries of a folder as this account saw them last, or null. */
export async function readListing(api, { origin, userId }, path) {
  try {
    const value = await api.storage.get(LISTING_PREFIX + path);
    return value && value.origin === origin && value.userId === userId && Array.isArray(value.entries) ? value.entries : null;
  } catch {
    return null;
  }
}

export async function writeListing(api, { origin, userId }, path, entries) {
  try {
    await api.storage.set(LISTING_PREFIX + path, { origin, userId, entries: entries.slice(0, MAX_ENTRIES) });
    const next = [path, ...(await listedPaths(api)).filter((p) => p !== path)];
    for (const old of next.slice(MAX_LISTINGS)) await api.storage.remove(LISTING_PREFIX + old);
    await api.storage.set(LISTING_INDEX, next.slice(0, MAX_LISTINGS));
  } catch { /* storage blocked or full: the next visit loads as before */ }
}

export async function forgetPlaces(api) {
  try {
    for (const path of await listedPaths(api)) await api.storage.remove(LISTING_PREFIX + path);
    for (const key of [LISTING_INDEX, PICKER_FOLDER_KEY, SAVE_FOLDER_KEY]) await api.storage.remove(key);
  } catch { /* storage blocked: nothing was kept */ }
}
