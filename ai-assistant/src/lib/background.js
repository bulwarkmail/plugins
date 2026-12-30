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
import { PREFS_KEY, loadSetup, localKey, syncChoices } from './assistant.js';
import { withStrings } from './i18n.js';
import { areaAllowed } from './config.js';
import { subjectOf } from './draft.js';
import { has } from './caps.js';
import { ACCOUNT_KEY } from './accounts.js';
import { APP_PANEL, LAST_ACTIVE_EVERY_MS, LAST_ACTIVE_KEY, LAST_VISIT_KEY } from './areas/everywhere.js';

/** What a composer is about: { mode, inReplyToId, originalSubject, at } (onComposerOpen), by the composer's id. */
export const composerContextKey = (id) => `composer:context:${id}`;
/** Keys of versions that kept one draft and one composer for every tab. */
const OLD_DRAFT_KEYS = ['draft', 'composer:context'];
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

/** What is kept of a composer that has not closed (its tab went away) is dropped after this long. */
export const COMPOSER_KEPT_MS = 24 * 60 * 60_000;

/** A composer's id may come this long before its onComposerOpen (other plugins are told first). */
const ID_FIRST_MS = 5_000;

/** A subject without "Re:", "Fwd:" and the like, to tell which message a reply is to. */
const bareSubject = (subject) => String(subject ?? '').replace(/^(?:\s*\p{L}{1,8}(?:\[\d+\])?\s*[:：])+/u, '').trim().toLowerCase();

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
  // This tab's composers: id → { context, at, moved }: what it is about (null
  // while that isn't known), when its id came, and whether the context is that
  // of a composer it seems to continue.
  const composers = new Map();
  // What composers that opened are about, until their ids are known. A folded
  // panel gives no id, so a composer may close while it is still here; `mixed`
  // once that may have left another composer's.
  let waiting = [];
  let mixed = false;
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

  /** Drop what is kept of a composer: its chat, a request for it and what it is about. */
  const forgetComposer = (id) => Promise.all([chatKey('composer', id), pendingKey('composer', id), composerContextKey(id)]
    .map((key) => Promise.resolve(api.storage.remove(key)).catch(() => {})));

  /** Whether a composer of this tab is still open. */
  const isOpen = async (id) => {
    try { return !!(await api.composer.getBody(id)); } catch { return false; }
  };

  /** Note what a composer is about. Storage is shared by all tabs, so it is kept under the composer's id. */
  function keepContext(id, context, moved = false) {
    waiting = waiting.filter((c) => c !== context);
    if (!waiting.length) mixed = false;
    composers.set(id, { ...composers.get(id), context, moved });
    void Promise.resolve(api.storage.set(composerContextKey(id), context)).catch(() => {});
  }

  /** Find what a composer is about by its subject, when the order doesn't say it. Nothing is kept when that is not clear either. */
  async function findContext(id) {
    const subject = bareSubject(await subjectOf(api, id));
    const unknown = () => composers.has(id) && !composers.get(id).context;
    const fits = (context) => !!subject && bareSubject(context?.originalSubject) === subject;
    if (!unknown()) return;
    const found = waiting.filter(fits);
    if (found.length === 1) keepContext(id, found[0]);
    if (found.length) return;
    // The webmail moved a composer (another layout): the old id is gone, and this is still the same message.
    const gone = [];
    for (const [other, { context }] of [...composers]) {
      if (other !== id && fits(context) && !(await isOpen(other))) gone.push(other);
    }
    const context = gone.length === 1 ? composers.get(gone[0])?.context : null;
    if (!context || !unknown()) return;
    keepContext(id, context, true);
    composers.delete(gone[0]);
    await forgetComposer(gone[0]);
  }

  /**
   * The webmail asks for a composer whether its panel shows, with the
   * composer's id, which onComposerOpen doesn't have.
   */
  function noteComposer(id) {
    if (typeof id !== 'string' || !id || composers.has(id)) return;
    composers.set(id, { context: null, at: now(), moved: false });
    if (waiting.length === 1 && !mixed) keepContext(id, waiting[0]);
    else void findContext(id);
  }

  /** What closed tabs left of their composers; other tabs' open composers keep theirs. */
  async function forgetOldComposers() {
    await Promise.all(OLD_DRAFT_KEYS.map((key) => Promise.resolve(api.storage.remove(key)).catch(() => {})));
    try {
      const keys = (await api.storage.keys()).filter((k) => ['chat:composer:', 'pending:composer:', 'composer:context:'].some((prefix) => k.startsWith(prefix)));
      await Promise.all(keys.map(async (key) => {
        const at = (await api.storage.get(key))?.at;
        if (!(now() - at < COMPOSER_KEPT_MS)) await api.storage.remove(key);
      }));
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
      await forgetOldComposers();
      await forgetOldReaderChats();
      await syncChoices(api);
      await markVisit();
      await refresh();
      api.config.onChange(() => { void refresh(); });
      api.storage.onChange(PREFS_KEY, () => { void refresh(); });
      api.storage.onChange(localKey(PREFS_KEY), () => { void refresh(); });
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
      // What the composer is about, for the chat (a reply knows its original).
      onComposerOpen(ctx) {
        state.composerOpen = true;
        const context = {
          mode: typeof ctx?.mode === 'string' ? ctx.mode : 'new',
          ...(typeof ctx?.inReplyToId === 'string' ? { inReplyToId: ctx.inReplyToId } : {}),
          ...(typeof ctx?.originalSubject === 'string' ? { originalSubject: ctx.originalSubject } : {}),
          at: now(),
        };
        const early = [...composers].filter(([, c]) => (!c.context || c.moved) && now() - c.at < ID_FIRST_MS);
        if (early.length === 1 && !waiting.length) keepContext(early[0][0], context);
        else waiting.push(context);
      },
      // Chats and requests of closed composers are not kept.
      async onComposerClose() {
        state.composerOpen = false;
        let known = false;
        await Promise.all([...composers.keys()].map(async (id) => {
          if (await isOpen(id)) {
            state.composerOpen = true;
            return;
          }
          known = true;
          composers.delete(id);
          await forgetComposer(id);
        }));
        // It closed before its id was known: the oldest, when several wait.
        if (!known && waiting.length) {
          waiting.shift();
          mixed = waiting.length > 0;
        }
      },
      // The choices and chats are each account's own: the open panels start anew (they hear the key).
      async onAccountSwitch({ accountId } = {}) {
        if (!accountId) return;
        try {
          await api.storage.set(ACCOUNT_KEY, { accountId, at: now() });
        } catch (err) {
          api.log?.warn?.('could not note the account', err?.message ?? err);
        }
        await refresh();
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
      composer: (ctx) => {
        noteComposer(ctx?.composerId);
        return state.configured;
      },
      view: () => state.configured && state.everywhere,
    },
  };
}
