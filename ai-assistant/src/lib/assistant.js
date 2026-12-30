// Glue between the api and the pure modules: the user's choices, the
// privacy notice before the first request, and running one task.

import { hostOf, resolveEndpoint, userKeysAllowed } from './config.js';
import { buildPrompt } from './prompts.js';
import { streamCompletion } from './client.js';
import { AiError } from './errors.js';

export const PREFS_KEY = 'prefs';
export const LOCAL_PREFIX = 'local:';
export const localKey = (key) => `${LOCAL_PREFIX}${key}`;

/**
 * The user's choices and their OK for a service go with the account to
 * every browser (Bulwark's settings sync; an older webmail ignores the
 * option and keeps them in this browser). The key itself is a credential on
 * the webmail server already.
 */
const SYNC = { sync: true };

/** Store a choice for every browser; in this browser only when the account's synced space is full. */
async function setSynced(api, key, value) {
  try {
    await api.storage.set(key, value, SYNC);
    await Promise.resolve(api.storage.remove(localKey(key))).catch(() => {});
  } catch (err) {
    if (!/full/i.test(String(err?.message ?? err))) throw err;
    try {
      await api.storage.set(key, value);
      await Promise.resolve(api.storage.remove(localKey(key))).catch(() => {});
    } catch (sameKeyErr) {
      // A key that was already synced stays subject to the synced quota in Bulwark,
      // so keep the newer value under a separate local key instead.
      if (!/full/i.test(String(sameKeyErr?.message ?? sameKeyErr))) throw sameKeyErr;
      await api.storage.set(localKey(key), value);
    }
  }
}

export const PROVIDER_LABELS = { openai: 'OpenAI-compatible', anthropic: 'Anthropic' };

export async function loadPrefs(api) {
  try {
    const [synced, local] = await Promise.all([
      api.storage.get(PREFS_KEY),
      api.storage.get(localKey(PREFS_KEY)),
    ]);
    const base = synced && typeof synced === 'object' ? synced : {};
    const extra = local && typeof local === 'object' ? local : null;
    return extra ? { ...base, ...extra } : base;
  } catch {
    return {};
  }
}

export async function savePrefs(api, patch) {
  const next = { ...(await loadPrefs(api)), ...patch };
  await setSynced(api, PREFS_KEY, next);
  return next;
}

/** The admin config without secrets; {} when it can't be read. */
export async function loadConfig(api) {
  try {
    const config = await api.config.get();
    return config && typeof config === 'object' ? config : {};
  } catch {
    return {};
  }
}

/** Everything needed to decide where requests go. */
export async function loadSetup(api) {
  const [config, prefs] = await Promise.all([loadConfig(api), loadPrefs(api)]);
  let accounts = [];
  if (userKeysAllowed(config)) {
    try {
      accounts = (await api.proxy.accounts()) ?? [];
    } catch {
      accounts = [];
    }
  }
  return { config, prefs, accounts, endpoint: resolveEndpoint({ config, prefs, accounts }) };
}

/**
 * Where the user's OK for a service is kept. The version goes up when the
 * notice says more than before, so everyone reads the new one once (v2: 2.2,
 * which names everything that is sent; v3: the mailbox overview goes with
 * every request; v4: so do the open conversation, the message list on
 * screen and the draft's recipients).
 */
export const CONSENT_VERSION = 4;
export function consentKey(endpoint) {
  return `consent:v${CONSENT_VERSION}:${endpoint.provider}:${endpoint.origin}`;
}

/** Where the request goes and who set that up: the notice's first sentence. */
function privacyService(t, endpoint) {
  return t(endpoint.own ? 'privacy.message_own' : 'privacy.message', {
    provider: PROVIDER_LABELS[endpoint.provider],
    host: hostOf(endpoint.baseUrl),
    model: endpoint.model,
  });
}

/**
 * The privacy notice, sentence by sentence: which service, server and model,
 * what goes with every request, and what else goes with what is switched on.
 * `parts`: keys of further sentences (one per feature that sends more).
 */
export function privacyLines(t, endpoint, { lookups = false, actions = false, parts = [] } = {}) {
  const lines = [privacyService(t, endpoint), t('privacy.always')];
  if (lookups) lines.push(t('privacy.lookups'));
  if (actions) lines.push(t('privacy.actions'));
  // Two areas may name the same sentence (pictures from attachments and from Files): once is enough.
  for (const key of new Set(parts)) lines.push(t(key));
  lines.push(t('privacy.until_asked'));
  return lines;
}

/** The whole notice as one text (the host's confirm takes nothing else). */
export function privacyMessage(t, endpoint, scope) {
  return privacyLines(t, endpoint, scope).join(' ');
}

/**
 * The notice in short, for the panel and the dialog: where the request goes,
 * and in one sentence what goes along. The rest is behind "Read more".
 */
export function privacySummary(t, endpoint, { lookups = false, actions = false, parts = [] } = {}) {
  const more = lookups || actions || parts.length > 0;
  return [privacyService(t, endpoint), t(more ? 'privacy.short' : 'privacy.short_plain')];
}

/** Ask with the host's confirm dialog (not usable from inside a plugin dialog). `scope`: what privacyMessage names. */
export function confirmWithHost(api, scope = {}) {
  return (endpoint) => api.ui.confirm({
    title: api.i18n.t('privacy.title'),
    message: privacyMessage(api.i18n.t, endpoint, scope),
    confirmLabel: api.i18n.t('privacy.continue'),
    cancelLabel: api.i18n.t('common.cancel'),
  });
}

/**
 * Before the first request to a service, say which one it is and where the
 * text goes, and ask. Remembered per service and server. `ask(endpoint)`
 * resolves to true to go ahead.
 */
export async function ensureConsent(api, endpoint, ask = confirmWithHost(api)) {
  const key = consentKey(endpoint);
  if ((await api.storage.get(key)) || (await api.storage.get(localKey(key)))) return true;
  const ok = (await ask(endpoint)) === true;
  if (ok) await setSynced(api, key, true);
  return ok;
}

const isChoiceKey = (key) => key === PREFS_KEY || key.startsWith(`consent:v${CONSENT_VERSION}:`);

/**
 * At start: hand the choices made in this browser before they synced to the
 * account. The host keeps the account's copy when it has one, so a browser
 * that never chose anything doesn't overwrite another one's choices.
 */
export async function syncChoices(api) {
  try {
    const keys = await api.storage.keys();
    const promoted = new Set();
    for (const key of keys) {
      if (!key.startsWith(LOCAL_PREFIX)) continue;
      const target = key.slice(LOCAL_PREFIX.length);
      if (!isChoiceKey(target)) continue;
      const value = await api.storage.get(key);
      if (value !== null && value !== undefined) {
        await setSynced(api, target, value);
        promoted.add(target);
      }
    }
    for (const key of keys) {
      if (!isChoiceKey(key) || promoted.has(key)) continue;
      const value = await api.storage.get(key);
      if (value !== null && value !== undefined) await setSynced(api, key, value);
    }
  } catch { /* storage blocked: the choices stay in this browser */ }
}

/**
 * Run one task after a user action. Resolves to the answer; streams it to
 * onText; onTruncated() when it ended at the length limit. Rejects with
 * AiError (not_configured, declined, cancelled, ...).
 */
export async function runTask(api, task, input, { onText, onTruncated, signal, setup, askConsent, timeouts = {} } = {}) {
  const { endpoint } = setup ?? await loadSetup(api);
  if (!endpoint) throw new AiError('not_configured');
  if (!(await ensureConsent(api, endpoint, askConsent))) throw new AiError('declined');
  if (signal?.aborted) throw new AiError('cancelled');
  const prompt = buildPrompt(task, { language: api.i18n.getLocale?.() ?? 'en', ...input });
  return streamCompletion(api, endpoint, prompt, { onText, onTruncated, signal, ...timeouts });
}
