/**
 * External Link Warning: asks before a link opens a domain that isn't on
 * the trusted list, and (2.0) checks links with the company's own link
 * check service and/or Google Safe Browsing first.
 *
 * Trusted domains (merged): the admin's list (configSchema trustedDomains),
 * the user's own (settings trustedDomainsCsv, a list of domains), and
 * domains the user chose to always trust with the warning's checkbox
 * (plugin storage, kept with the account's settings; turning "Offer to
 * always trust" off forgets them).
 *
 * The checks (configSchema lookup, see src/lib/lookup.js):
 *   - the company endpoint gets the full URL (src/lib/endpoint.js);
 *   - Google gets 4-byte hash prefixes only (src/lib/safebrowsing.js), and
 *     is off while the host's no-third-party mode is on.
 * Both go through the host's plugin proxy, which adds the token or key; the
 * plugin never sees them and reads only the admin's non-secret settings
 * (api.config.get, kept current by api.config.onChange). Verdicts are
 * cached in memory only.
 *
 * The host's link hook fails open (a handler that throws or times out lets
 * the link open), so every refusal here is "return false and show the
 * dialog ourselves", and a link the user accepts is opened with
 * api.ui.openExternalUrl, which the host doesn't send back through this
 * plugin's own hook.
 */

import { hostnameFromHref, isTrusted, normaliseHref, parseDomains } from './lib/domains.js';
import { readConfig, DEFAULT_CONFIG } from './lib/config.js';
import { LOOKUP_BUDGET_MS, runChecks, withDeadline } from './lib/lookup.js';
import { createEndpoint } from './lib/endpoint.js';
import { createSafeBrowsing } from './lib/safebrowsing.js';
import { decide, dialogFor } from './lib/decide.js';
import { EN } from './lib/strings.js';

/** Which credentials the admin set up, read again after this long (on the next click). */
const READY_TTL_MS = 60 * 1000;

export const CREDENTIALS = { google: 'safebrowsing', endpoint: 'linkcheck', endpointOpen: 'linkcheck-open' };
const LOCAL_TRUSTED_KEY = 'localTrusted';
const LOCAL_TRUSTED_FALLBACK_KEY = 'localTrustedLocal';

let pluginApi = null;
let syncedTrusted = [];
let fallbackTrusted = [];
let localTrusted = [];
let config = { ...DEFAULT_CONFIG };
let configRead = false;
let configPromise = null;
let ready = null;
let readyAt = 0;
let endpoint = null;
let google = null;

function tr(key, vars) {
  const i18n = pluginApi && pluginApi.i18n;
  if (i18n && typeof i18n.has === 'function' && i18n.has(key)) return i18n.t(key, vars);
  return String(EN[key] || key).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));
}

function warn(message, err) {
  try { pluginApi?.log?.warn(message, err); } catch { /* ignore */ }
}

function loadConfig() {
  if (configPromise) return configPromise;
  configPromise = (async () => {
    try {
      const raw = await pluginApi.config.get();
      config = readConfig(raw);
      configRead = true;
    } catch (err) {
      // Keep what we had (the defaults at first): no lookups, the trusted list empty.
      warn('Could not read the admin settings', err);
    } finally {
      configPromise = null;
    }
    return config;
  })();
  return configPromise;
}

/** The admin settings: awaited the first time; api.config.onChange keeps them current. */
async function currentConfig() {
  if (!configRead) return loadConfig();
  return config;
}

let readyPromise = null;

/** Which checks the admin set up: the endpoint (with or without a token) and the key. */
async function readiness() {
  if (ready && Date.now() - readyAt < READY_TTL_MS) return ready;
  // One request at a time: activation starts it, the first click joins it.
  if (!readyPromise) {
    readyPromise = (async () => {
      const list = await pluginApi.proxy.accounts();
      const configured = (id) => Array.isArray(list) && list.some((a) => a && a.credentialId === id && a.connected === true);
      ready = {
        endpointCredential: configured(CREDENTIALS.endpoint) ? CREDENTIALS.endpoint : configured(CREDENTIALS.endpointOpen) ? CREDENTIALS.endpointOpen : null,
        google: configured(CREDENTIALS.google),
      };
      readyAt = Date.now();
      return ready;
    })().finally(() => { readyPromise = null; });
  }
  return readyPromise;
}

function proxyRequest(credentialId, responseType) {
  return (url, init = {}) => pluginApi.proxy.fetch(credentialId, url, { ...init, responseType: init.responseType ?? responseType });
}

function services() {
  return {
    ready: async () => {
      const r = await readiness();
      return { endpoint: !!r.endpointCredential, google: r.google };
    },
    endpoint: {
      check: async (url, href, host, opts) => {
        const r = await readiness();
        return endpoint(r.endpointCredential).check(url, href, host, opts);
      },
    },
    google: { check: (href, opts) => google.check(href, opts) },
  };
}

async function trustedList(cfg) {
  const userDomains = parseDomains(pluginApi.plugin.settings.trustedDomainsCsv);
  return [...new Set([...cfg.trustedDomains, ...userDomains, ...localTrusted])];
}

const domainList = (stored) => (Array.isArray(stored) ? stored.slice() : []);

function mergeTrusted() {
  localTrusted = [...new Set([...syncedTrusted, ...fallbackTrusted])];
  return localTrusted;
}

async function readLocalTrust() {
  const [synced, local] = await Promise.all([
    Promise.resolve(pluginApi.storage.get(LOCAL_TRUSTED_KEY)).catch(() => null),
    Promise.resolve(pluginApi.storage.get(LOCAL_TRUSTED_FALLBACK_KEY)).catch(() => null),
  ]);
  syncedTrusted = domainList(synced);
  fallbackTrusted = domainList(local);
  return mergeTrusted();
}

async function addLocalTrust(domain) {
  if (!domain) return;
  // Another tab or device may have added one since.
  const stored = await readLocalTrust();
  if (stored.includes(domain)) return;
  const next = [...stored, domain];
  localTrusted = next;
  // Kept with the account's settings, so it follows the user to other devices.
  // If the 16 KB synced quota is full, keep it under a separate local key and
  // never block opening the link the user just allowed.
  try {
    await pluginApi.storage.set(LOCAL_TRUSTED_KEY, next, { sync: true });
    syncedTrusted = next;
    fallbackTrusted = [];
    await Promise.resolve(pluginApi.storage.remove(LOCAL_TRUSTED_FALLBACK_KEY)).catch(() => {});
  } catch (err) {
    if (/full/i.test(String(err?.message ?? err))) {
      const nextLocal = [...new Set([...fallbackTrusted, domain])];
      fallbackTrusted = nextLocal;
      try {
        await pluginApi.storage.set(LOCAL_TRUSTED_FALLBACK_KEY, nextLocal);
        return;
      } catch (localErr) {
        warn('Could not save trusted domain', localErr);
        return;
      }
    }
    warn('Could not save trusted domain', err);
  }
}

/** What a click on `ctx` leads to (see decide.js). */
export async function decideFor(ctx, host) {
  // The settings count against the click's budget: the first click after
  // activation may still wait for them, and the link must open while the
  // click's user activation lasts.
  const started = Date.now();
  let cfg;
  try {
    cfg = await withDeadline(currentConfig(), LOOKUP_BUDGET_MS);
  } catch (err) {
    warn('The admin settings took too long', err);
    // Not known yet: the check failed, and what is known of onFailure decides.
    return decide({ host, text: ctx.text, trusted: false, check: { verdict: 'failed' }, config });
  }
  const trusted = isTrusted(host, await trustedList(cfg));
  const check = trusted && cfg.skipTrusted
    ? { verdict: 'off' }
    : await runChecks({
      href: ctx.href,
      host,
      config: cfg,
      features: pluginApi.host?.features,
      services: services(),
      budgetMs: Math.max(0, LOOKUP_BUDGET_MS - (Date.now() - started)),
      log: warn,
    });
  return decide({ host, text: ctx.text, trusted, check, config: cfg });
}

/** Show the dialog for a decision and open the link when the user says so. */
async function present(decision, ctx, host) {
  // "Always trust" only for a domain warning, never after an unsafe verdict.
  const remember = decision.kind === 'warn' && pluginApi.plugin.settings.rememberLocalChoices !== false;
  const dialog = dialogFor(decision, { host, href: ctx.href, text: ctx.text, remember }, tr);
  if (!dialog) return;
  if (dialog.type === 'alert') {
    await pluginApi.ui.alert(dialog.options);
    return;
  }
  const answer = await pluginApi.ui.confirm(dialog.options);
  // With a checkbox the answer is { confirmed, checked }.
  const open = answer === true || answer?.confirmed === true;
  if (!open) return;
  if (remember && answer?.checked === true) await addLocalTrust(host);
  await pluginApi.ui.openExternalUrl(ctx.href, '_blank');
}

// ─── Activate ─────────────────────────────────────────────────

export async function activate(api) {
  pluginApi = api;
  config = { ...DEFAULT_CONFIG };
  configRead = false;
  ready = null;
  readyAt = 0;
  const endpoints = new Map();
  endpoint = (credentialId) => {
    if (!endpoints.has(credentialId)) endpoints.set(credentialId, createEndpoint({ request: proxyRequest(credentialId, 'text') }));
    return endpoints.get(credentialId);
  };
  google = createSafeBrowsing({ request: proxyRequest(CREDENTIALS.google, 'json') });

  await readLocalTrust();
  api.storage.onChange(LOCAL_TRUSTED_KEY, ({ value }) => { syncedTrusted = domainList(value); mergeTrusted(); });
  api.storage.onChange(LOCAL_TRUSTED_FALLBACK_KEY, ({ value }) => { fallbackTrusted = domainList(value); mergeTrusted(); });
  api.config.onChange((raw) => { config = readConfig(raw); configRead = true; });
  // Turning "Offer to always trust" off forgets the domains chosen with it.
  api.plugin.onSettingsChange((settings) => {
    if (settings?.rememberLocalChoices === false && localTrusted.length) {
      syncedTrusted = [];
      fallbackTrusted = [];
      localTrusted = [];
      void Promise.resolve(api.storage.remove(LOCAL_TRUSTED_KEY)).catch(() => {});
      void Promise.resolve(api.storage.remove(LOCAL_TRUSTED_FALLBACK_KEY)).catch(() => {});
    }
  });

  // Pre-warm so the first click doesn't wait for the settings, nor for
  // which checks the admin set up.
  loadConfig().catch(() => {});
  readiness().catch(() => {});

  api.log.info('External Link Warning plugin activated');
}

// ─── Hooks ────────────────────────────────────────────────────

/** Counts the account switches; only the last one's list is taken. */
let switches = 0;

export const hooks = {
  /** Each account has its own list. */
  async onAccountSwitch() {
    if (!pluginApi) return;
    const current = ++switches;
    syncedTrusted = [];
    fallbackTrusted = [];
    localTrusted = [];
    const [synced, local] = await Promise.all([
      Promise.resolve(pluginApi.storage.get(LOCAL_TRUSTED_KEY)).catch(() => null),
      Promise.resolve(pluginApi.storage.get(LOCAL_TRUSTED_FALLBACK_KEY)).catch(() => null),
    ]);
    if (current === switches) {
      syncedTrusted = domainList(synced);
      fallbackTrusted = domainList(local);
      mergeTrusted();
    }
  },

  async onBeforeExternalLink(raw) {
    if (!pluginApi || !raw?.href) return undefined;
    // One address end to end: the one the browser opens (WHATWG URL) is
    // what is checked, shown and opened. Bulwark 1.20 hands it over in this
    // form already; this keeps an older host from opening something else.
    const href = normaliseHref(raw.href);
    if (!href) return undefined; // mailto:, tel:, relative links: not ours
    const ctx = { ...raw, href };
    const host = hostnameFromHref(href);
    if (!host) return undefined;

    let decision;
    try {
      decision = await decideFor(ctx, host);
    } catch (err) {
      // Something of ours broke: the domain warning, never a silent open.
      warn('Link check failed', err);
      decision = { kind: config.onFailure === 'closed' ? 'closed' : 'warn', line: 'failed', mismatch: '' };
    }
    if (decision.kind === 'open') return undefined;

    // Stop the host's navigation and run the dialog on our own: awaiting it
    // here would leave the decision to the host's hook timeout.
    present(decision, ctx, host).catch((err) => warn('External link dialog failed', err));
    return false;
  },
};
