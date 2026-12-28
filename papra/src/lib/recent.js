// The newest documents of each organization as the picker saw them last,
// kept in the plugin's storage in this browser: names, dates, sizes, tags
// and ids only, never the files. The picker draws them at once and replaces
// them with what Papra answers.

export const RECENT_PREFIX = 'recent:';
const MAX_ITEMS = 60;

function cleanDocument(d) {
  if (!d || typeof d.id !== 'string' || !d.id) return null;
  return {
    id: d.id,
    name: String(d.name || ''),
    type: String(d.type || ''),
    size: Number(d.size) || 0,
    createdAt: String(d.createdAt || ''),
    tags: (Array.isArray(d.tags) ? d.tags : []).filter((tag) => tag && tag.name).map((tag) => ({ id: String(tag.id || ''), name: String(tag.name), color: String(tag.color || '') })),
  };
}

/** The documents stored for an organization, or null. */
export async function readRecent(api, organizationId) {
  if (!organizationId) return null;
  try {
    const value = await api.storage.get(RECENT_PREFIX + organizationId);
    return Array.isArray(value) ? value.map(cleanDocument).filter(Boolean).slice(0, MAX_ITEMS) : null;
  } catch {
    return null;
  }
}

/** Forget the documents of every organization: the account was disconnected. */
export async function forgetRecent(api) {
  try {
    const keys = ((await api.storage.keys()) || []).filter((key) => String(key).startsWith(RECENT_PREFIX));
    for (const key of keys) await api.storage.remove(key);
  } catch { /* storage blocked: nothing was kept */ }
}

/** Store the first page of an organization's newest documents. */
export async function writeRecent(api, organizationId, items) {
  if (!organizationId) return;
  try {
    await api.storage.set(RECENT_PREFIX + organizationId, items.map(cleanDocument).filter(Boolean).slice(0, MAX_ITEMS));
  } catch { /* storage blocked: the next open loads as before */ }
}
