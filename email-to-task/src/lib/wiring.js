// The plugin's buttons, the Task badge and the shortcut, separate from
// src/index.js so they can be tested with a fake api.

import { TASK_KEYWORD } from './mark-done.js';
import { rememberLogin } from './task-store.js';

export const SINGLE_SURFACES = ['message-row-actions', 'reader-actions'];
export const BULK_SURFACE = 'message-bulk-actions';
export const ACTION_ID = 'create-task';
export const BULK_ACTION_ID = 'create-tasks';

export function createWiring(initialApi) {
  let api = initialApi;
  let dialogOpen = false;
  let localeHooked = false;

  const t = (key, vars) => api.i18n.t(key, vars);

  async function publish() {
    const single = [{ id: ACTION_ID, label: t('action.create'), icon: 'checklist', order: 60 }];
    for (const surface of SINGLE_SURFACES) await api.ui.setActions(surface, single);
    await api.ui.setActions(BULK_SURFACE, [{ id: BULK_ACTION_ID, label: t('action.create_bulk'), icon: 'checklist', order: 60 }]);
    // The keyword travels with the message, so every device shows the badge.
    await api.ui.setKeywordBadges([{ keyword: TASK_KEYWORD, label: t('badge.label'), icon: 'checklist', tone: 'info', title: t('badge.has_task') }]);
  }

  /** Open the dialog for these messages. Not awaited by hooks: it waits for the user. */
  async function openDialog(emailIds, accountId) {
    const ids = (emailIds ?? []).filter((id) => typeof id === 'string' && id);
    if (!ids.length) {
      api.toast.info(t('shortcut.no_message'));
      return null;
    }
    if (dialogOpen) return null;
    dialogOpen = true;
    try {
      return await api.ui.openDialog({
        title: ids.length > 1 ? t('dialog.heading_many', { count: ids.length }) : t('dialog.heading'),
        slot: 'plugin-dialog',
        // A message of a team or shared mailbox is read and marked in its own account.
        extraProps: { emailIds: ids, ...(typeof accountId === 'string' && accountId ? { accountId } : {}) },
        width: 560,
      });
    } catch (err) {
      api.log.error('dialog failed', err);
      api.toast.error(t('error.unknown'));
      return null;
    } finally {
      dialogOpen = false;
    }
  }

  const hooks = {
    // Which login is active, for the links back to its messages.
    onAppReady: ({ accountId } = {}) => rememberLogin(api, accountId),
    onAccountSwitch: ({ accountId } = {}) => rememberLogin(api, accountId),
    onAction({ surface, actionId, context } = {}) {
      const accountId = context?.accountId;
      if (actionId === ACTION_ID && SINGLE_SURFACES.includes(surface)) {
        void openDialog(context?.emailId ? [context.emailId] : [], accountId);
      } else if (actionId === BULK_ACTION_ID && surface === BULK_SURFACE) {
        void openDialog(Array.isArray(context?.emailIds) ? context.emailIds : [], accountId);
      }
    },
  };

  return {
    hooks,
    async activate(next) {
      if (next) api = next;
      await publish();
      if (!localeHooked) {
        localeHooked = true;
        api.i18n.onLocaleChange?.(() => { void publish(); });
      }
    },
    /** The shortcut: the host says which message is open. */
    fromShortcut(context = {}) {
      void openDialog(context.emailId ? [context.emailId] : [], context.accountId);
    },
    openDialog,
  };
}
