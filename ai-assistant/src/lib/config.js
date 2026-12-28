// Which AI service a request goes to: the one the administrator set up, or
// the user's own key when the administrator allows that and the user
// connected one. Plain data in, plain data out, so it is easy to test.

export const PROVIDERS = ['openai', 'anthropic'];

/** Used when neither the administrator nor the user picked a model. */
export const DEFAULT_MODELS = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-haiku-4-5',
};

/** Suggested API address when a user connects their own key. */
export const OFFICIAL_BASE_URLS = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
};

/** Credential ids declared in manifest.json. */
export const ADMIN_CREDENTIALS = { openai: 'openai', anthropic: 'anthropic' };
export const OWN_CREDENTIALS = { openai: 'own-openai', anthropic: 'own-anthropic' };

/** An http(s) URL without a trailing slash, or null. */
export function normalizeBaseUrl(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return trimmed;
}

export function originOf(value) {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function hostOf(value) {
  try {
    return new URL(value).host;
  } catch {
    return '';
  }
}

/** Whether an address is OpenAI's own service (https://api.openai.com). */
export function isOfficialOpenAI(baseUrl) {
  try {
    const url = new URL(baseUrl);
    return url.protocol === 'https:' && url.hostname === 'api.openai.com';
  } catch {
    return false;
  }
}

/** Whether an address is Anthropic's own service (https://api.anthropic.com). */
export function isOfficialAnthropic(baseUrl) {
  try {
    const url = new URL(baseUrl);
    return url.protocol === 'https:' && url.hostname === 'api.anthropic.com';
  } catch {
    return false;
  }
}

/**
 * Which OpenAI API to speak, 'responses' or 'chat': the admin's choice
 * (openaiApi), else Responses for OpenAI's own service, whose newer models
 * need it for tools, and Chat Completions elsewhere. Own keys always guess.
 */
export function openaiApi(config = {}, baseUrl = '', { own = false } = {}) {
  const choice = own ? 'auto' : config.openaiApi;
  if (choice === 'chat' || choice === 'responses') return choice;
  return isOfficialOpenAI(baseUrl) ? 'responses' : 'chat';
}

/** Most extra headers per service, and the longest value. */
export const MAX_EXTRA_HEADERS = 20;
const MAX_HEADER_VALUE = 1000;
/** A header name (an RFC 9110 token). */
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
/** Headers the assistant or the webmail's proxy sets: extra headers can't replace them. */
const OWN_HEADERS = new Set(['content-type', 'accept', 'anthropic-version', 'authorization', 'x-api-key', 'host', 'cookie', 'content-length']);

/**
 * The admin's extra request headers for a service (config
 * `<provider>Headers`): a JSON object of names and text values, such as
 * {"x-opencode-session": "{{CHAT_ID}}"}. Unreadable JSON gives none; names
 * that aren't tokens, values with line breaks and the assistant's own
 * headers are left out.
 */
export function extraHeaders(value) {
  let json = value;
  if (typeof value === 'string') {
    if (!value.trim()) return {};
    try {
      json = JSON.parse(value);
    } catch {
      return {};
    }
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return {};
  const out = {};
  for (const [name, raw] of Object.entries(json)) {
    if (Object.keys(out).length >= MAX_EXTRA_HEADERS) break;
    const v = typeof raw === 'number' ? String(raw) : raw;
    if (!HEADER_NAME.test(name) || OWN_HEADERS.has(name.toLowerCase())) continue;
    if (typeof v !== 'string' || !v || v.length > MAX_HEADER_VALUE || /[\r\n\0]/.test(v)) continue;
    out[name.toLowerCase()] = v;
  }
  return out;
}

function cleanModel(value) {
  return typeof value === 'string' ? value.trim().slice(0, 200) : '';
}

/**
 * The model the user typed for the administrator's service `provider`, or ''.
 * `prefs.modelFor` is the service it was typed for; without it, it goes with
 * the service the user picked (or any, when they picked none).
 */
export function chosenModel(prefs = {}, provider) {
  const typedFor = prefs.modelFor ?? prefs.provider;
  return !typedFor || typedFor === provider ? cleanModel(prefs.model) : '';
}

/** The services the administrator set up, in a fixed order. */
export function adminProviders(config = {}) {
  const out = [];
  for (const provider of PROVIDERS) {
    const baseUrl = normalizeBaseUrl(config[`${provider}BaseUrl`]);
    if (!baseUrl) continue;
    out.push({ provider, baseUrl, model: cleanModel(config[`${provider}Model`]) });
  }
  return out;
}

/**
 * The admin's switch for each 2.2 area (configSchema allow*). Context,
 * actions, Files, chat tools, every view and tasks are on unless switched off;
 * settings changes are off unless switched on (allowSettingsChanges).
 */
export const AREA_SWITCHES = {
  context: 'allowContext',
  actions: 'allowMoreActions',
  files: 'allowFiles',
  chat: 'allowChatTools',
  everywhere: 'allowEverywhere',
  tasks: 'allowTasks',
};

const flag = (value, fallback) => (value === undefined || value === null || value === '' ? fallback : value === true || value === 'true');

/** Whether the admin left an area on. */
export function areaAllowed(config = {}, area) {
  const key = AREA_SWITCHES[area];
  return key ? flag(config[key], true) : false;
}

/** Whether the admin allows the assistant to change users' settings (off by default). */
export function settingsChangesAllowed(config = {}) {
  return areaAllowed(config, 'actions') && flag(config.allowSettingsChanges, false);
}

/** Whether users may let the assistant remember notes (on unless switched off). */
export function memoryAllowed(config = {}) {
  return areaAllowed(config, 'chat') && flag(config.allowMemory, true);
}

/** Most messages one batch may change: the admin's batchLimit, 1 to 200 (default 50). */
export function batchLimit(config = {}) {
  const n = Number(config.batchLimit);
  return Number.isFinite(n) && n >= 1 ? Math.min(200, Math.floor(n)) : 50;
}

/** How often the model may go back to its lookups in one answer, unless the admin set another number. */
export const DEFAULT_TOOL_ROUNDS = 30;
/** Most the admin can allow: every round is one more request that carries the whole conversation. */
export const MAX_TOOL_ROUNDS = 100;

/** Rounds of lookups one answer may take: the admin's maxToolRounds, 1 to 100 (default 30). */
export function toolRounds(config = {}) {
  const n = Number(config.maxToolRounds);
  return Number.isFinite(n) && n >= 1 ? Math.min(MAX_TOOL_ROUNDS, Math.floor(n)) : DEFAULT_TOOL_ROUNDS;
}

/** Whether a provider's model may get images: the admin's choice, else a guess from the address (images: 'auto' | 'yes' | 'no'). */
export function imagesAllowed(config = {}, endpoint = null) {
  if (!endpoint) return false;
  const choice = config[`${endpoint.provider}Images`];
  if (choice === 'yes') return true;
  if (choice === 'no') return false;
  if (endpoint.provider === 'anthropic') return true;
  // OpenAI's own service reads images, apart from a few text-only models;
  // other OpenAI-compatible servers (Ollama, vLLM, ...) can't be told apart.
  return isOfficialOpenAI(endpoint.baseUrl) && !/^(o3-mini|gpt-oss|gpt-3\.5)/i.test(endpoint.model ?? '');
}

/** Whether users may connect their own key (admin setting, off by default). */
export function userKeysAllowed(config = {}) {
  return config.allowUserKeys === true || config.allowUserKeys === 'true';
}

/**
 * The endpoint to use, or null when nothing is set up.
 *
 * config:   the plugin's admin config (non-secret fields)
 * prefs:    the user's choices ({ provider, model, modelFor, useOwn, own: { provider, baseUrl, model } })
 * accounts: api.proxy.accounts()
 */
export function resolveEndpoint({ config = {}, prefs = {}, accounts = [] } = {}) {
  if (userKeysAllowed(config) && prefs.useOwn && prefs.own && PROVIDERS.includes(prefs.own.provider)) {
    const provider = prefs.own.provider;
    const credentialId = OWN_CREDENTIALS[provider];
    const account = accounts.find((a) => a && a.credentialId === credentialId && a.connected);
    if (account) {
      const wanted = normalizeBaseUrl(prefs.own.baseUrl) || OFFICIAL_BASE_URLS[provider];
      // The key is only ever sent to the server the user approved in the
      // host's dialog; keep the path the user typed, on that server.
      const path = new URL(wanted).pathname.replace(/\/+$/, '');
      const baseUrl = originOf(wanted) === account.origin ? wanted : `${account.origin}${path}`;
      return {
        provider,
        credentialId,
        baseUrl,
        origin: account.origin,
        model: cleanModel(prefs.own.model) || DEFAULT_MODELS[provider],
        own: true,
        ...(provider === 'openai' ? { api: openaiApi(config, baseUrl, { own: true }) } : {}),
      };
    }
  }
  const list = adminProviders(config);
  if (list.length === 0) return null;
  const wanted = PROVIDERS.includes(prefs.provider) ? prefs.provider : config.defaultProvider;
  const pick = list.find((p) => p.provider === wanted) ?? list[0];
  // Only the admin's own service gets its extra headers, never a user's own server.
  const headers = extraHeaders(config[`${pick.provider}Headers`]);
  return {
    provider: pick.provider,
    credentialId: ADMIN_CREDENTIALS[pick.provider],
    baseUrl: pick.baseUrl,
    origin: originOf(pick.baseUrl),
    model: chosenModel(prefs, pick.provider) || pick.model || DEFAULT_MODELS[pick.provider],
    own: false,
    ...(pick.provider === 'openai' ? { api: openaiApi(config, pick.baseUrl) } : {}),
    ...(Object.keys(headers).length ? { headers } : {}),
  };
}
