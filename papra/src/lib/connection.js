// Which Papra to talk to, and in which organization. Each user connects
// their own API key in the host's "Connect" dialog; the administrator may
// set the server address so users don't have to type it.
//
// The last known state is kept in the plugin's storage (`connection`, and
// the organizations in `organizations`), so a dialog or the settings page
// draws at once and the background offers the settings row only while there
// is something to set there.

import { createClient, normalizeBase } from './client.js';
import { PapraError, toPapraError } from './errors.js';
import { forgetRecent } from './recent.js';

export const PERSONAL = 'personal';
export const CONNECTION_KEY = 'connection';
/** The organization the user last picked; it follows the account to other browsers. */
export const ORGANIZATION_KEY = 'organization';
/** The organizations seen last: [{ id, name }]. */
export const ORGANIZATIONS_KEY = 'organizations';

/** The admin's server URL (a non-secret config field), or ''. */
export async function adminServer(api) {
  try {
    const config = await api.config.get();
    return normalizeBase(config?.serverUrl);
  } catch {
    return '';
  }
}

/**
 * The connection seen last while its key is still there, or null. Papra is
 * asked once: only the proxy's "no credential" means there is none, other
 * errors are thrown.
 */
async function stillConnected(api) {
  const seen = await rememberedConnection(api);
  if (seen?.state !== 'connected') return null;
  try {
    await clientFor(api, seen).organizations();
    return seen;
  } catch (err) {
    const e = toPapraError(err);
    if (e.key === 'error.not_connected') return null;
    throw e;
  }
}

/**
 * The webmail lists no account at all when its lookup failed, too, so an
 * empty list is checked against the connection seen last, unless the caller
 * knows the account is `gone`. Throws when that check gets no answer.
 * @returns {Promise<{ state: 'connected', base: string, credentialId: string }
 *   | { state: 'disconnected', suggestedServer: string }>}
 */
export async function resolveConnection(api, { remember = true, gone = false } = {}) {
  const configured = await adminServer(api);
  let accounts = [];
  try {
    accounts = (await api.proxy.accounts()) || [];
  } catch {
    accounts = [];
  }
  const account = accounts.find((a) => a && a.credentialId === PERSONAL);
  const mine = account?.connected ? account : null;
  let connection;
  if (mine) {
    const base = configured && new URL(configured).origin === mine.origin ? configured : normalizeBase(mine.origin);
    connection = { state: 'connected', base, credentialId: PERSONAL };
  } else {
    connection = (!account && !gone && await stillConnected(api)) || { state: 'disconnected', suggestedServer: configured };
  }
  if (remember) await rememberConnection(api, connection);
  return connection;
}

/** The state seen last, or null. Read before asking the server, so the UI draws at once. */
export async function rememberedConnection(api) {
  try {
    const value = await api.storage.get(CONNECTION_KEY);
    if (value?.state === 'connected' && typeof value.base === 'string' && value.base) {
      return { state: 'connected', base: value.base, credentialId: PERSONAL };
    }
    if (value?.state === 'disconnected') return { state: 'disconnected', suggestedServer: String(value.suggestedServer || '') };
  } catch { /* storage blocked: ask the server */ }
  return null;
}

export async function rememberConnection(api, connection) {
  const value = connection.state === 'connected'
    ? { state: 'connected', base: connection.base }
    : { state: 'disconnected', suggestedServer: connection.suggestedServer || '' };
  try {
    await api.storage.set(CONNECTION_KEY, value);
  } catch { /* storage blocked: the next view asks the server again */ }
}

/** A client for a connected state. */
export function clientFor(api, connection) {
  if (!connection || connection.state !== 'connected') throw new PapraError('error.not_connected');
  return createClient({ proxyFetch: (...a) => api.proxy.fetch(...a), credentialId: connection.credentialId, base: connection.base });
}

/** Open the host's dialog to connect an API key, then check it works. */
export async function connectPersonal(api, suggestedServer) {
  const result = await api.proxy.connect(PERSONAL, { mode: 'password', ...(suggestedServer ? { server: suggestedServer } : {}) });
  if (!result?.connected) return { connected: false };
  // Remembered (and so shown everywhere as connected) only once the key works.
  const connection = await resolveConnection(api, { remember: false });
  if (connection.state !== 'connected') return { connected: false };
  try {
    await rememberOrganizations(api, await clientFor(api, connection).organizations());
  } catch (err) {
    let e = toPapraError(err);
    // A wrong key is not worth keeping: the next try starts clean.
    if (e.key === 'error.token' || e.key === 'error.not_papra') {
      await api.proxy.disconnect(PERSONAL).catch(() => {});
      await forgetAccount(api);
      await rememberConnection(api, { state: 'disconnected', suggestedServer });
      // Just typed: not deleted, most likely copied wrong.
      if (e.key === 'error.token') e = new PapraError('error.token_new', {}, e.status);
    }
    return { connected: false, error: e };
  }
  await rememberConnection(api, connection);
  return { connected: true, connection };
}

/** The organization to use: the one picked last when it is still there, else the first. */
export function chooseOrganization(organizations, stored) {
  if (!organizations.length) return '';
  return organizations.some((o) => o.id === stored) ? stored : organizations[0].id;
}

export async function storedOrganization(api) {
  try {
    const value = await api.storage.get(ORGANIZATION_KEY);
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}

export async function rememberOrganization(api, id) {
  try {
    await api.storage.set(ORGANIZATION_KEY, id, { sync: true });
  } catch { /* storage blocked: the first one is used next time */ }
}

/** The organizations seen last ([] when none). */
export async function rememberedOrganizations(api) {
  try {
    const value = await api.storage.get(ORGANIZATIONS_KEY);
    return Array.isArray(value) ? value.filter((o) => o && typeof o.id === 'string' && o.id).map((o) => ({ id: o.id, name: String(o.name || '') })) : [];
  } catch {
    return [];
  }
}

/** Forget the organizations and documents seen last: the account was disconnected. */
export async function forgetAccount(api) {
  try { await api.storage.remove(ORGANIZATIONS_KEY); } catch { /* storage blocked: nothing was kept */ }
  await forgetRecent(api);
}

export async function rememberOrganizations(api, organizations) {
  try {
    await api.storage.set(ORGANIZATIONS_KEY, organizations.map((o) => ({ id: o.id, name: o.name })));
  } catch { /* storage blocked */ }
}
