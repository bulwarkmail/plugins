import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Button, DialogButtons, EmptyState, Field, List, ListRow, ProgressBar, Row, RowAction, SearchInput, Select, Skeleton, Stack, Text,
} from '@plugin-host/ui';
import { getApi, t, formatDate } from './host.js';
import { Failed, NotConnected, useConnection } from './common.jsx';
import { attachDocuments } from '../lib/documents.js';
import {
  PERSONAL, chooseOrganization, rememberOrganization, rememberOrganizations, rememberedOrganizations, storedOrganization,
} from '../lib/connection.js';
import { readRecent, writeRecent } from '../lib/recent.js';

/** Wait this long after the last key press before searching. */
const SEARCH_DELAY_MS = 300;

/** "Organization": a choice only when the user is in more than one. */
export function OrganizationPicker({ organizations, value, onChange }) {
  if (organizations.length < 2) return null;
  return (
    <Field label={t('settings.organization')}>
      <Select value={value} onChange={(v) => onChange(v)} options={organizations.map((o) => ({ value: o.id, label: o.name }))} />
    </Field>
  );
}

/** Date and tags under a document's name: the name keeps the row's width. */
function detailsOf(doc) {
  return [formatDate(doc.createdAt), doc.tags.map((tag) => tag.name).join(', ')].filter(Boolean).join(', ');
}

/**
 * The "From Papra" dialog: pick an organization, search, tick documents and
 * attach them to the composer `composerId`. `onClose(count)` says how many
 * went into the message. The newest documents seen last are drawn at once
 * and replaced by what Papra has now.
 */
export function Picker({ composerId, base, onClose }) {
  const { connection, client, refresh } = useConnection(base ? { state: 'connected', base, credentialId: PERSONAL } : null);
  const [organizations, setOrganizations] = useState([]);
  const [organizationId, setOrganizationId] = useState('');
  /** Raised by Try again: the organizations are asked for once more. */
  const [attempt, setAttempt] = useState(0);
  const [text, setText] = useState('');
  const [items, setItems] = useState(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(null);
  const [noOrganization, setNoOrganization] = useState(false);
  const [picked, setPicked] = useState(() => new Map());
  const [progress, setProgress] = useState(null);
  const attachedCount = useRef(0);
  const abortRef = useRef(null);
  const api = getApi();

  // The organizations seen last first, then Papra's list.
  useEffect(() => {
    let live = true;
    void (async () => {
      const known = await rememberedOrganizations(api);
      if (!live || !known.length) return;
      setOrganizations((now) => (now.length ? now : known));
      const id = chooseOrganization(known, await storedOrganization(api));
      if (live) setOrganizationId((now) => now || id);
    })();
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!client) return undefined;
    let live = true;
    void (async () => {
      try {
        const list = await client.organizations();
        if (!live) return;
        await rememberOrganizations(api, list);
        setOrganizations(list);
        setNoOrganization(list.length === 0);
        const stored = await storedOrganization(api);
        setOrganizationId((now) => (list.some((o) => o.id === now) ? now : chooseOrganization(list, stored)));
      } catch (err) {
        if (live) setError(err);
      }
    })();
    return () => { live = false; };
  }, [client, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // The documents seen last in this organization, until Papra answers.
  useEffect(() => {
    if (!organizationId) return undefined;
    let live = true;
    void readRecent(api, organizationId).then((recent) => { if (live && recent) setItems((now) => now ?? recent); });
    return () => { live = false; };
  }, [organizationId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Only the latest search may fill the list.
  const seq = useRef(0);
  const run = useCallback(async (index, q, orgId) => {
    if (!client || !orgId) return;
    const mine = ++seq.current;
    setSearching(true);
    setError(null);
    try {
      const res = await client.documents(orgId, { text: q, pageIndex: index });
      if (mine !== seq.current) return;
      setItems((prev) => (index === 0 ? res.items : [...(prev ?? []), ...res.items]));
      setHasMore(res.hasMore);
      setPageIndex(index);
      if (index === 0 && !q.trim()) void writeRecent(api, orgId, res.items);
    } catch (err) {
      if (mine === seq.current) setError(err);
    } finally {
      if (mine === seq.current) setSearching(false);
    }
  }, [client]); // eslint-disable-line react-hooks/exhaustive-deps

  // Typing waits for a pause; another organization loads at once.
  const shown = useRef('');
  useEffect(() => {
    if (!client || !organizationId) return undefined;
    const typed = shown.current === organizationId;
    shown.current = organizationId;
    const timer = setTimeout(() => { void run(0, text, organizationId); }, typed ? SEARCH_DELAY_MS : 0);
    return () => clearTimeout(timer);
  }, [client, text, organizationId]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => onClose?.(attachedCount.current);
  const toggle = (doc) => setPicked((prev) => {
    const next = new Map(prev);
    if (next.has(doc.id)) next.delete(doc.id); else next.set(doc.id, doc);
    return next;
  });
  const switchOrganization = (id) => {
    setOrganizationId(id);
    setItems(null);
    setPicked(new Map());
    void rememberOrganization(api, id);
  };

  const retry = () => {
    if (organizationId) { void run(0, text, organizationId); return; }
    setError(null);
    setAttempt((n) => n + 1);
  };

  const attach = async () => {
    const docs = [...picked.values()];
    if (!docs.length) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setProgress({ current: 1, total: docs.length });
    try {
      await attachDocuments(api, client, organizationId, composerId, docs, {
        signal: controller.signal,
        onProgress: (i, n) => setProgress({ current: i + 1, total: n }),
        // What is in the message leaves the selection, so trying again doesn't attach it twice.
        onAttached: (doc) => {
          attachedCount.current++;
          setPicked((prev) => { const next = new Map(prev); next.delete(doc.id); return next; });
        },
      });
      close();
    } catch (err) {
      if (err?.key !== 'error.cancelled') setError(err);
    } finally {
      abortRef.current = null;
      setProgress(null);
    }
  };

  if (connection?.state === 'disconnected') return <NotConnected connection={connection} onConnected={() => refresh()} />;
  if (noOrganization) return <EmptyState compact icon="folder" title={t('error.no_organization')} />;

  const nothing = items !== null && items.length === 0 && !searching && !error;
  return (
    <Stack gap={4}>
      <OrganizationPicker organizations={organizations} value={organizationId} onChange={switchOrganization} />
      <div role="search">
        <SearchInput className="w-full" value={text} onChange={setText} label={t('picker.search_label')} placeholder={t('picker.search_placeholder')} />
      </div>
      {error && !progress && <Failed title={t('picker.failed')} error={error} onRetry={retry} />}
      {progress && <ProgressBar value={progress.current / progress.total} label={t('picker.attaching', progress)} />}
      {progress && <Text tone="muted">{t('picker.attaching', progress)}</Text>}
      {nothing && <EmptyState compact icon="file-search" title={t('picker.none')} />}
      {items === null && !error && <Skeleton lines={6} label={t('common.loading')} />}
      {items !== null && items.length > 0 && (
        <List label={t('picker.results')}>
          {items.map((doc) => (
            <ListRow
              key={doc.id}
              fileName={doc.name}
              title={doc.name}
              subtitle={detailsOf(doc)}
              checked={picked.has(doc.id)}
              onCheck={() => toggle(doc)}
              onClick={() => toggle(doc)}
              actions={<RowAction icon="external-link" label={t('picker.open')} onClick={() => { void api.ui.openExternalUrl(client.documentUrl(organizationId, doc.id)); }} />}
            />
          ))}
        </List>
      )}
      {hasMore && (
        <Row>
          <Button variant="secondary" busy={searching} onClick={() => run(pageIndex + 1, text, organizationId)}>{t('picker.more')}</Button>
        </Row>
      )}
      <DialogButtons
        buttons={[
          { id: 'cancel', label: t('common.cancel'), variant: 'secondary' },
          { id: 'attach', label: picked.size ? t('picker.attach_count', { count: picked.size }) : t('picker.attach'), variant: 'primary', disabled: picked.size === 0 || !client, busy: !!progress },
        ]}
        onClick={(id) => {
          if (id === 'cancel') {
            if (abortRef.current) abortRef.current.abort();
            else close();
          } else if (id === 'attach') void attach();
        }}
      />
    </Stack>
  );
}
