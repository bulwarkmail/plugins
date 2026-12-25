import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, ErrorState } from '@plugin-host/ui';
import { getApi, t, hostOf } from './host.js';
import { CONNECTION_KEY, clientFor, connectPersonal, rememberedConnection, resolveConnection } from '../lib/connection.js';
import { errorText } from '../lib/errors.js';

/**
 * The connection: `initial` (handed over by the background) or the state
 * remembered last, drawn at once, then checked with the server. It follows
 * changes made in another frame (the background, the settings page).
 */
export function useConnection(initial = null) {
  const [connection, setConnection] = useState(initial);
  const [checked, setChecked] = useState(false);
  const refresh = useCallback(async () => {
    try {
      setConnection(await resolveConnection(getApi()));
    } catch {
      // No answer: the connection seen last stays, its requests say what is wrong.
    } finally {
      setChecked(true);
    }
  }, []);
  useEffect(() => {
    const api = getApi();
    let live = true;
    if (!initial) void rememberedConnection(api).then((c) => { if (live && c) setConnection((now) => now || c); });
    void refresh();
    const off = api.storage.onChange?.(CONNECTION_KEY, () => { if (live) void rememberedConnection(api).then((c) => { if (live && c) setConnection(c); }); });
    return () => { live = false; if (typeof off === 'function') off(); };
  }, [refresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const base = connection?.state === 'connected' ? connection.base : '';
  const client = useMemo(() => (base ? clientFor(getApi(), connection) : null), [base]); // eslint-disable-line react-hooks/exhaustive-deps
  return { connection, client, checked, refresh };
}

/** Runs the host's "Connect" dialog. */
export function useConnect(connection, onConnected) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await connectPersonal(getApi(), connection?.suggestedServer || '');
      if (result.connected) onConnected?.(result.connection);
      else if (result.error) setError(result.error);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, connect };
}

/** Where the API key comes from, naming the admin's server when there is one. */
export function keyHint(connection) {
  return connection?.suggestedServer
    ? t('connect.hint_server', { host: hostOf(connection.suggestedServer) })
    : t('connect.hint');
}

/** "Connect Papra" where documents would be: why, and the button that connects. */
export function NotConnected({ connection, onConnected }) {
  const { busy, error, connect } = useConnect(connection, onConnected);
  return (
    <ErrorState
      compact
      icon="plug-connected-x"
      title={t('connect.title')}
      description={error ? errorText(t, error) : keyHint(connection)}
      actions={<Button busy={busy} onClick={connect}>{t('connect.button')}</Button>}
    />
  );
}

/** Something failed: what, and Try again. */
export function Failed({ title, error, onRetry }) {
  return <ErrorState compact title={title} description={errorText(t, error)} onRetry={onRetry} retryLabel={t('common.retry')} />;
}
