// The counters and the sidebar section the host draws from them. The
// background keeps the counts in plugin storage and hands the host the rows
// (api.ui.setSidebarSection); the host draws them like Folders and Tags and
// shows the last ones from the first paint of the next page load.

export const STORAGE_KEY = 'lifetime';
export const RESET_ACTION = 'reset';
/** Messages remembered as counted: every open tab hears about each new one. */
const MAX_SEEN = 50;

export const ROWS = [
  { key: 'opened', icon: 'mail-opened', setting: 'trackOpens' },
  { key: 'sent', icon: 'send', setting: 'trackSent' },
  { key: 'received', icon: 'inbox' },
];

export function readStats(stored) {
  const s = stored && typeof stored === 'object' ? stored : {};
  return {
    opened: Number(s.opened) || 0,
    sent: Number(s.sent) || 0,
    received: Number(s.received) || 0,
  };
}

function formatCount(n, locale) {
  try {
    return new Intl.NumberFormat(locale).format(n);
  } catch {
    return String(n);
  }
}

/** What api.ui.setSidebarSection gets. A counter the user turned off has no row. */
export function sectionFor(stats, settings, i18n) {
  const t = (key) => i18n.t(key);
  const locale = i18n.getLocale ? i18n.getLocale() : 'en';
  return {
    title: t('section.title'),
    order: 10,
    rows: ROWS.filter((r) => !r.setting || settings?.[r.setting] !== false).map((r) => ({
      id: r.key,
      icon: r.icon,
      label: t(`row.${r.key}`),
      detail: formatCount(stats[r.key], locale),
      title: t(`row.${r.key}.title`),
    })),
    actions: [{ id: RESET_ACTION, label: t('action.reset'), icon: 'restore' }],
  };
}

/**
 * The counters of one browser profile. Counts go through storage one at a
 * time (read, add, write), so two open tabs add up instead of overwriting
 * each other; `onChange` hears the other tabs.
 */
export function createCounter(api, { onChange }) {
  let stats = readStats(null);
  let queue = Promise.resolve();
  /** Counts the account switches: storage is the new account's from then on. */
  let turn = 0;

  const apply = (next) => {
    stats = readStats(next);
    onChange(stats);
  };

  return {
    get stats() { return stats; },
    async load() {
      apply(await api.storage.get(STORAGE_KEY));
    },
    /** Another account: its own counts. */
    async switched() {
      const current = ++turn;
      const stored = await api.storage.get(STORAGE_KEY);
      if (current === turn) apply(stored);
    },
    /** Add one; a message (`id`) that was counted already, here or in another tab, is left out. */
    bump(field, id) {
      const heard = turn;
      queue = queue.then(async () => {
        const stored = await api.storage.get(STORAGE_KEY);
        if (heard !== turn) return;
        const seen = Array.isArray(stored?.seen) ? stored.seen : [];
        if (id && seen.includes(id)) return;
        const next = readStats(stored);
        next[field] += 1;
        const kept = id ? [...seen, id].slice(-MAX_SEEN) : seen;
        await api.storage.set(STORAGE_KEY, { ...next, ...(kept.length ? { seen: kept } : {}) });
        apply(next);
      }).catch((err) => api.log.warn('email-stats: could not count', err));
      return queue;
    },
    reset() {
      queue = queue.then(async () => {
        await api.storage.remove(STORAGE_KEY);
        apply(null);
      }).catch((err) => api.log.warn('email-stats: could not reset', err));
      return queue;
    },
    /** A write from another tab. */
    changed(value) {
      apply(value);
    },
  };
}
