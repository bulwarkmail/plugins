// The background part: registers the tabs with the host, keeps the Sieve
// section in step with the mode, remembers senders the user moved, and
// cleans up after itself.
//
// The settings frame only writes `config` and `senderOverrides` to plugin
// storage; storage.onChange brings every change here, so the tabs and the
// Sieve section follow without the frame calling into the host itself.

import {
  buildSieveSection, buildTabDefs, hasSieveSection, keywordsOf, normalizeConfig, spliceSieveSection, tabLabel,
} from './rules.js';

/** How long onUninstall may spend taking keywords off mail (the host allows 5 s). */
const UNINSTALL_BUDGET_MS = 4000;
/** Messages asked for per page while taking keywords off. */
const PAGE = 50;

export async function loadConfig(api) {
  return normalizeConfig(await api.storage.get('config'));
}

export async function loadOverrides(api) {
  const stored = await api.storage.get('senderOverrides');
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
}

export function createBackground(api) {
  const t = (key, vars) => api.i18n.t(key, vars);
  /** Mode the Sieve section was last written for; null before the first sync. */
  let lastMode = null;
  let uninstalling = false;

  async function applyTabs() {
    const [config, overrides] = await Promise.all([loadConfig(api), loadOverrides(api)]);
    const tabs = buildTabDefs(config, overrides, t);
    if (tabs.length < 2) await api.tabs.clear();
    else await api.tabs.set({ mailboxRoles: ['inbox'], tabs });
    return config;
  }

  /**
   * Rebuild the account's Sieve script when the section must change: in
   * sieve mode on every rule change, and once when leaving it so the
   * section goes. Returns whether the server took it.
   */
  async function syncSieve(config, { force = false } = {}) {
    const leaving = lastMode === 'sieve' && config.mode !== 'sieve';
    const first = lastMode === null;
    lastMode = config.mode;
    if (config.mode !== 'sieve' && !leaving && !force && !first) return true;
    try {
      if (!(await api.sieve.isSupported())) return config.mode !== 'sieve';
      if (config.mode !== 'sieve' && !leaving && !force) {
        // First start in search mode: only touch the script when an old
        // section is still in it (a switch made while the app was closed).
        const active = await api.sieve.getActiveScript();
        if (!hasSieveSection(active?.content ?? active)) return true;
      }
      await api.sieve.regenerate();
      if (leaving) await api.storage.set('cleanupKeywords', true);
      return true;
    } catch (err) {
      api.log.error('Sieve sync failed:', err && err.message);
      api.toast.error(t('error.sieve'));
      return false;
    }
  }

  /**
   * Take the plugin's keywords off mail, page by page, until none are left
   * or `deadline` passes. Returns whether it finished.
   */
  async function removeKeywords(keywords, deadline = Infinity) {
    for (const keyword of keywords) {
      for (;;) {
        if (Date.now() > deadline) return false;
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
  async function finishCleanup() {
    if (!(await api.storage.get('cleanupKeywords'))) return;
    const config = await loadConfig(api);
    if (config.mode === 'sieve') {
      await api.storage.remove('cleanupKeywords');
      return;
    }
    try {
      if (await removeKeywords(keywordsOf(config))) await api.storage.remove('cleanupKeywords');
    } catch (err) {
      api.log.warn('Keyword cleanup stopped:', err && err.message);
    }
  }

  async function refresh() {
    const config = await applyTabs();
    await syncSieve(config);
    void finishCleanup();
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

  const hooks = {
    /**
     * Transform: put the section into the account's script whenever the
     * host rebuilds it, or take it out when the mode isn't sieve (or the
     * plugin is being removed).
     */
    async onSieveScriptGenerate(script) {
      const config = await loadConfig(api);
      if (uninstalling || config.mode !== 'sieve') {
        return hasSieveSection(script) ? spliceSieveSection(script, '') : undefined;
      }
      return spliceSieveSection(String(script ?? ''), buildSieveSection(config, await loadOverrides(api)));
    },

    /** The user moved mail to a tab: future mail from those senders goes there too. */
    async onEmailCategorize(ctx) {
      if (!ctx || !Array.isArray(ctx.senders) || ctx.senders.length === 0) return;
      const overrides = await loadOverrides(api);
      for (const sender of ctx.senders) overrides[String(sender).toLowerCase()] = ctx.toTabId;
      await api.storage.set('senderOverrides', overrides);
      const config = await loadConfig(api);
      const tab = config.tabs.find((x) => x.id === ctx.toTabId);
      api.toast.info(t('toast.pinned', { senders: ctx.senders.join(', '), tab: tab ? tabLabel(tab, t) : ctx.toTabId }));
    },

    /** Removed: the Sieve section and the keywords on mail go with it. */
    async onUninstall() {
      uninstalling = true;
      const deadline = Date.now() + UNINSTALL_BUDGET_MS;
      const config = await loadConfig(api);
      try {
        if (await api.sieve.isSupported()) {
          const active = await api.sieve.getActiveScript();
          if (hasSieveSection(active?.content ?? active)) await api.sieve.regenerate();
        }
      } catch (err) {
        api.log.warn('Sieve cleanup failed:', err && err.message);
      }
      try {
        await removeKeywords(keywordsOf(config), deadline);
      } catch (err) {
        api.log.warn('Keyword cleanup stopped:', err && err.message);
      }
    },
  };

  async function activate() {
    api.storage.onChange('config', () => void scheduleRefresh());
    api.storage.onChange('senderOverrides', () => void scheduleRefresh());
    api.i18n.onLocaleChange?.(() => void applyTabs());
    await scheduleRefresh();
  }

  return { activate, hooks, applyTabs, syncSieve, removeKeywords, scheduleRefresh };
}
