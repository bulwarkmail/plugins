// The newest photos and the album list as the picker saw them last, kept in
// the plugin's storage in this browser: names, dates and ids only, never
// the pictures. The picker draws them at once and replaces them with what
// Immich answers.

export const RECENT_KEY = 'recent';
const MAX_ITEMS = 60;
const MAX_ALBUMS = 100;

function cleanItem(a) {
  if (!a || typeof a.id !== 'string' || !a.id) return null;
  return {
    id: a.id,
    name: String(a.name || ''),
    kind: a.kind === 'video' ? 'video' : 'image',
    type: String(a.type || ''),
    size: Number(a.size) || 0,
    takenAt: String(a.takenAt || ''),
    ...(a.localTime === true ? { localTime: true } : {}),
  };
}

function cleanAlbum(a) {
  if (!a || typeof a.id !== 'string' || !a.id) return null;
  return { id: a.id, name: String(a.name || ''), count: Number(a.count) || 0 };
}

/** { items, albums } as stored, or null. */
export async function readRecent(api) {
  try {
    const value = await api.storage.get(RECENT_KEY);
    if (!value || !Array.isArray(value.items)) return null;
    return {
      items: value.items.map(cleanItem).filter(Boolean).slice(0, MAX_ITEMS),
      albums: (Array.isArray(value.albums) ? value.albums : []).map(cleanAlbum).filter(Boolean).slice(0, MAX_ALBUMS),
    };
  } catch {
    return null;
  }
}

/** Forget them: the account was disconnected. */
export async function forgetRecent(api) {
  try { await api.storage.remove(RECENT_KEY); } catch { /* storage blocked: nothing was kept */ }
}

/** Store the first page of the newest photos and/or the albums. */
export async function writeRecent(api, { items, albums } = {}) {
  try {
    const now = (await api.storage.get(RECENT_KEY)) || {};
    const next = {
      items: items ? items.map(cleanItem).filter(Boolean).slice(0, MAX_ITEMS) : (Array.isArray(now.items) ? now.items : []),
      albums: albums ? albums.map(cleanAlbum).filter(Boolean).slice(0, MAX_ALBUMS) : (Array.isArray(now.albums) ? now.albums : []),
    };
    await api.storage.set(RECENT_KEY, next);
  } catch { /* storage blocked: the next open loads as before */ }
}
