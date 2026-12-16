// The background part: the buttons the host draws for the assistant (the
// Assistant button in the composer's bottom bar with Alt+A, the entries in
// the right-click menus on selected text, the notice on a phone's reader),
// opening the assistant's panel for them, what the composer is about for
// the chat, and whether a service is set up, so the buttons only show when
// they can work.
//
// Keeping current without polling: the administrator's settings come with
// api.config.onChange, the user's choices (and a key they connect, which
// saves the choices too) with api.storage.onChange. A request for the panel
// (a quick action from the right-click menu or the reader notice) is a
// storage key the panel hears through api.storage.onChange, also when the
// panel is open already.

import { registerGrammarChecker } from './underlines.js';
import { PREFS_KEY, loadSetup, syncChoices } from './assistant.js';
import { withStrings } from './i18n.js';
import { areaAllowed } from './config.js';
import { has } from './caps.js';
import { APP_PANEL, LAST_ACTIVE_EVERY_MS, LAST_ACTIVE_KEY, LAST_VISIT_KEY } from './areas/everywhere.js';

export const DRAFT_KEY = 'draft';
/** What the open composer is: { mode, inReplyToId, originalSubject, at } (onComposerOpen). */
export const COMPOSER_CONTEXT_KEY = 'composer:context';
export const COMPOSER_SURFACE = 'composer-toolbar-actions';
export const READER_SURFACE = 'reader-actions';
export const COMPOSER_MENU_SURFACE = 'composer-selection-menu';
export const READER_MENU_SURFACE = 'reader-selection-menu';
export const NOTICE_SURFACE = 'reader-notices';
export const COMPOSER_PANEL = 'composer-sidebar-right';
export const READER_PANEL = 'email-detail-sidebar';
export const ACTION_ID = 'assistant';
export const SHORTCUT = 'Alt+A';
/** Closed (or hidden) for longer than this, the webmail's next start is a new visit (Catch me up's "since"). */
const VISIT_GAP_MS = 2 * LAST_ACTIVE_EVERY_MS;

/** The saved transcript of a chat. */
export const chatKey = (mode, id) => `chat:${mode === 'composer' ? 'composer' : 'email'}:${id}`;
/** The reader's conversation: one for all messages, the panel stays while the user reads on. */
export const READER_CHAT_KEY = 'chat:reader';
/** A request from a button or menu entry for the panel to run: { action, text, at }. */
export const pendingKey = (mode, id) => `pending:${mode === 'composer' ? 'composer' : 'email'}:${id}`;

/** The right-click entries on selected text in the composer, in order. */
export const COMPOSER_MENU_ACTIONS = ['improve', 'grammar', 'shorter', 'translate', 'ask'];
/** The right-click entries on selected text in a message, in order. */
export const READER_MENU_ACTIONS = ['explain', 'translate', 'reply', 'ask'];
/** The quick actions of the reader notice on a phone, in order (the first is the main one). */
export const NOTICE_ACTIONS = ['summary', 'actions', 'replies'];
const MENU_ICONS = { improve: 'sparkles', grammar: 'text-spellcheck', shorter: 'text-decrease', translate: 'language', ask: 'message-circle', explain: 'help-circle', reply: 'arrow-back-up' };

export function createBackground(api, { now = () => Date.now() } = {}) {
  withStrings(api);
  const state = { configured: false, showInReader: true, everywhere: false, composerOpen: false };
  let shownActions = null;
  let loading = null;
  const t = (key, vars) => api.i18n.t(key, vars);

  async function syncActions() {
    // Only offered while a service is set up; only sent when that changes.
    const want = `${state.configured}:${state.showInReader}`;
    if (shownActions === want) return;
    shownActions = want;
    try {
      await Promise.all([
        api.ui.setActions(COMPOSER_SURFACE, state.configured
          ? [{ id: ACTION_ID, label: t('composer.open'), icon: 'sparkles', shortcut: SHORTCUT }]
          : []),
        api.ui.setActions(COMPOSER_MENU_SURFACE, state.configured
          ? COMPOSER_MENU_ACTIONS.map((action, i) => ({ id: action, label: t(`menu.${action}`), icon: MENU_ICONS[action], order: 10 + i }))
          : []),
        api.ui.setActions(READER_MENU_SURFACE, state.configured && state.showInReader
          ? READER_MENU_ACTIONS.map((action, i) => ({ id: action, label: t(`menu.${action}`), icon: MENU_ICONS[action], order: 10 + i }))
          : []),
        // The reader has the host's own panel button (in More on a phone); a
        // second one of the plugin's would open the same panel.
        api.ui.setActions(READER_SURFACE, []),
      ]);
    } catch (err) {
      shownActions = null;
      api.log?.warn?.('setActions failed', err?.message ?? err);
    }
  }

  /** Read the setup again: at start and when the admin's settings or the user's choices change. */
  async function refresh() {
    const run = (async () => {
      try {
        const setup = await loadSetup(api);
        state.configured = !!setup.endpoint;
        state.showInReader = setup.prefs.showInReader !== false;
        // The panel next to Calendar, Contacts, Files and Settings: the admin's switch, then the user's.
        state.everywhere = areaAllowed(setup.config ?? {}, 'everywhere') && setup.prefs.everywhere !== false;
      } catch {
        state.configured = false;
      }
      await syncActions();
      return state;
    })();
    loading = run;
    return run;
  }

  /**
   * Bring the panel up with a request for it: a quick action on `text`
   * (from a right-click or the reader notice), or just the focus ('ask').
   * On a phone the host opens the panel as a full-screen view.
   */
  async function openPanel(mode, id, request) {
    if (typeof id !== 'string' || !id) return false;
    try {
      await api.storage.set(pendingKey(mode, id), { ...request, at: now() });
    } catch { /* the panel then just opens */ }
    let open = null;
    try {
      open = mode === 'composer'
        ? await api.ui.openPanel(COMPOSER_PANEL, { composerId: id })
        : await api.ui.openPanel(READER_PANEL);
    } catch (err) {
      api.log?.warn?.('openPanel failed', err?.message ?? err);
    }
    if (open === true) return true;
    // No panel to take it (the composer closed meanwhile): the request goes.
    await api.storage.remove(pendingKey(mode, id)).catch(() => {});
    return false;
  }

  async function togglePanel(panel, options) {
    try {
      return await (options === undefined ? api.ui.togglePanel(panel) : api.ui.togglePanel(panel, options));
    } catch (err) {
      api.log?.warn?.('togglePanel failed', err?.message ?? err);
      return null;
    }
  }

  /**
   * Alt+A outside the composer: the panel of the view the user is in (the
   * app-side-panel of Calendar, Contacts, Files and Settings), else the one
   * next to the message. With a composer open the composer's own Alt+A has
   * it, so this one stays out.
   */
  async function shortcutToggle() {
    // Right after the page loads the first look may still be under way.
    if (!state.configured) await (loading ?? refresh());
    if (state.composerOpen || !state.configured) return;
    if (state.everywhere && has(api, 'sidePanel')) {
      // null: no such panel on screen (Mail).
      if ((await togglePanel(APP_PANEL)) !== null) return;
    }
    if (!state.showInReader) return;
    await togglePanel(READER_PANEL);
  }

  const forgetDraft = async () => {
    await api.storage.remove(DRAFT_KEY);
  };

  /** Chats and requests of closed composers are not kept. */
  async function forgetComposerChats() {
    try {
      const keys = await api.storage.keys();
      await Promise.all(keys.filter((k) => k.startsWith('chat:composer:') || k.startsWith('pending:composer:')).map((k) => api.storage.remove(k)));
    } catch { /* nothing to forget */ }
  }

  /** The per-message chats of versions before the one reader chat (chat:email:*), never read any more. */
  async function forgetOldReaderChats() {
    try {
      const keys = await api.storage.keys();
      await Promise.all(keys.filter((k) => k.startsWith('chat:email:')).map((k) => api.storage.remove(k)));
    } catch { /* nothing to forget */ }
  }

  /** The time the webmail was last in use: noted when the tab is hidden or closed. */
  const noteActive = () => { void Promise.resolve().then(() => api.storage.set(LAST_ACTIVE_KEY, now())).catch(() => {}); };

  /**
   * When the user was last here, for Catch me up: the time noted when the
   * webmail was last hidden or closed becomes the last visit at the next
   * start. A start soon after (a reload, another tab) is the same visit and
   * keeps it.
   */
  async function markVisit() {
    try {
      const last = await api.storage.get(LAST_ACTIVE_KEY);
      if (Number.isFinite(last) && now() - last > VISIT_GAP_MS) await api.storage.set(LAST_VISIT_KEY, last);
      await api.storage.set(LAST_ACTIVE_KEY, now());
    } catch { /* storage full or blocked: Catch me up then looks a day back */ }
  }

  return {
    state,
    refresh,
    openPanel,
    shortcutToggle,
    async activate() {
      // Drafts and chats left over from a closed tab are not kept.
      await forgetDraft();
      await forgetComposerChats();
      await forgetOldReaderChats();
      await api.storage.remove(COMPOSER_CONTEXT_KEY).catch(() => {});
      await syncChoices(api);
      await markVisit();
      await refresh();
      api.config.onChange(() => { void refresh(); });
      api.storage.onChange(PREFS_KEY, () => { void refresh(); });
      // The grammar check's suggestions can show as underlines in the
      // message. Only when the user runs the check.
      await registerGrammarChecker(api, t('composer.open'));
    },
    hooks: {
      onAction({ surface, actionId, context } = {}) {
        if (surface === COMPOSER_SURFACE && actionId === ACTION_ID) {
          if (typeof context?.composerId === 'string' && context.composerId) void togglePanel(COMPOSER_PANEL, { composerId: context.composerId });
        } else if (surface === COMPOSER_MENU_SURFACE) {
          void openPanel('composer', context?.composerId, { action: actionId, text: context?.selection?.text ?? '' });
        } else if (surface === READER_MENU_SURFACE) {
          void openPanel('reader', context?.emailId, { action: actionId, text: context?.selection?.text ?? '' });
        } else if (surface === NOTICE_SURFACE && NOTICE_ACTIONS.includes(actionId)) {
          void openPanel('reader', context?.emailId, { action: actionId });
        }
      },
      /**
       * A phone has no panel beside the message: a notice offers the quick
       * actions there, and their answers open in the panel's full-screen
       * view. Elsewhere the panel button does it.
       */
      onReaderNotices(_notices, { email, deviceType } = {}) {
        if (deviceType !== 'mobile' || !email?.id || !state.configured || !state.showInReader) return [];
        return [{
          id: 'assistant',
          icon: 'sparkles',
          title: t('reader.toolbar'),
          actions: NOTICE_ACTIONS.map((action, i) => ({ id: action, label: t(`reader.${action}`), ...(i === 0 ? { primary: true } : {}) })),
          dismissible: true,
        }];
      },
      // Only the subject: the panel reads the text itself from the composer.
      async onDraftChange(draft) {
        await api.storage.set(DRAFT_KEY, {
          subject: typeof draft?.subject === 'string' ? draft.subject : '',
          at: now(),
        });
      },
      // What the composer is about, for the chat (a reply knows its original).
      async onComposerOpen(ctx) {
        state.composerOpen = true;
        await api.storage.set(COMPOSER_CONTEXT_KEY, {
          mode: typeof ctx?.mode === 'string' ? ctx.mode : 'new',
          ...(typeof ctx?.inReplyToId === 'string' ? { inReplyToId: ctx.inReplyToId } : {}),
          ...(typeof ctx?.originalSubject === 'string' ? { originalSubject: ctx.originalSubject } : {}),
          at: now(),
        }).catch(() => {});
      },
      async onComposerClose() {
        state.composerOpen = false;
        await forgetDraft();
        await forgetComposerChats();
        await api.storage.remove(COMPOSER_CONTEXT_KEY).catch(() => {});
      },
      onVisibilityChange({ visible } = {}) {
        if (visible === false) noteActive();
      },
      onBeforeUnload() {
        noteActive();
      },
    },
    shouldShow: {
      reader: () => state.configured && state.showInReader,
      thread: (ctx) => state.configured && state.showInReader && Array.isArray(ctx?.emailIds) && ctx.emailIds.length > 1,
      composer: () => state.configured,
      view: () => state.configured && state.everywhere,
    },
  };
}
