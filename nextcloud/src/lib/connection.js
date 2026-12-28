// Connecting a Nextcloud account with Login Flow v2, through the secret
// proxy: the host's dialog approves the server, Nextcloud hands out an app
// password after the user approves in their browser, and the proxy stores it
// straight away (capture) without the plugin ever seeing it.

import { CREDENTIAL, ncRequest, ocs } from './client.js';
import { NcError } from './errors.js';
import { davUploadsUrl, originOf } from './paths.js';
import { UPLOADS_KEY } from './chunked.js';
import { forgetPlaces } from './places.js';

/**
 * The last known connection, so the page, the dialogs and the settings draw
 * at once and the background offers the settings row only while it is needed.
 * `{ connected: false }` or `{ connected: true, conn: { origin, username, userId, displayName } }`.
 */
export const CONNECTION_KEY = 'connection';

export async function rememberedConnection(api) {
  try {
    const value = await api.storage.get(CONNECTION_KEY);
    if (value?.connected === true && value.conn && typeof value.conn.origin === 'string' && typeof value.conn.userId === 'string') return value;
    if (value?.connected === false) return { connected: false };
  } catch { /* storage blocked: ask the server */ }
  return null;
}

export async function rememberConnection(api, conn) {
  const value = conn ? { connected: true, conn: { origin: conn.origin, username: conn.username ?? '', userId: conn.userId, displayName: conn.displayName ?? '' } } : { connected: false };
  try {
    await api.storage.set(CONNECTION_KEY, value);
  } catch { /* storage blocked */ }
}

/** A poll that failed this way says nothing about the sign-in: ask again. */
const POLL_AGAIN = new Set(['unreachable', 'timeout', 'server', 'maintenance', 'rate_limited']);

export const POLL_INTERVAL_MS = 2000;
/** Nextcloud keeps a login flow open for 20 minutes. */
export const POLL_TIMEOUT_MS = 20 * 60 * 1000;

/**
 * The server the administrator fixed (configSchema serverUrl), as an origin,
 * or null. api.config.get returns the plugin's non-secret admin settings
 * without the admin:config permission.
 */
export async function adminServer(api) {
  try {
    const config = await api.config.get();
    return originOf(config?.serverUrl) ?? null;
  } catch {
    return null;
  }
}

/** The stored account for this plugin, connected or not, or null. */
export async function storedAccount(api) {
  let list;
  try {
    list = await api.proxy.accounts();
  } catch {
    return null;
  }
  const account = Array.isArray(list) ? list.find((a) => a.credentialId === CREDENTIAL) : null;
  return account ?? null;
}

function userKey(origin, username) {
  return `user:${origin}:${username ?? ''}`;
}

/**
 * The account to use, or null. The webmail lists no account at all when its
 * lookup failed, too: with a connection remembered, Nextcloud is asked once,
 * and only the proxy's "no credential" means there is none. Other errors are
 * thrown.
 */
async function connectedAccount(api) {
  const account = await storedAccount(api);
  if (account) return account.connected ? account : null;
  const seen = await rememberedConnection(api);
  if (!seen?.connected) return null;
  try {
    await ocs(api, seen.conn.origin, '/ocs/v2.php/cloud/user');
    return seen.conn;
  } catch (err) {
    if (err instanceof NcError && err.code === 'not_connected') return null;
    throw err;
  }
}

/**
 * The connection to use, or null when there is none. Throws NcError
 * "wrong_server" when the account is for a server other than the one the
 * administrator fixed, and the errors of the user lookup.
 */
export async function getConnection(api, { fixedServer } = {}) {
  const account = await connectedAccount(api);
  if (!account) {
    await rememberConnection(api, null);
    return null;
  }
  const fixed = fixedServer === undefined ? await adminServer(api) : fixedServer;
  if (fixed && account.origin !== fixed) throw new NcError('wrong_server');
  const key = userKey(account.origin, account.username);
  const cached = await api.storage.get(key);
  if (cached && typeof cached.userId === 'string' && cached.userId) {
    const conn = { origin: account.origin, username: account.username ?? '', userId: cached.userId, displayName: cached.displayName ?? '' };
    await rememberConnection(api, conn);
    return conn;
  }
  const data = await ocs(api, account.origin, '/ocs/v2.php/cloud/user');
  const userId = typeof data?.id === 'string' && data.id ? data.id : account.username;
  if (!userId) throw new NcError('bad_answer');
  const displayName = typeof data?.displayname === 'string' ? data.displayname : (data?.['display-name'] ?? '');
  await api.storage.set(key, { userId, displayName });
  const conn = { origin: account.origin, username: account.username ?? '', userId, displayName };
  await rememberConnection(api, conn);
  return conn;
}

/**
 * Step 1: the host's dialog, where the user approves the server. Returns the
 * approved origin, or null when they cancelled.
 */
export async function approveServer(api, { fixedServer, suggestedServer } = {}) {
  const server = fixedServer || suggestedServer || undefined;
  const result = await api.proxy.connect(CREDENTIAL, { mode: 'signin', ...(server ? { server } : {}) });
  const origin = result?.origin ? originOf(result.origin) : null;
  if (!origin) return null;
  if (fixedServer && origin !== fixedServer) {
    await api.proxy.disconnect(CREDENTIAL).catch(() => {});
    throw new NcError('wrong_server');
  }
  return origin;
}

/** Step 2: open a login flow on the server. */
export async function startLoginFlow(api, origin) {
  const res = await ncRequest(api, `${origin}/index.php/login/v2`, { method: 'POST', responseType: 'text' });
  let data;
  try { data = JSON.parse(String(res.body)); } catch { throw new NcError('bad_answer', { detail: 'login/v2' }); }
  const loginUrl = data?.login;
  const endpoint = data?.poll?.endpoint;
  const token = data?.poll?.token;
  if (typeof loginUrl !== 'string' || typeof endpoint !== 'string' || typeof token !== 'string' || !token) {
    throw new NcError('bad_answer', { detail: 'login/v2' });
  }
  if (originOf(loginUrl) === null) throw new NcError('bad_answer', { detail: 'login url' });
  // The proxy only sends the poll to the approved server. A Nextcloud whose
  // overwrite settings name another address can't finish the flow.
  if (originOf(endpoint) !== origin) throw new NcError('blocked', { detail: endpoint });
  return { loginUrl, endpoint, token };
}

const sleepFor = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new NcError('cancelled')); }, { once: true });
});

/**
 * Step 3: wait until the user approved the app in Nextcloud. The proxy keeps
 * the app password; resolves once it did. The answers are read as text:
 * Nextcloud says "not yet" with a 404, and a reverse proxy in front of the
 * webmail may swap that answer's body for its own HTML error page. A poll
 * lost to the network doesn't end the wait. It may have been the one that
 * got the app password, which Nextcloud hands out once, so after it a "not
 * yet" is checked by asking who is signed in.
 */
export async function pollLoginFlow(api, { endpoint, token }, { signal, intervalMs = POLL_INTERVAL_MS, timeoutMs = POLL_TIMEOUT_MS, sleep = sleepFor, now = Date.now } = {}) {
  const started = now();
  let lost = false;
  for (;;) {
    if (signal?.aborted) throw new NcError('cancelled');
    const res = await ncRequest(api, endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `token=${encodeURIComponent(token)}`,
      responseType: 'text',
      capture: { secret: 'appPassword', username: 'loginName' },
      signal,
    }, { accept: [404] }).catch((err) => {
      if (err instanceof NcError && POLL_AGAIN.has(err.code)) return null;
      throw err;
    });
    if (res?.status === 200) {
      let data = res.body;
      if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch { data = null; }
      }
      if (data?.captured) return true;
      throw new NcError('bad_answer', { detail: 'no app password' });
    }
    if (res && lost && await ocs(api, originOf(endpoint), '/ocs/v2.php/cloud/user', { signal }).then(() => true, () => false)) return true;
    lost = !res;
    if (now() - started > timeoutMs) throw new NcError('login_expired');
    await sleep(intervalMs, signal);
  }
}

/**
 * Leave nothing behind on the server while the app password still works:
 * delete the chunk folders of unfinished uploads, then revoke the app
 * password itself (Login Flow v2 made it for this webmail only). Best effort,
 * as an expired password can't do either. Resolves to what it did.
 */
export async function cleanUpOnServer(api) {
  const done = { chunks: 0, revoked: false };
  const account = await storedAccount(api);
  if (!account?.connected) return done;
  const saved = (await api.storage.get(UPLOADS_KEY).catch(() => null)) ?? {};
  const records = Object.values(saved).filter((r) => r && typeof r.id === 'string' && r.id);
  if (records.length) {
    const key = userKey(account.origin, account.username);
    const cached = await api.storage.get(key).catch(() => null);
    const userId = cached?.userId || account.username;
    for (const record of records) {
      const res = await ncRequest(api, davUploadsUrl(account.origin, userId, record.id), { method: 'DELETE' }, { accept: [404] }).catch(() => null);
      if (res) done.chunks++;
    }
    await api.storage.remove(UPLOADS_KEY).catch(() => {});
  }
  try {
    await ocs(api, account.origin, '/ocs/v2.php/core/apppassword', { method: 'DELETE' });
    done.revoked = true;
  } catch { /* expired or already revoked */ }
  return done;
}

/** Forget what the plugin keeps about the account in this browser. */
async function forgetLocal(api) {
  const account = await storedAccount(api);
  if (account) await api.storage.remove(userKey(account.origin, account.username)).catch(() => {});
  await forgetPlaces(api);
  await rememberConnection(api, null);
}

/** Forget the account here and revoke its app password on the server. */
export async function disconnect(api) {
  await cleanUpOnServer(api);
  await forgetLocal(api);
  await api.proxy.disconnect(CREDENTIAL);
}

/**
 * Disconnect in Settings (the app deletes the credential right after) and
 * removing the plugin: clean up on the server while the password works.
 */
export async function onDisconnect(api, { credentialId } = {}) {
  if (credentialId && credentialId !== CREDENTIAL) return null;
  const done = await cleanUpOnServer(api);
  await forgetLocal(api);
  return done;
}
