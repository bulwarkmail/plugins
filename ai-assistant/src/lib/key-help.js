// What to offer when a different key is the fix: the AI service refused the
// key, the key may not use the model, its account has no credit left, or no
// key is set up at all. The key is either the administrator's (in the
// plugin's admin settings, for everyone) or the user's own (when the admin
// allows that). Plain data in, plain data out.

import {
  DEFAULT_MODELS, OFFICIAL_BASE_URLS, OWN_CREDENTIALS, PROVIDERS,
  adminProviders, normalizeBaseUrl, originOf, userKeysAllowed,
} from './config.js';
import { savePrefs } from './assistant.js';
import { has } from './caps.js';

/** The errors another key fixes. */
export const KEY_ERRORS = ['bad_key', 'forbidden', 'quota', 'not_configured'];

export const isKeyError = (code) => KEY_ERRORS.includes(code);

/**
 * Whose key a failed request used: 'own' or 'admin'. `error.own` is what
 * the request went out with; an error saved before that was kept falls back
 * to what is in use now.
 */
export function whoseKey(error, setup) {
  const own = typeof error?.own === 'boolean' ? error.own : setup?.endpoint?.own === true;
  return own ? 'own' : 'admin';
}

/**
 * What the error card and the dialog offer, or null for an error a key
 * doesn't fix.
 *
 * whose:     'own' | 'admin', the key the request used
 * named:     whether the card says whose key it was (not when nothing is set up: there is no key to name)
 * own:       "Only for me": the admin allows own keys
 * everyone:  "For everyone": an admin session is open in this browser, and
 *            the administrator's key is the one to change (with the user's
 *            own key in use, a new key for everyone would change nothing for them)
 * ask:       the line "Ask your administrator to change the key" in place of "For everyone"
 * dialog:    whether there is anything to choose; without it the card shows the line and no button
 * setUp:     nothing is set up yet: the button says "Set up a key"
 */
export function keyChoices({ code, error, setup, adminSession = false } = {}) {
  if (!isKeyError(code)) return null;
  const whose = whoseKey(error, setup);
  const own = userKeysAllowed(setup?.config ?? {});
  const adminKey = whose === 'admin' || !own;
  const everyone = adminKey && adminSession === true;
  const ask = adminKey && !everyone;
  return { whose, named: code !== 'not_configured', own, everyone, ask, dialog: own || everyone, setUp: code === 'not_configured' };
}

/**
 * What the fields of "Only for me" start with: the user's own service when
 * they have one, else the service in use with its official address. The
 * administrator's model is only suggested for the official service: a model
 * of the admin's own server (an Ollama model) means nothing elsewhere.
 * Never a key: the webmail keeps it and hands it to nobody.
 */
export function ownDefaults(setup) {
  const own = setup?.prefs?.own;
  if (own && PROVIDERS.includes(own.provider)) {
    return { provider: own.provider, baseUrl: normalizeBaseUrl(own.baseUrl) ?? OFFICIAL_BASE_URLS[own.provider], model: String(own.model ?? '') };
  }
  const endpoint = setup?.endpoint;
  const provider = PROVIDERS.includes(endpoint?.provider) ? endpoint.provider : (adminProviders(setup?.config ?? {})[0]?.provider ?? PROVIDERS[0]);
  const official = endpoint && originOf(endpoint.baseUrl) === originOf(OFFICIAL_BASE_URLS[provider]);
  const model = official && endpoint.model !== DEFAULT_MODELS[provider] ? String(endpoint.model ?? '') : '';
  return { provider, baseUrl: OFFICIAL_BASE_URLS[provider], model };
}

/**
 * Whether an admin session is open in this browser. The admin is a separate
 * login, not a role of the mail user, so only the webmail can say (newer
 * than 1.22.2); an older one, or one that can't say, counts as no.
 */
export async function adminSessionOpen(api) {
  if (!has(api, 'adminSession', 'admin.hasSession')) return false;
  try {
    return (await api.admin.hasSession()) === true;
  } catch {
    return false;
  }
}

/** Open the plugin's page in the admin area, where the key is set. False when the webmail can't. */
export async function openAdminSettings(api) {
  if (!has(api, 'adminSession', 'admin.openConfigPage')) return false;
  try {
    return (await api.admin.openConfigPage()) !== false;
  } catch {
    return false;
  }
}

/**
 * Connect the user's own key, as the settings page does: the webmail asks
 * for the key in its own dialog and keeps it on the server (the assistant
 * never sees it), then the choice is saved with the account. Connecting
 * again replaces the key stored before. Resolves to { connected, origin };
 * not connected when the user closed the webmail's dialog.
 */
export async function connectOwnKey(api, { provider, baseUrl, model = '' }) {
  const result = await api.proxy.connect(OWN_CREDENTIALS[provider], { mode: 'password', server: baseUrl });
  if (!result?.connected) return { connected: false };
  await savePrefs(api, { useOwn: true, own: { provider, baseUrl, model: String(model ?? '').trim() } });
  return { connected: true, origin: result.origin ?? baseUrl };
}
