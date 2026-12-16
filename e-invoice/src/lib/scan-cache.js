// What the plugin remembers about messages it read, in plugin storage, so
// opening a message again neither reads its attachments again nor waits:
//   - SCANNED_KEY: messages without an e-invoice (key -> their attachment list)
//   - FOUND_KEY: messages with one (key -> { attachments, invoice: the few
//     fields the reader notice shows, warnings })
// Keyed by message (account and id); the attachment list tells a changed
// message (a draft) from the one that was read.

export const EINVOICE_KEYWORD = '$einvoice';
export const SCANNED_KEY = 'scanned';
export const FOUND_KEY = 'found';
const MAX = 500;

/** `map` with `key` set to `value` as the newest entry, the oldest beyond MAX dropped. */
export function remember(map, key, value, max = MAX) {
  const next = { ...(map || {}) };
  delete next[key];
  next[key] = value;
  const keys = Object.keys(next);
  for (const k of keys.slice(0, Math.max(0, keys.length - max))) delete next[k];
  return next;
}
