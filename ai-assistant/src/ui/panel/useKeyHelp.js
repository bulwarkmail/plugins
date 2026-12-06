// "Change key" for the chat panel: what the error card of an answer offers
// when another key is the fix (lib/key-help.js), the dialog its button
// opens (KeyDialog.jsx), and what happens after the user chose.
//
// - Only for me: the webmail asks for the key in its own dialog, the choice
//   is saved as the settings page saves it, and the question is asked again.
// - For everyone: the plugin's page in the admin area opens in a new tab.
//   When the user comes back to this tab the question is asked again by
//   itself, unless the failed answer already did something (asking again
//   would do it twice): then the card's "Try again" is left to the user.

import { useCallback, useEffect, useRef, useState } from 'react';
import { loadSetup, savePrefs } from '../../lib/assistant.js';
import { OWN_CREDENTIALS, adminProviders, hostOf } from '../../lib/config.js';
import { adminSessionOpen, connectOwnKey, isKeyError, keyChoices, ownDefaults } from '../../lib/key-help.js';
import { keyDialogTitle } from '../KeyDialog.jsx';

/** Whether an answer already did something, or waits to: asking again would do it a second time. */
const didSomething = (turn) => (turn.steps ?? []).some((s) => s.action && ['done', 'waiting', 'running'].includes(s.action.state));

/**
 * api, t, setup, turns: the chat's. applySetup(next): take a freshly loaded
 * setup. retry(turn): ask a failed question again (it reads the setup
 * fresh). inDialog: the panel is itself in a plugin dialog (a phone), where
 * a second dialog can't open: the card then only says whose key it was.
 *
 * Returns { forTurn(turn), forSetup() }: what ErrorMessage's `keyHelp` and
 * the "not set up" screen get, or null.
 */
export function useKeyHelp({ api, t, setup, turns, applySetup, retry, inDialog = false }) {
  const [adminSession, setAdminSession] = useState(false);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const retryRef = useRef(retry);
  retryRef.current = retry;
  const applyRef = useRef(applySetup);
  applyRef.current = applySetup;
  // Set while the admin area is open in another tab: { turnId } (null: nothing was set up).
  const awaiting = useRef(null);
  const busy = useRef(false);

  const failed = turns.some((turn) => turn.status === 'error' && isKeyError(turn.error?.code));
  const needed = failed || (!!setup && !setup.endpoint);

  /** The question again, or (nothing was set up) the panel with what is set up now. */
  const again = useCallback(async (turnId) => {
    if (turnId) {
      const turn = turnsRef.current.find((x) => x.id === turnId && x.status === 'error');
      if (turn) await retryRef.current(turn);
      return;
    }
    const fresh = await loadSetup(api).catch(() => null);
    if (fresh) applyRef.current(fresh);
  }, [api]);

  // Whether an admin session is open here: asked when a card needs it, and
  // again when the user comes back to the tab (they may have signed in to
  // the admin area, or changed the key there).
  useEffect(() => {
    if (!needed) return undefined;
    let live = true;
    const check = () => { void adminSessionOpen(api).then((open) => { if (live) setAdminSession(open); }); };
    check();
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      check();
      const waiting = awaiting.current;
      if (!waiting) return;
      awaiting.current = null;
      const turn = waiting.turnId ? turnsRef.current.find((x) => x.id === waiting.turnId) : null;
      // Asking again costs one request and repeats nothing the answer did.
      if (!waiting.turnId || (turn && turn.status === 'error' && !didSomething(turn))) void again(waiting.turnId);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [api, needed, again]);

  const change = useCallback(async (turn, choices) => {
    if (busy.current) return;
    busy.current = true;
    const turnId = turn?.id ?? null;
    try {
      const usingOwn = setup?.endpoint?.own === true;
      const result = await api.ui.openDialog({
        title: keyDialogTitle(t, choices),
        slot: 'plugin-dialog',
        width: 480,
        extraProps: {
          keyDialog: {
            ...choices,
            defaults: ownDefaults(setup),
            // Back to the administrator's key, when there is one to go back to.
            canStop: choices.whose === 'own' && usingOwn && adminProviders(setup?.config ?? {}).length > 0,
          },
        },
      });
      if (!result || typeof result !== 'object') return;
      if (result.action === 'own' && result.own) {
        let done;
        try {
          done = await connectOwnKey(api, result.own);
        } catch (err) {
          api.log?.warn?.('could not connect the key', err?.message ?? err);
          api.toast.error(t('settings.connect_failed'));
          return;
        }
        // The user closed the webmail's dialog: nothing changed.
        if (!done.connected) return;
        api.toast.success(t('settings.connected', { host: hostOf(done.origin) }));
        await again(turnId);
      } else if (result.action === 'stop' && usingOwn) {
        await api.proxy.disconnect(OWN_CREDENTIALS[setup.endpoint.provider]);
        await savePrefs(api, { useOwn: false });
        api.toast.success(t('settings.disconnected'));
        await again(turnId);
      } else if (result.action === 'everyone') {
        if (result.opened === false) api.toast.error(t('key.all.failed'));
        else awaiting.current = { turnId };
      }
    } catch (err) {
      api.log?.warn?.('change key failed', err?.message ?? err);
    } finally {
      busy.current = false;
    }
  }, [api, t, setup, again]);

  const help = (code, turn) => {
    const choices = keyChoices({ code, error: turn?.error, setup, adminSession });
    if (!choices) return null;
    const can = choices.dialog && !inDialog && typeof api.ui?.openDialog === 'function';
    return { ...choices, onChange: can ? () => void change(turn, choices) : undefined };
  };

  return {
    /** For the error card of a failed answer. */
    forTurn: (turn) => (turn?.status === 'error' ? help(turn.error?.code, turn) : null),
    /** For the panel's "not set up" screen. */
    forSetup: () => help('not_configured', null),
  };
}
