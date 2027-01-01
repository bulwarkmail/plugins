// The connection state and what the user sees about it, shared by every slot.

import { createElement as h, useCallback, useEffect, useRef, useState } from 'react';
import {
  Button, ErrorState, Row, SettingRow, Skeleton, Spinner, Stack,
} from '@plugin-host/ui';
import {
  CONNECTION_KEY, adminServer, approveServer, disconnect, getConnection, pollLoginFlow, rememberedConnection, startLoginFlow,
} from '../lib/connection.js';
import { NcError, errorText, needsSignIn } from '../lib/errors.js';
import { hostOf } from '../lib/format.js';

/**
 * status: loading | disconnected | approving | waiting | connected | expired | error
 */
export function useConnection(api, { expired = false } = {}) {
  const [state, setState] = useState({ status: 'loading' });
  const flowRef = useRef(null);
  const mounted = useRef(true);

  // The state seen last draws at once; refresh() below replaces it.
  useEffect(() => {
    let live = true;
    if (!expired) {
      void rememberedConnection(api).then((seen) => {
        if (!live || !seen) return;
        setState((now) => (now.status !== 'loading' ? now : seen.connected ? { status: 'connected', conn: seen.conn } : { status: 'disconnected' }));
      });
    }
    // Disconnected elsewhere (Settings, another frame): follow.
    const off = api.storage.onChange?.(CONNECTION_KEY, ({ value }) => {
      if (live && value?.connected === false) setState((now) => (now.status === 'connected' ? { status: 'disconnected', fixed: now.fixed } : now));
    });
    return () => { live = false; if (typeof off === 'function') off(); };
  }, [api, expired]);

  const set = (next) => { if (mounted.current) setState(next); };

  const refresh = useCallback(async () => {
    let fixed = null;
    try {
      fixed = await adminServer(api);
      const conn = await getConnection(api, { fixedServer: fixed });
      set(conn ? { status: 'connected', conn, fixed } : { status: 'disconnected', fixed });
      return conn;
    } catch (err) {
      if (err instanceof NcError && err.code === 'wrong_server') set({ status: 'disconnected', fixed, error: err });
      else if (needsSignIn(err)) set({ status: 'expired', fixed, error: err });
      // A lookup that failed is no reason to close what is open: its own requests say what is wrong.
      else if (mounted.current) setState((now) => (now.status === 'connected' ? now : { status: 'error', fixed, error: err }));
      return null;
    }
  }, [api]);

  useEffect(() => {
    mounted.current = true;
    if (expired) {
      void adminServer(api).then((fixed) => set({ status: 'expired', fixed }));
    } else {
      void refresh();
    }
    return () => {
      mounted.current = false;
      flowRef.current?.abort();
    };
  }, [api, expired, refresh]);

  const connect = useCallback(async ({ suggestedServer } = {}) => {
    const fixed = await adminServer(api);
    set({ status: 'approving', fixed });
    const controller = new AbortController();
    flowRef.current?.abort();
    flowRef.current = controller;
    const restore = async () => {
      if (expired) set({ status: 'expired', fixed });
      else await refresh();
    };
    try {
      const origin = await approveServer(api, { fixedServer: fixed, suggestedServer: suggestedServer ?? state.conn?.origin });
      if (!origin) { await restore(); return null; }
      const flow = await startLoginFlow(api, origin);
      set({ status: 'waiting', fixed, origin, loginUrl: flow.loginUrl });
      await api.ui.openExternalUrl(flow.loginUrl).catch(() => {});
      await pollLoginFlow(api, flow, { signal: controller.signal });
      const conn = await refresh();
      if (conn) api.toast.success(api.i18n.t('connect.done', { host: hostOf(conn.origin) }));
      return conn;
    } catch (err) {
      if (err instanceof NcError && err.code === 'cancelled') { await restore(); return null; }
      set({ status: 'error', fixed, error: err });
      return null;
    } finally {
      if (flowRef.current === controller) flowRef.current = null;
    }
  }, [api, expired, refresh, state.conn]);

  const cancel = useCallback(() => { flowRef.current?.abort(); }, []);

  const signOut = useCallback(async () => {
    try {
      await disconnect(api);
    } catch (err) {
      api.toast.error(errorText(api.i18n.t, err));
    }
    await refresh();
  }, [api, refresh]);

  /** Disconnect this account and sign in again, so another Nextcloud account can be chosen. */
  const switchAccount = useCallback(async () => {
    const origin = state.conn?.origin;
    try {
      await disconnect(api);
    } catch (err) {
      api.toast.error(errorText(api.i18n.t, err));
      return null;
    }
    return connect({ suggestedServer: origin });
  }, [api, connect, state.conn]);

  /** Call with any error from a Nextcloud request: switches to "expired" when the password stopped working. */
  const report = useCallback((err) => {
    if (needsSignIn(err)) set({ status: 'expired', fixed: state.fixed, error: err });
  }, [state.fixed]);

  return { ...state, refresh, connect, cancel, signOut, switchAccount, report };
}

/** Title and text for a connection that isn't usable (yet). */
export function connectionMessage(t, c) {
  const fixedHost = c.fixed ? hostOf(c.fixed) : '';
  if (c.status === 'loading') return { icon: 'cloud', title: t('connect.checking') };
  if (c.status === 'approving') return { icon: 'cloud', title: t('connect.approving') };
  if (c.status === 'waiting') return { icon: 'external-link', title: t('composer.waiting'), text: t('connect.waiting', { host: hostOf(c.origin) }) };
  if (c.status === 'expired') return { icon: 'lock', title: t('connect.expiredTitle'), text: t('connect.expired') };
  if (c.status === 'error') return { icon: 'alert-triangle', title: t('error.unknown'), text: errorText(t, c.error) };
  const intro = c.error?.code === 'wrong_server' ? t('error.wrong_server_host', { host: fixedHost }) : t('connect.intro');
  return { icon: 'cloud', title: t('connect.title'), text: fixedHost ? `${intro} ${t('connect.server', { host: fixedHost })}` : intro };
}

/** The main button for a connection that isn't usable, or null. */
export function connectLabel(t, c) {
  if (c.status === 'disconnected' || c.status === 'error') return t('connect.button');
  if (c.status === 'expired') return t('connect.again');
  return null;
}

/**
 * The not-connected states for the page and dialog bodies: what is wrong
 * and the button that fixes it (Connect, Sign in again). While the state is
 * still being read, placeholder lines. With `actions: false` the buttons go
 * elsewhere (a dialog's footer).
 */
export function ConnectionEmpty({ api, connection, actions = true, compact = false }) {
  const t = api.i18n.t;
  const c = connection;
  if (c.status === 'loading') return h(Skeleton, { lines: 6, label: t('connect.checking') });
  const m = connectionMessage(t, c);
  let buttons = null;
  if (actions && c.status === 'waiting') {
    buttons = [
      h(Button, { key: 'reopen', variant: 'secondary', icon: 'external-link', onClick: () => void api.ui.openExternalUrl(c.loginUrl) }, t('connect.reopen')),
      h(Button, { key: 'cancel', variant: 'ghost', onClick: c.cancel }, t('common.cancel')),
    ];
  } else if (actions && connectLabel(t, c)) {
    buttons = h(Button, { icon: 'cloud', onClick: () => void c.connect() }, connectLabel(t, c));
  }
  return h(ErrorState, { icon: m.icon, title: m.title, description: m.text, actions: buttons, compact });
}

/**
 * The plugin's row in Settings while there is no working account: Connect,
 * the sign-in in progress, or Sign in again. A connected account the app
 * lists itself, with its own Disconnect (which revokes the app password
 * through onDisconnect), so the background stops offering this frame then.
 */
export function ConnectionSettings({ api, connection }) {
  const t = api.i18n.t;
  const c = connection;
  let row;
  if (c.status === 'connected') {
    return null;
  } else if (c.status === 'loading' || c.status === 'approving') {
    row = h(SettingRow, { label: connectionMessage(t, c).title }, h(Spinner, {}));
  } else if (c.status === 'waiting') {
    const m = connectionMessage(t, c);
    row = h(SettingRow, { label: m.title, description: m.text },
      h(Row, { gap: 2 },
        h(Button, { variant: 'secondary', onClick: () => void api.ui.openExternalUrl(c.loginUrl) }, t('connect.reopen')),
        h(Button, { variant: 'ghost', onClick: c.cancel }, t('common.cancel'))));
  } else {
    const m = connectionMessage(t, c);
    row = h(SettingRow, { label: m.title, description: m.text },
      h(Button, { onClick: () => void c.connect() }, connectLabel(t, c)));
  }
  return h(Stack, { gap: 2 }, row);
}
