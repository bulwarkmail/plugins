// The background part: registers the tabs with the host, keeps the Sieve
// section in step with the mode, remembers senders the user moved, and
// cleans up after itself.
//
// The settings frame only writes `config` and `senderOverrides` to plugin
// storage; storage.onChange brings every change here, so the tabs and the
// Sieve section follow without the frame calling into the host itself.

import {
  buildSieveSection, buildTabDefs, hasSieveSection, keywordsOf, sieveSectionOf, spliceSieveSection,
  tabLabel,
} from './rules.js';
import { loadConfig, loadOverrides, save, savedConfig, shareSettings, watch } from './store.js';

/** How long onUninstall may spend taking keywords off mail (the host allows 5 s). */
const UNINSTALL_BUDGET_MS = 4000;
/** Messages asked for per page while taking keywords off. */
const PAGE = 50;
/**
 * How long after the start the Sieve script is left alone: the webmail loads
 * the filters itself then, and a write needs a load nothing overtakes.
 */
const START_WAIT_MS = 10_000;
/** When a write that was held back is tried again. */
const RETRY_MS = [30_000, 2 * 60_000, 10 * 60_000];

export function createBackground(api, { startWaitMs = START_WAIT_MS, retryMs = RETRY_MS } = {}) {
  const t = (key, vars) => api.i18n.t(key, vars);
  /** Mode the account's script was last seen to match; null before the first sync. */
  let lastMode = null;
  let uninstalling = false;
  /** The section found in the script while the account has no settings here; null before a look. */
  let foundSection = null;
  /**
   * The plugin's own write while it runs: the section it puts in, the rules
   * the webmail loaded since it began (null before that), and whether the
   * save was let through or held back. `stale` once the account changed.
   */
  let write = null;
  /** The script is not touched before the wait after the start or an account switch is over. */
  let waiting = false;
  let waitTimer = null;
  /** Counts the account switches: work begun before the last one stops. */
  let turn = 0;
  let retryTimer = null;
  let retries = 0;

  async function applyTabs() {
    const [config, overrides] = await Promise.all([loadConfig(api), loadOverrides(api)]);
    const tabs = buildTabDefs(config, overrides, t);
    if (tabs.length < 2) await api.tabs.clear();
    else await api.tabs.set({ mailboxRoles: ['inbox'], tabs });
  }

  /**
   * Let the webmail write the script with `section` in it. It loads the
   * filters first and then saves what it has; onBeforeFiltersSave stops the
   * save when that load didn't finish. Returns whether it was saved.
   */
  async function writeSection(section) {
    const own = { section, loaded: null, allowed: false, held: false, stale: false };
    write = own;
    try {
      await api.sieve.regenerate();
      return true;
    } catch (err) {
      if (own.held) return false;
      throw err;
    } finally {
      if (write === own) write = null;
    }
  }

  /** Look at the script again later; after the last try the user is told. */
  function syncLater() {
    if (retryTimer) return;
    if (retries >= retryMs.length) {
      retries = 0;
      api.toast.error(t('error.sieve'));
      return;
    }
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void scheduleRefresh();
    }, retryMs[retries++]);
  }

  /**
   * The settings of a section in the script can be in another browser, so
   * without any here the section stays as it is.
   */
  async function lookForSection() {
    const started = turn;
    try {
      if (!(await api.sieve.isSupported())) return;
      const active = await api.sieve.getActiveScript();
      if (started === turn) foundSection = sieveSectionOf(active?.content ?? active);
    } catch (err) {
      api.log.warn('The Sieve script could not be read:', err && err.message);
    }
  }

  /** `script` with the section that was in it, which the host takes out before it asks. */
  async function keepSection(script) {
    // Without the capability in the script's `require`, no section was there.
    if (hasSieveSection(script) || !script.includes('"imap4flags"')) return undefined;
    let section = foundSection;
    try {
      const active = await api.sieve.getActiveScript();
      section = sieveSectionOf(active?.content ?? active);
    } catch (err) {
      // The host puts the old section back when the hook fails.
      if (section === null) throw err;
    }
    return section ? spliceSieveSection(script, section) : undefined;
  }

  /**
   * Bring the section in the account's Sieve script in line with the
   * settings. Only a section that differs is written; without settings
   * (`config` null) nothing is. Returns whether the script is as it should be.
   */
  async function syncSieve(config) {
    if (!config) {
      await lookForSection();
      return false;
    }
    const started = turn;
    const sieve = config.mode === 'sieve';
    if (!sieve && lastMode === 'search') return true;
    try {
      if (!(await api.sieve.isSupported())) return !sieve;
      const section = sieve ? buildSieveSection(config, await loadOverrides(api)) : '';
      let active;
      try {
        active = await api.sieve.getActiveScript();
      } catch (err) {
        api.log.warn('The Sieve script could not be read:', err && err.message);
        syncLater();
        return false;
      }
      if (started !== turn) return false;
      // Noted before the write, so a switch cut short is finished later.
      if (!sieve && lastMode === 'sieve') await api.storage.set('cleanupKeywords', true);
      if (sieveSectionOf(active?.content ?? active) !== section && !(await writeSection(section))) {
        syncLater();
        return false;
      }
      if (started !== turn) return false;
      lastMode = config.mode;
      retries = 0;
      return true;
    } catch (err) {
      api.log.error('Sieve sync failed:', err && err.message);
      api.toast.error(t('error.sieve'));
      return false;
    }
  }

  /**
   * Take the plugin's keywords off mail, page by page, until none are left
   * or `deadline` passes. `stopped` is asked before each page. Returns
   * whether it finished.
   */
  async function removeKeywords(keywords, { deadline = Infinity, stopped } = {}) {
    for (const keyword of keywords) {
      for (;;) {
        if (Date.now() > deadline || (await stopped?.())) return false;
        const page = await api.email.query({ keyword, limit: PAGE });
        const emails = page?.emails ?? [];
        if (emails.length === 0) break;
        await Promise.all(emails.map((e) => api.email.removeKeyword(e.id, keyword, e.accountId).catch(() => undefined)));
        if (!page.hasMore && emails.length < PAGE) break;
      }
    }
    return true;
  }

  /** After leaving Sieve mode: the old keywords would only confuse the tags list. */
  async function cleanUp() {
    const started = turn;
    if (!(await api.storage.get('cleanupKeywords'))) return;
    const config = await loadConfig(api);
    if (config.mode === 'sieve') {
      await api.storage.remove('cleanupKeywords');
      return;
    }
    // Back in Sieve mode the filter sets them again; another account has its own.
    const stopped = async () => (await loadConfig(api)).mode === 'sieve' || started !== turn;
    try {
      if ((await removeKeywords(keywordsOf(config), { stopped })) && !(await stopped())) {
        await api.storage.remove('cleanupKeywords');
      }
    } catch (err) {
      api.log.warn('Keyword cleanup stopped:', err && err.message);
    }
  }

  // One clean-up at a time; one asked for meanwhile runs after it.
  let cleaning = false;
  let cleanAgain = false;
  async function finishCleanup() {
    cleanAgain = true;
    if (cleaning) return;
    cleaning = true;
    try {
      while (cleanAgain) {
        cleanAgain = false;
        await cleanUp();
      }
    } catch (err) {
      api.log.warn('Keyword cleanup stopped:', err && err.message);
    } finally {
      cleaning = false;
    }
  }

  async function refresh() {
    await applyTabs();
    if (waiting || uninstalling) return;
    if (await syncSieve(await savedConfig(api))) void finishCleanup();
  }

  // Changes in the settings frame (or another tab) come in one after the
  // other; a second one during a refresh runs once more after it.
  let running = null;
  let again = false;
  function scheduleRefresh() {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await refresh();
        } while (again);
      } catch (err) {
        api.log.error('Category tabs refresh failed:', err && err.message);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  /** The signed-in account's tabs, and its script once the wait is over. */
  async function start() {
    if (startWaitMs > 0) {
      waiting = true;
      clearTimeout(waitTimer);
      waitTimer = setTimeout(() => {
        waiting = false;
        void scheduleRefresh();
      }, startWaitMs);
    }
    try {
      await shareSettings(api);
    } catch (err) {
      api.log.warn('The settings stay in this browser:', err && err.message);
    }
    await scheduleRefresh();
  }

  const hooks = {
    /** The webmail finished loading the filters. */
    onFiltersLoaded(rules) {
      if (write) write.loaded = Array.isArray(rules) ? rules : [];
    },

    /**
     * Intercept: the plugin's own write only goes on with filters loaded
     * since it began. Without that the webmail may hold none, and saving
     * would replace the user's rules.
     */
    onBeforeFiltersSave(save) {
      if (!write || write.allowed) return undefined;
      const count = Array.isArray(save?.rules) ? save.rules.length : 0;
      if (write.stale || !write.loaded || (count === 0 && write.loaded.length > 0)) {
        write.held = true;
        return false;
      }
      write.allowed = true;
      return undefined;
    },

    /**
     * Transform: put the section into the account's script whenever the
     * host rebuilds it, or take it out when the mode isn't sieve (or the
     * plugin is being removed). Without settings it stays as it was.
     */
    async onSieveScriptGenerate(script) {
      if (write) return spliceSieveSection(String(script ?? ''), write.section);
      const config = await savedConfig(api);
      if (!config && !uninstalling) return keepSection(String(script ?? ''));
      if (uninstalling || config.mode !== 'sieve') {
        return hasSieveSection(script) ? spliceSieveSection(script, '') : undefined;
      }
      return spliceSieveSection(String(script ?? ''), buildSieveSection(config, await loadOverrides(api)));
    },

    /** Another account: its own tabs right away, its script after the wait. */
    async onAccountSwitch() {
      turn += 1;
      if (write) write.stale = true;
      lastMode = null;
      foundSection = null;
      clearTimeout(retryTimer);
      retryTimer = null;
      retries = 0;
      await start();
    },

    /** The user moved mail to a tab: future mail from those senders goes there too. */
    async onEmailCategorize(ctx) {
      if (!ctx || !Array.isArray(ctx.senders) || ctx.senders.length === 0) return;
      const overrides = await loadOverrides(api);
      for (const sender of ctx.senders) overrides[String(sender).toLowerCase()] = ctx.toTabId;
      await save(api, 'senderOverrides', overrides);
      const config = await loadConfig(api);
      const tab = config.tabs.find((x) => x.id === ctx.toTabId);
      api.toast.info(t('toast.pinned', { senders: ctx.senders.join(', '), tab: tab ? tabLabel(tab, t) : ctx.toTabId }));
    },

    /** Removed: the Sieve section and the keywords on mail go with it. */
    async onUninstall() {
      uninstalling = true;
      clearTimeout(retryTimer);
      clearTimeout(waitTimer);
      const deadline = Date.now() + UNINSTALL_BUDGET_MS;
      const config = await loadConfig(api);
      try {
        if (await api.sieve.isSupported()) {
          const active = await api.sieve.getActiveScript();
          if (hasSieveSection(active?.content ?? active)) await writeSection('');
        }
      } catch (err) {
        api.log.warn('Sieve cleanup failed:', err && err.message);
      }
      try {
        await removeKeywords(keywordsOf(config), { deadline });
      } catch (err) {
        api.log.warn('Keyword cleanup stopped:', err && err.message);
      }
    },
  };

  async function activate() {
    watch(api, 'config', () => void scheduleRefresh());
    watch(api, 'senderOverrides', () => void scheduleRefresh());
    api.i18n.onLocaleChange?.(() => void applyTabs());
    await start();
  }

  return { activate, hooks, applyTabs, syncSieve, removeKeywords, scheduleRefresh };
}
