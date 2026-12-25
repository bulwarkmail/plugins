// Which Paperless to talk to, and with which credential.
//
// - shared: the administrator set a server URL and an API token in the
//   plugin's admin settings. Everyone uses that account.
// - personal: each user connects their own token in the host's "Connect"
//   dialog. When the administrator set only a server URL, it is suggested
//   there; otherwise the user types the address.
//
// The last known state is kept in the plugin's storage (`connection`), so
// the page, a dialog or the settings draw at once and check afterwards.

import { createClient, normalizeBase } from './client.js';
import { PaperlessError, errorFromResponse, toPaperlessError } from './errors.js';

export const SHARED = 'shared';
export const PERSONAL = 'personal';
export const CONNECTION_KEY = 'connection';
/** The newest documents as the list showed them last (no text, no files). */
export const RECENT_KEY = 'recent';
/** The taxonomies seen last (names and matching rules, no documents). */
export const TAXONOMIES_KEY = 'taxonomies';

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
 * The personal connection seen last while its token is still there, or null.
 * Paperless is asked once: only the proxy's "no credential" means there is
 * none, other errors are thrown.
 */
async function stillConnected(api) {
  const seen = await rememberedConnection(api);
  if (seen?.state !== 'connected' || seen.mode !== PERSONAL) return null;
  try {
    await clientFor(api, seen).whoAmI();
    return seen;
  } catch (err) {
    const e = toPaperlessError(err);
    if (e.key === 'error.not_connected') return null;
    throw e;
  }
}

/**
 * The webmail lists no account at all when its lookup failed, too, so an
 * empty list is checked against the connection seen last. Without an answer
 * to that the state is an error, and the remembered one stays.
 * @returns {Promise<{ state: 'connected', mode: 'shared'|'personal', base: string, credentialId: string }
 *   | { state: 'disconnected', suggestedServer: string }
 *   | { state: 'error', error: PaperlessError, mode: 'shared'|'personal', suggestedServer: string }>}
 */
export async function resolveConnection(api, { remember = true } = {}) {
  const connection = await lookUp(api);
  if (remember) await rememberConnection(api, connection);
  return connection;
}

async function lookUp(api) {
  const configured = await adminServer(api);
  if (configured) {
    let res;
    try {
      res = await api.proxy.fetch(SHARED, `${configured}/api/ui_settings/`, { headers: { Accept: 'application/json' }, responseType: 'text' });
    } catch (err) {
      return { state: 'error', error: toPaperlessError(err), mode: SHARED, suggestedServer: configured };
    }
    if (res?.ok) return { state: 'connected', mode: SHARED, base: configured, credentialId: SHARED };
    // No admin token: the users connect their own.
    if (res?.proxyError !== 'no_credential') {
      let error = errorFromResponse(res || { status: 0 });
      // The administrator's token: only they can replace it.
      if (error.key === 'error.token') error = new PaperlessError('error.shared_token', {}, error.status);
      return { state: 'error', error, mode: SHARED, suggestedServer: configured };
    }
  }
  let accounts = [];
  try {
    accounts = (await api.proxy.accounts()) || [];
  } catch {
    accounts = [];
  }
  const account = accounts.find((a) => a.credentialId === PERSONAL);
  if (account?.connected) {
    // Keep the admin's path (Paperless under /paperless) when it is the same server.
    const base = configured && new URL(configured).origin === account.origin ? configured : normalizeBase(account.origin);
    return { state: 'connected', mode: PERSONAL, base, credentialId: PERSONAL };
  }
  try {
    const seen = account ? null : await stillConnected(api);
    if (seen) return seen;
  } catch (error) {
    return { state: 'error', error, mode: PERSONAL, suggestedServer: configured };
  }
  return { state: 'disconnected', suggestedServer: configured };
}

/** The state seen last (connected or not), or null. Errors are not kept: they are checked again. */
export async function rememberedConnection(api) {
  try {
    const value = await api.storage.get(CONNECTION_KEY);
    if (value?.state === 'connected' && typeof value.base === 'string' && value.base && (value.mode === SHARED || value.mode === PERSONAL)) {
      return { state: 'connected', mode: value.mode, base: value.base, credentialId: value.mode };
    }
    if (value?.state === 'disconnected') return { state: 'disconnected', suggestedServer: String(value.suggestedServer || '') };
  } catch { /* storage blocked: ask the server */ }
  return null;
}

export async function rememberConnection(api, connection) {
  if (connection.state === 'error') return;
  const value = connection.state === 'connected'
    ? { state: 'connected', mode: connection.mode, base: connection.base }
    : { state: 'disconnected', suggestedServer: connection.suggestedServer || '' };
  try {
    await api.storage.set(CONNECTION_KEY, value);
  } catch { /* storage blocked: the next view asks the server again */ }
}

/** A client for a connected state, or a PaperlessError to show. */
export function clientFor(api, connection) {
  if (!connection || connection.state !== 'connected') {
    throw connection?.state === 'error' ? connection.error : new PaperlessError('error.not_connected');
  }
  return createClient({ proxyFetch: (...a) => api.proxy.fetch(...a), credentialId: connection.credentialId, base: connection.base });
}

/** Open the host's dialog to connect a personal token, then check it works. */
export async function connectPersonal(api, suggestedServer) {
  const result = await api.proxy.connect(PERSONAL, { mode: 'password', ...(suggestedServer ? { server: suggestedServer } : {}) });
  if (!result?.connected) return { connected: false };
  // Remembered (and so shown everywhere as connected) only once the token works.
  const connection = await resolveConnection(api, { remember: false });
  if (connection.state !== 'connected') return { connected: false };
  try {
    await clientFor(api, connection).whoAmI();
  } catch (err) {
    let e = toPaperlessError(err);
    // A wrong token is not worth keeping: the next try starts clean.
    if (e.key === 'error.token') {
      await api.proxy.disconnect(PERSONAL).catch(() => {});
      await rememberConnection(api, { state: 'disconnected', suggestedServer });
      // Just typed: not deleted, most likely copied wrong.
      e = new PaperlessError('error.token_new', {}, e.status);
    }
    return { connected: false, error: e };
  }
  await rememberConnection(api, connection);
  return { connected: true, connection };
}
