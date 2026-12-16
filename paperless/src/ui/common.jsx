import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Combobox, ErrorState, Field } from '@plugin-host/ui';
import { getApi, t, hostOf } from './host.js';
import { CONNECTION_KEY, clientFor, connectPersonal, rememberedConnection, resolveConnection } from '../lib/connection.js';
import { errorText } from '../lib/errors.js';

/** The taxonomies seen last (names and matching rules, no documents). */
export const TAXONOMIES_KEY = 'taxonomies';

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
  const key = connection?.state === 'connected' ? `${connection.credentialId} ${connection.base}` : '';
  const client = useMemo(() => (key ? clientFor(getApi(), connection) : null), [key]); // eslint-disable-line react-hooks/exhaustive-deps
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

/** Where the token comes from, naming the admin's server when there is one. */
export function tokenHint(connection) {
  return connection?.suggestedServer
    ? t('connect.hint_server', { host: hostOf(connection.suggestedServer) })
    : t('connect.hint');
}

/** "Connect Paperless" where the documents would be: why, and the button that connects. */
export function NotConnected({ connection, onConnected }) {
  const { busy, error, connect } = useConnect(connection, onConnected);
  return (
    <ErrorState
      icon="plug-connected-x"
      title={t('connect.title')}
      description={error ? errorText(t, error) : tokenHint(connection)}
      actions={<Button busy={busy} onClick={connect}>{t('connect.button')}</Button>}
    />
  );
}

/** Something failed: what, why and Try again. */
export function Failed({ title, error, onRetry, compact = true }) {
  return <ErrorState compact={compact} title={title} description={errorText(t, error)} onRetry={onRetry} retryLabel={t('common.retry')} />;
}

/** A searchable combobox over Paperless objects, with an empty "none" entry. */
export function PickOne({ label, items, value, onChange, noneLabel, block = true, placeholder }) {
  const options = useMemo(() => [
    { value: '', label: noneLabel || t('common.none') },
    ...(items || []).map((it) => ({ value: String(it.id), label: it.name })),
  ], [items, noneLabel]);

  const handleChange = useCallback((v) => {
    onChange?.(v === '' ? null : Number(v));
  }, [onChange]);

  const strValue = value == null ? '' : String(value);

  return (
    <Field label={label}>
      <Combobox
        block={block}
        value={strValue}
        onChange={handleChange}
        options={options}
        ariaLabel={typeof label === 'string' ? label : undefined}
        placeholder={placeholder || noneLabel || t('common.none')}
      />
    </Field>
  );
}

/** Tags selector using multiselect Combobox. */
export function TagPicker({ tags, value = [], onChange, label }) {
  const options = useMemo(() => (tags || []).map((tag) => ({ value: String(tag.id), label: tag.name })), [tags]);
  const stringValues = useMemo(() => (value || []).map(String), [value]);
  const handleChange = useCallback((newVals) => {
    onChange?.(newVals.map(Number));
  }, [onChange]);
  const name = label || t('field.tags');
  if (!tags?.length) return null;
  return (
    <Field label={name}>
      <Combobox
        multiple
        block
        options={options}
        value={stringValues}
        onChange={handleChange}
        ariaLabel={name}
        placeholder={name}
      />
    </Field>
  );
}

function cleanTaxonomies(value) {
  if (!value || typeof value !== 'object') return null;
  const list = (l) => (Array.isArray(l) ? l.filter((x) => x && Number.isFinite(Number(x.id))) : []);
  return { tags: list(value.tags), correspondents: list(value.correspondents), documentTypes: list(value.documentTypes), storagePaths: list(value.storagePaths) };
}

/**
 * The taxonomies of a client: those seen last on the same server at once,
 * then Paperless' current ones.
 */
export function useTaxonomies(client) {
  const [tax, setTax] = useState(null);
  const [error, setError] = useState(null);
  const base = client?.base || '';
  useEffect(() => {
    if (!base) return undefined;
    let live = true;
    void getApi().storage.get(TAXONOMIES_KEY).then((value) => {
      if (live && value?.base === base) setTax((now) => now || cleanTaxonomies(value.lists));
    }).catch(() => {});
    return () => { live = false; };
  }, [base]);
  const load = useCallback(async () => {
    if (!client) return;
    setError(null);
    try {
      const lists = await client.taxonomies();
      setTax(lists);
      void getApi().storage.set(TAXONOMIES_KEY, { base: client.base, lists }).catch(() => {});
    } catch (err) {
      setError(err);
    }
  }, [client?.base, client?.credentialId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  return { tax, error, reload: load };
}
