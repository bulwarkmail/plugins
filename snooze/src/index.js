/**
 * Snooze for Bulwark Webmail.
 *
 * Puts a message aside until a time and brings it back to the Inbox then:
 * unread, at the top. The plugin moves the message into the snooze folder and
 * gives it a keyword with the time (see src/lib/keyword.js); a job on the
 * mail server (jmap-snooze) moves it back when the time has come. The plugin
 * itself never waits for anything, so snoozed mail comes back with the
 * browser closed.
 *
 *   - "Snooze…" on a message row (hover, right-click), in the open message's
 *     toolbar and in the selection toolbar.
 *   - On a snoozed message: "Change snooze…" and "Bring back now".
 *   - A badge with the due time on every snoozed row.
 */
const api = require('@plugin-host');
import { configOf, readConfig, readPrefs } from './lib/config.js';
import { dueOf, keywordPattern } from './lib/keyword.js';
import { bringBack, schedule, SnoozeError } from './lib/snooze.js';
import { formatWhen } from './lib/time.js';
import { makeDialog } from './lib/ui.js';

// ─── State of the background frame ──────────────────────────
let cfg = configOf({});
let cfgRead = null; // the admin's settings last read; null until they were
let prefs = readPrefs(api);

const t = (key, vars) => api.i18n.t(key, vars);
const whenText = (at, options) => formatWhen(at, prefs.zone, prefs.locale, { ...options, hour12: prefs.hour12 });

// ─── Slots ──────────────────────────────────────────────────
export const slots = {
  // The body of the dialog api.ui.openDialog opens.
  'plugin-dialog': { component: makeDialog(api) },
};

// ─── Actions ────────────────────────────────────────────────
// A message that is snoozed offers to change or end the snooze, one that is
// not offers to snooze. The host filters on the keyword, so the menu is right
// without the plugin looking at each row.
async function publishActions(pluginApi) {
  const pattern = keywordPattern(cfg.prefix);
  const mine = { accounts: ['personal'] };
  const snooze = { id: 'snooze', label: t('action.snooze'), icon: 'alarm-snooze', ...mine };
  const change = { id: 'change', label: t('action.change'), icon: 'clock-edit', ...mine, hasKeyword: pattern };
  const bringBackAction = { id: 'bring-back', label: t('action.bringBack'), icon: 'arrow-back-up', ...mine };

  const forOne = [{ ...snooze, notKeyword: pattern }, change, { ...bringBackAction, hasKeyword: pattern }];
  await pluginApi.ui.setActions('message-row-actions', forOne);
  await pluginApi.ui.setActions('reader-actions', forOne);
  // A selection can hold both kinds of message, so it always offers both.
  await pluginApi.ui.setActions('message-bulk-actions', [snooze, bringBackAction]);
}

/** Takes on the admin's settings; the actions and badges follow the keyword prefix. */
async function useConfig(pluginApi, next) {
  if (!next) return;
  cfgRead = next;
  const changed = next.prefix !== cfg.prefix;
  cfg = next;
  if (!changed) return;
  await publishActions(pluginApi);
  await pluginApi.ui.refreshRowBadges?.();
}

function report(result, total, at) {
  if (result.failed === 0) {
    api.toast.success(at
      ? t('toast.snoozed', { when: whenText(at, { long: true }) })
      : t('toast.broughtBack'));
  } else if (result.done === 0) {
    api.toast.error(t('toast.failed'));
  } else {
    api.toast.warning(t('toast.partial', { done: result.done, total, failed: result.failed }));
  }
}

function explain(error) {
  if (error instanceof SnoozeError && error.code === 'no-folder') {
    api.toast.error(t('toast.noFolder', { folder: error.detail }));
  } else if (error instanceof SnoozeError && error.code === 'no-inbox') {
    api.toast.error(t('toast.noInbox'));
  } else if (error instanceof SnoozeError && error.code === 'no-settings') {
    api.toast.error(t('toast.noSettings'));
  } else {
    api.log.error('snooze failed', error);
    api.toast.error(t('toast.failed'));
  }
}

async function ask(emailIds, accountId, change) {
  let current = null;
  if (change && emailIds.length === 1) {
    const email = await api.email.get(emailIds[0], accountId);
    current = dueOf(cfg.prefix, email?.keywords);
  }
  return api.ui.openDialog({
    title: t(change ? 'dialog.titleChange' : 'dialog.title'),
    slot: 'plugin-dialog',
    width: 440,
    extraProps: {
      count: emailIds.length,
      current,
      change,
      zone: prefs.zone,
      badZone: prefs.badZone,
      morningHour: prefs.morningHour,
      eveningHour: prefs.eveningHour,
      now: Date.now(),
    },
  });
}

// ─── Hooks ──────────────────────────────────────────────────
export const hooks = {
  async onAction({ actionId, context }) {
    const emailIds = context?.emailIds ?? (context?.emailId ? [context.emailId] : []);
    if (!emailIds.length || !['snooze', 'change', 'bring-back'].includes(actionId)) return;
    const accountId = context.accountId;
    try {
      const now = await readConfig(api, cfgRead);
      if (!now) throw new SnoozeError('no-settings');
      await useConfig(api, now);
      if (actionId === 'bring-back') {
        report(await bringBack(api, cfg, { emailIds, accountId }), emailIds.length, null);
      } else {
        const answer = await ask(emailIds, accountId, actionId === 'change');
        if (!answer?.at) return;
        report(await schedule(api, cfg, { emailIds, accountId, at: answer.at }), emailIds.length, answer.at);
      }
      await api.ui.refreshRowBadges?.();
    } catch (error) {
      explain(error);
    }
  },

  // The due time next to the subject of a snoozed message.
  onEmailListItemRender(badges, { email }) {
    const at = dueOf(cfg.prefix, email?.keywords);
    if (at === null) return undefined;
    return [
      ...badges,
      {
        key: 'snooze',
        label: whenText(at),
        title: t('badge.title', { when: whenText(at, { long: true }) }),
        icon: 'alarm-snooze',
        color: 'var(--color-info)',
      },
    ];
  },
};

// ─── Activate ───────────────────────────────────────────────
export async function activate(pluginApi) {
  cfgRead = await readConfig(pluginApi);
  cfg = cfgRead ?? configOf({});
  prefs = readPrefs(pluginApi);
  await publishActions(pluginApi);
  pluginApi.config?.onChange?.((admin) => {
    useConfig(pluginApi, configOf(admin)).catch((error) => pluginApi.log.warn('actions not renewed', error?.message ?? error));
  });
  // The labels follow the language; the badges follow the user's zone and clock.
  pluginApi.i18n.onLocaleChange(() => {
    prefs = readPrefs(pluginApi);
    pluginApi.ui.refreshRowBadges?.();
    publishActions(pluginApi).catch((error) => pluginApi.log.warn('actions not renewed', error?.message ?? error));
  });
  pluginApi.plugin.onSettingsChange(() => {
    prefs = readPrefs(pluginApi);
    pluginApi.ui.refreshRowBadges?.();
  });
}

