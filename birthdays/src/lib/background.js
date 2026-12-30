// The background part: reads the contacts when the app starts, once a day
// and an hour after the last check (contacts change on other devices too),
// and soon after the user changes a contact here. Each run hands the host
// the sidebar rows, sends the reminders that are due and, when the user
// turned it on, brings the birthday events in the calendar up to date. A
// click on a reminder or a row opens a greeting.

import { calendarErrorText, syncCalendar } from './calendar-sync.js';
import { birthdaysFromContacts } from './contacts.js';
import { localToday } from './dates.js';
import { errorText } from './format.js';
import { greetingFor, sendGreeting } from './greeting.js';
import { birthdayForTag, dueReminders, markSent, notificationsFor } from './reminders.js';
import { MORE_ROW, RETRY_ACTION, rowId, sectionFor } from './section.js';
import { readSettings } from './settings.js';

/** Storage key of the record of sent reminders (synced across devices). */
export const SENT_KEY = 'sent';
/** Account-local fallback when the synced record no longer fits its 16 KB quota. */
export const LOCAL_SENT_KEY = 'sentLocal';
/** Contacts are read again after this long even when nothing happened. */
export const RECHECK_MS = 60 * 60 * 1000;
/** Wait after a contact change, so an import of many runs once. */
export const CHANGE_DELAY_MS = 3000;
/** Set while the calendar may hold events of this plugin (cleared after removing them). */
export const CALENDAR_KEY = 'calendarEvents';
/**
 * Another tab of this browser is syncing the calendar until this time (ms).
 * Short and renewed before every change, so a tab closed (or a plugin
 * reloaded) in the middle of a sync holds the others up only briefly.
 */
export const LOCK_KEY = 'calendarLock';
export const LOCK_MS = 30 * 1000;
/**
 * After an account switch reminders and the calendar wait this long: the
 * account's own settings arrive from the server a moment later, and without
 * them it could be reminded, or its birthday events added or removed,
 * against its choice.
 */
export const SWITCH_WAIT_MS = 10 * 1000;

export function createBackground(api, { now = () => new Date() } = {}) {
  let birthdays = [];
  let lastDay = null;
  let lastRunAt = 0;
  let running = null;
  let again = false;
  let timer = null;
  let calendarErrorShown = false;
  let laterRun = null;
  let loaded = false;
  let expanded = false;
  let readError = '';
  // Goes up when another account becomes the active one. Every host call
  // works on the account active at that moment, so a check that began before
  // a switch stops at its next step.
  let accountRun = 0;
  let settledAt = 0;

  /** Hands the host the sidebar rows; nothing before the first read, so no false "none". */
  function show() {
    if (!loaded && !readError) return;
    const section = sectionFor({
      birthdays, today: localToday(now()), settings: api.plugin.settings, i18n: api.i18n, expanded, error: loaded ? '' : readError,
    });
    Promise.resolve(api.ui.setSidebarSection(section)).catch((err) => api.log.warn('could not show the sidebar section', err));
  }

  /** Checks once more after `time` (ms). */
  function runAfter(time) {
    clearTimeout(laterRun);
    laterRun = setTimeout(() => { void run(); }, time - now().getTime() + 1000);
  }

  function mergeSent(synced, local) {
    const out = {};
    for (const src of [synced, local]) {
      for (const [key, rec] of Object.entries(src ?? {})) {
        if (!rec || typeof rec !== 'object') continue;
        const cur = out[key] ?? {};
        for (const field of ['last', 'soon', 'today']) {
          if (typeof rec[field] === 'string' && (!cur[field] || rec[field] > cur[field])) cur[field] = rec[field];
        }
        out[key] = cur;
      }
    }
    return out;
  }

  async function remind(today, stopped) {
    const settings = readSettings(api.plugin.settings);
    const [syncedSent, localSent] = await Promise.all([
      api.storage.get(SENT_KEY),
      api.storage.get(LOCAL_SENT_KEY),
    ]);
    if (stopped()) return;
    const sent = mergeSent(syncedSent, localSent);
    const due = dueReminders(birthdays, today, settings, sent);
    const next = markSent(sent, due, today, birthdays);
    // Recorded before they are shown: a second open tab reads the record
    // and stays quiet. Synced, so the account's other browsers do too; falls
    // back to a separate local-only key when the synced key hits its quota.
    try {
      await api.storage.set(SENT_KEY, next, { sync: true });
      if (localSent && !stopped()) await api.storage.remove(LOCAL_SENT_KEY).catch(() => {});
    } catch (err) {
      api.log.warn('could not sync the sent reminders; keeping a local copy', err);
      if (stopped()) return;
      await api.storage.set(LOCAL_SENT_KEY, next);
    }
    if (stopped()) return;
    for (const notification of notificationsFor(due, api.i18n)) {
      try {
        await api.notifications.show(notification);
      } catch (err) {
        api.log.warn('could not show a reminder', err);
      }
    }
  }

  async function calendar(today, stopped) {
    const { addToCalendar } = readSettings(api.plugin.settings);
    const hasEvents = (await api.storage.get(CALENDAR_KEY)) === true;
    if (stopped() || (!addToCalendar && !hasEvents)) return;
    const lockedUntil = Number(await api.storage.get(LOCK_KEY)) || 0;
    if (stopped()) return;
    if (lockedUntil > now().getTime()) {
      // Another tab is at it; look again once its lock runs out.
      runAfter(lockedUntil);
      return;
    }
    const beat = () => api.storage.set(LOCK_KEY, now().getTime() + LOCK_MS);
    await beat();
    if (stopped()) return;
    let failure = null;
    try {
      if (addToCalendar) await api.storage.set(CALENDAR_KEY, true);
      const result = await syncCalendar(api, { birthdays, today, enabled: addToCalendar, beat, stopped });
      failure = result.error;
      if (!stopped() && !failure && !addToCalendar) await api.storage.remove(CALENDAR_KEY);
    } catch (err) {
      failure = err;
    } finally {
      // After a switch the lock runs out by itself: the one in reach is the other account's.
      if (!stopped()) await api.storage.remove(LOCK_KEY);
    }
    if (stopped()) return;
    if (failure) {
      api.log.warn('calendar sync failed', failure);
      // Once per session: the next hourly try would only repeat it.
      if (!calendarErrorShown) {
        calendarErrorShown = true;
        api.toast.error(api.i18n.t('calendar.error', { reason: calendarErrorText(failure, api.i18n) }));
      }
    } else {
      calendarErrorShown = false;
    }
  }

  async function check() {
    const today = localToday(now());
    const mine = accountRun;
    const stopped = () => mine !== accountRun;
    try {
      const contacts = await api.contacts.list();
      if (stopped()) return;
      birthdays = birthdaysFromContacts(contacts);
    } catch (err) {
      if (stopped()) return;
      // No session yet, or the server is away: try again on the next tick.
      // Rows read earlier stay; without any, the section says why.
      api.log.warn('could not read the contacts', err);
      readError = errorText(err, api.i18n);
      show();
      return;
    }
    loaded = true;
    readError = '';
    lastDay = today;
    lastRunAt = now().getTime();
    show();
    if (settledAt > now().getTime()) {
      // The account was just switched: the rest waits for its settings.
      runAfter(settledAt);
      return;
    }
    try {
      await remind(today, stopped);
    } catch (err) {
      api.log.warn('could not update birthday reminders', err);
    }
    if (!stopped()) await calendar(today, stopped);
  }

  /** One check at a time; a request during a check runs one more after it. */
  async function run() {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        try {
          await check();
        } catch (err) {
          api.log.error('birthday check failed', err);
        }
      } while (again);
    })();
    try {
      await running;
    } finally {
      running = null;
    }
  }

  function runSoon() {
    clearTimeout(timer);
    timer = setTimeout(() => { void run(); }, CHANGE_DELAY_MS);
  }

  const hooks = {
    onAppReady: () => run(),
    onInterval: () => {
      const stale = localToday(now()) !== lastDay || now().getTime() - lastRunAt >= RECHECK_MS;
      return stale ? run() : undefined;
    },
    // The check under way belongs to the account before; the new one gets its own.
    onAccountSwitch: () => {
      accountRun += 1;
      settledAt = now().getTime() + SWITCH_WAIT_MS;
      lastDay = null;
      calendarErrorShown = false;
      clearTimeout(laterRun);
      // The rows of the account before go at once.
      birthdays = [];
      loaded = false;
      expanded = false;
      readError = '';
      Promise.resolve(api.ui.setSidebarSection(null)).catch((err) => api.log.warn('could not clear the sidebar section', err));
      return run();
    },
    onAfterContactCreate: runSoon,
    onAfterContactUpdate: runSoon,
    onAfterContactDelete: runSoon,
    onContactsImport: runSoon,
    // A click on a reminder for one contact opens a greeting to them.
    onNotificationClick: async ({ tag } = {}) => {
      if (typeof tag !== 'string' || !tag.startsWith('bday:')) return;
      if (!birthdays.length) await run();
      const birthday = birthdayForTag(birthdays, tag);
      if (birthday && greetingFor(birthday, api.i18n)) await sendGreeting(api, birthday);
    },
    // A click on a sidebar row: a greeting, "Show all" / "Show fewer", or "Try again".
    onAction: async ({ surface, actionId } = {}) => {
      if (surface !== 'sidebar-rows') return;
      if (actionId === MORE_ROW) {
        expanded = !expanded;
        show();
        return;
      }
      if (actionId === RETRY_ACTION) {
        await run();
        return;
      }
      const birthday = birthdays.find((b) => rowId(b.key) === actionId);
      if (!birthday) return;
      if (greetingFor(birthday, api.i18n)) await sendGreeting(api, birthday);
      else api.toast.info(api.i18n.t('greet.noAddress', { name: birthday.name }));
    },
    // Removing the plugin takes its birthday events out of the calendar.
    onUninstall: async () => {
      if ((await api.storage.get(CALENDAR_KEY)) !== true) return;
      try {
        await syncCalendar(api, { birthdays: [], today: localToday(now()), enabled: false });
      } catch (err) {
        api.log.warn('could not remove the birthday events', err);
      }
    },
  };

  return {
    hooks,
    activate() {
      api.i18n.onLocaleChange(() => { show(); });
      let addToCalendar = readSettings(api.plugin.settings).addToCalendar;
      api.plugin.onSettingsChange((settings) => {
        show();
        const next = readSettings(settings).addToCalendar;
        if (next === addToCalendar) return;
        addToCalendar = next;
        void run();
      });
      // Not awaited: the host waits for activate before it registers the
      // plugin, and reading the contacts can take a while.
      void run();
    },
    run,
    get birthdays() { return birthdays; },
  };
}
