// The background frame: registers the checker, keeps the admin config and
// the user's choices current, and answers the host's checks and actions.
//
// Keeping current, without polling:
// - the admin config comes with api.config.onChange; whether an access
//   token is set (api.proxy.accounts) is read with it. A token alone isn't
//   part of the config the plugin sees, so a check the server refused or
//   that found nothing set up reads both again (at most once a minute);
// - the user's choices and dictionary are in api.storage, which the
//   settings section writes too: api.storage.onChange reloads them, updates
//   the send warning and asks the host to check again (served from the
//   cache, no request).
//
// Per composer the plugin keeps only the issues the user ignored there; the
// host keeps everything else (writing language, signed or encrypted
// drafts) and doesn't ask while a draft may not be checked.

import { CREDENTIALS, endpointFor, readAdmin } from './config.js';
import { LT_LANGUAGES } from './languages.js';
import { createCache } from './cache.js';
import { createBudget, ignoreKey, runCheck } from './checker.js';
import { KEYS, addToDictionary, disableRule, loadAll, noteSwitch } from './prefs.js';
import { wordMatcher } from './words.js';

export const CHECKER_ID = 'languagetool';
/** A refused or unset check reads the setup again, at most this often. */
export const SETUP_RETRY_MS = 60_000;
const MAX_COMPOSERS = 50;

export function createBackground(api, { now = () => Date.now() } = {}) {
  const cache = createCache();
  const budget = createBudget();
  const ignores = new Map();
  let handle = null;
  let admin = readAdmin({});
  let tokenSet = false;
  let setupAt = -Infinity;
  let prefsState = { prefs: null, dictionary: [] };
  let prefsSig = '';
  let words = wordMatcher([]);
  let warn = false;
  const unsubscribe = [];

  const t = (key, vars) => api.i18n?.t?.(key, vars) ?? key;
  const features = () => api.host?.features ?? {};
  const endpoint = () => endpointFor(admin, { tokenSet, noThirdPartyTraffic: features().noThirdPartyTraffic === true });
  const setupSig = () => JSON.stringify([admin, tokenSet]);

  async function readToken() {
    const accounts = await Promise.resolve().then(() => api.proxy.accounts()).catch(() => null);
    if (Array.isArray(accounts)) tokenSet = accounts.some((a) => a?.credentialId === CREDENTIALS.serverToken && a.connected);
  }

  /** Take an admin config (read or announced); true when the setup changed. */
  async function applyConfig(raw) {
    const before = setupSig();
    if (raw && typeof raw === 'object') admin = readAdmin(raw);
    await readToken();
    setupAt = now();
    words = wordMatcher(prefsState.dictionary, admin.words);
    return setupSig() !== before;
  }

  async function readConfig() {
    const raw = await Promise.resolve().then(() => api.config.get()).catch(() => null);
    return applyConfig(raw);
  }

  /** Read the user's choices; true when they changed. */
  async function refreshPrefs() {
    prefsState = await loadAll(api);
    words = wordMatcher(prefsState.dictionary, admin.words);
    await applyWarn();
    const sig = JSON.stringify(prefsState);
    const changed = sig !== prefsSig;
    prefsSig = sig;
    return changed;
  }

  async function applyWarn() {
    const want = prefsState.prefs?.warnBeforeSend === true;
    if (!handle || want === warn) return;
    try {
      await handle.update({ warnBeforeSend: want });
      warn = want;
    } catch (err) {
      api.log?.warn?.('Could not change the send warning', err?.message ?? err);
    }
  }

  function recheck() {
    if (handle) void Promise.resolve().then(() => handle.recheck()).catch(() => {});
  }

  function ignoredFor(composerId) {
    let set = ignores.get(composerId);
    if (!set) {
      set = new Set();
      ignores.set(composerId, set);
      while (ignores.size > MAX_COMPOSERS) ignores.delete(ignores.keys().next().value);
    }
    return set;
  }

  const run = (request) => runCheck(request, {
    api, admin, prefs: prefsState.prefs, dictionary: prefsState.dictionary, words, endpoint: endpoint(),
    cache, budget, now, t, ignored: ignores.get(request?.composerId),
  });

  async function check(request) {
    // Another account may be active since: api.storage is per account, and a
    // switch neither restarts the plugin nor counts as a storage change.
    await refreshPrefs().catch(() => {});
    const result = await run(request);
    // Not set up, or refused: the admin may have set the server or a token
    // since (a token alone announces no config change). Look once more.
    const stale = result.status === 'unavailable' && [t('error.not_set_up'), t('error.auth')].includes(result.message);
    if (stale && now() - setupAt >= SETUP_RETRY_MS) {
      if (await readConfig().catch(() => false)) return run(request);
    }
    return result;
  }

  async function onAction(event) {
    const a = event?.annotation;
    if (!a || typeof a.text !== 'string' || !a.text) return;
    switch (event.action) {
      case 'ignore':
        if (typeof event.composerId === 'string') ignoredFor(event.composerId).add(ignoreKey(a.ruleId, a.text));
        return;
      case 'dictionary': {
        if (!(await addToDictionary(api, a.text)).added) return;
        if (await refreshPrefs()) recheck();
        return;
      }
      case 'disable-rule': {
        // With the admin's lock the user's own list isn't used: nothing to add.
        if (!admin.userMayChange || !a.ruleId) return;
        if (!(await disableRule(api, { id: a.ruleId, label: a.ruleLabel })).added) return;
        if (await refreshPrefs()) recheck();
        return;
      }
      default:
    }
  }

  async function activate() {
    await readConfig().catch(() => {});
    await refreshPrefs().catch(() => {});
    warn = prefsState.prefs?.warnBeforeSend === true;
    // Versions before 1.1 marked each change with this key for their poll.
    void Promise.resolve().then(() => api.storage.remove('rev')).catch(() => {});
    // Registered also when no server is set up: every check then says so
    // ("unavailable", with the reason), and the admin's later setup works
    // without the user reloading.
    handle = await api.composer.registerChecker({
      id: CHECKER_ID,
      label: 'LanguageTool',
      kinds: ['spelling', 'grammar', 'style', 'other'],
      debounceMs: 800,
      languages: LT_LANGUAGES,
      warnBeforeSend: warn,
      check,
      onAction,
    });
    api.host?.onFeaturesChange?.(() => recheck());
    // The settings section (or another tab) changed the choices or the dictionary.
    unsubscribe.push(api.storage.onChange(({ key }) => {
      if (!Object.values(KEYS).includes(key)) return;
      void refreshPrefs().then((changed) => { if (changed) recheck(); }).catch(() => {});
    }));
    // The administrator changed the setup.
    unsubscribe.push(api.config.onChange((config) => {
      void applyConfig(config).then((changed) => { if (changed) recheck(); }).catch(() => {});
    }));
    return handle;
  }

  const onAccountSwitch = () => noteSwitch(api);

  function dispose() {
    for (const off of unsubscribe.splice(0)) {
      try { off?.(); } catch { /* already gone */ }
    }
  }

  return { activate, check, onAccountSwitch, onAction, dispose, get handle() { return handle; }, get admin() { return admin; } };
}
