import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Button, DateField, DetailList, DetailRow, DialogButtons, EmptyState, Field, Heading, LinkButton, List, ListRow, Menu, Page, PageHeader,
  ProgressBar, Row, SearchInput, Skeleton, Stack, Text,
} from '@plugin-host/ui';
import { getApi, t, formatDate } from './host.js';
import { Failed, NotConnected, PickOne, TagPicker, useConnection, useTaxonomies } from './common.jsx';
import { RECENT_KEY } from '../lib/connection.js';
import { errorText, isSwitched } from '../lib/errors.js';
import { attachDocuments, attachToComposer, downloadDocument } from '../lib/documents.js';

const nameOf = (list, id) => list?.find((x) => x.id === id)?.name || '';
const EMPTY_FILTERS = { text: '', tags: [], correspondent: null, documentType: null, from: '', to: '' };
/** Wait this long after the last key press before searching. */
const SEARCH_DELAY_MS = 300;
const RECENT_FIELDS = ['id', 'title', 'correspondent', 'document_type', 'tags', 'created', 'original_file_name', 'mime_type', 'page_count'];

const isDefault = (f) => !f.text.trim() && !f.tags.length && f.correspondent == null && f.documentType == null && !f.from && !f.to;

function slim(doc) {
  const out = {};
  for (const k of RECENT_FIELDS) if (doc[k] !== undefined) out[k] = doc[k];
  return out;
}

/** The image itself for picture documents, else Paperless' thumbnail of the first page. */
function Preview({ client, doc }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let made = null;
    let cancelled = false;
    if (!client) return undefined;
    const load = /^image\//.test(doc.mime_type || '') ? client.preview(doc.id) : client.thumbnail(doc.id);
    load.then((p) => {
      if (cancelled) return;
      made = URL.createObjectURL(new Blob([p.data], { type: p.type }));
      setUrl(made);
    }).catch(() => { /* no preview: the details stand alone */ });
    return () => { cancelled = true; if (made) URL.revokeObjectURL(made); };
  }, [client, doc.id, doc.mime_type]);
  if (!url) return null;
  // The kit has no thumbnail yet: the picture at most 240 px wide, with the app's border colour.
  return (
    <img
      src={url}
      alt={t('browse.preview_of', { title: doc.title })}
      style={{ display: 'block', width: 240, maxWidth: '100%', height: 'auto', borderRadius: 6, border: '1px solid var(--color-border)' }}
    />
  );
}

/** One document: preview, details and text. The buttons sit in the page header or the dialog footer. */
function DocumentDetails({ client, doc, tax }) {
  const lines = String(doc.content || '').slice(0, 2000).split('\n').map((l) => l.trim()).filter(Boolean);
  const tagNames = (doc.tags || []).map((id) => nameOf(tax?.tags, id)).filter(Boolean).join(', ');
  return (
    <Stack gap={6}>
      <Row gap={6} align="start">
        <Preview client={client} doc={doc} />
        <DetailList>
          <DetailRow label={t('field.correspondent')}>{nameOf(tax?.correspondents, doc.correspondent) || '-'}</DetailRow>
          <DetailRow label={t('field.document_type')}>{nameOf(tax?.documentTypes, doc.document_type) || '-'}</DetailRow>
          <DetailRow label={t('field.created')}>{formatDate(doc.created) || '-'}</DetailRow>
          <DetailRow label={t('field.tags')}>{tagNames || '-'}</DetailRow>
          <DetailRow label={t('field.file')}>{doc.original_file_name || '-'}</DetailRow>
        </DetailList>
      </Row>
      {lines.length > 0 && (
        <div role="region" aria-label={t('browse.text')}>
          <Stack gap={2}>
            <Heading level={4}>{t('browse.text')}</Heading>
            <Text tone="muted" preLine>{lines.join('\n')}</Text>
          </Stack>
        </div>
      )}
    </Stack>
  );
}

/**
 * Search Paperless and use documents in mail. The app page (Page with a
 * header, at the app's content width; on a phone the app's own header names
 * it) and the "Browse documents" dialog (the same content, its buttons in
 * the dialog footer). Opened from a composer's Attach menu (`composerId`),
 * Attach adds the documents to that message instead of opening a new one;
 * `onClose(count)` then says how many went in. The newest documents seen
 * last are drawn at once and replaced by what Paperless has now.
 */
export function DocumentBrowser({ onClose, inDialog = false, composerId = '', connection: initial = null }) {
  const { connection, client, refresh } = useConnection(initial);
  const { tax } = useTaxonomies(client);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [results, setResults] = useState(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [open, setOpen] = useState(null);
  // id -> document, so what was ticked stays when another search replaces the list.
  const [picked, setPicked] = useState(() => new Map());
  const [progress, setProgress] = useState(null);
  const api = getApi();
  const attachedCount = useRef(0);
  const searchedOnce = useRef(false);
  const close = () => onClose?.(attachedCount.current);

  // What the list showed last on this server, until Paperless answers.
  const base = client?.base || '';
  useEffect(() => {
    if (!base) return undefined;
    let live = true;
    void api.storage.get(RECENT_KEY).then((value) => {
      if (live && value?.base === base && Array.isArray(value.results)) setResults((now) => now ?? value.results);
    }).catch(() => {});
    return () => { live = false; };
  }, [base]); // eslint-disable-line react-hooks/exhaustive-deps

  // Only the latest search may fill the list: an earlier, slower one must
  // not overwrite it.
  const seq = useRef(0);
  const run = useCallback(async (nextPage, f) => {
    if (!client) return;
    const mine = ++seq.current;
    setSearching(true);
    setError(null);
    try {
      const res = await client.searchDocuments(f, nextPage);
      if (mine !== seq.current) return;
      setResults((prev) => (nextPage === 1 ? res.results : [...(prev ?? []), ...res.results]));
      setHasMore(res.hasMore);
      setPage(nextPage);
      if (nextPage === 1 && isDefault(f)) void api.storage.set(RECENT_KEY, { base: client.base, results: res.results.map(slim) }).catch(() => {});
    } catch (err) {
      if (mine === seq.current) setError(err);
    } finally {
      if (mine === seq.current) setSearching(false);
    }
  }, [client]); // eslint-disable-line react-hooks/exhaustive-deps

  // Search as the user types or changes a filter, like the Files app's search box.
  const filterKey = JSON.stringify(filters);
  useEffect(() => {
    if (!client) return undefined;
    const delay = searchedOnce.current ? SEARCH_DELAY_MS : 0;
    searchedOnce.current = true;
    const timer = setTimeout(() => { void run(1, filters); }, delay);
    return () => clearTimeout(timer);
  }, [client, filterKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch) => { setOpen(null); setFilters((prev) => ({ ...prev, ...patch })); };
  const list = results ?? [];
  const pickedDocs = [...picked.values()];
  const filtered = !isDefault({ ...filters, text: '' });

  const failed = (err) => {
    setActionError(err);
    // The page of the account before is gone by then; a dialog says it itself.
    if (isSwitched(err) && !inDialog) api.toast.error(errorText(t, err));
  };

  const attach = async (docs) => {
    setProgress({ current: 1, total: docs.length });
    setActionError(null);
    const onProgress = (i, n) => setProgress({ current: i + 1, total: n });
    try {
      if (composerId) {
        // Documents already in the message leave the selection, so trying
        // again after a failure doesn't attach them twice.
        await attachToComposer(api, client, composerId, docs, {
          onProgress,
          onAttached: (doc) => {
            attachedCount.current++;
            setPicked((prev) => { const n = new Map(prev); n.delete(doc.id); return n; });
          },
        });
      } else {
        await attachDocuments(api, client, docs, onProgress);
      }
      if (inDialog) close();
    } catch (err) {
      failed(err);
    } finally {
      setProgress(null);
    }
  };

  const download = async (doc) => {
    setProgress({ current: 1, total: 1 });
    setActionError(null);
    try {
      await downloadDocument(api, client, doc);
    } catch (err) {
      failed(err);
    } finally {
      setProgress(null);
    }
  };

  const openInPaperless = (doc) => { void api.ui.openExternalUrl(client.documentUrl(doc.id)); };
  const attachLabel = (n) => {
    if (composerId) return n ? t('browse.attach_here_count', { count: n }) : t('browse.attach_here');
    return n ? t('browse.attach_count', { count: n }) : t('browse.attach');
  };
  const togglePick = (doc) => setPicked((prev) => { const n = new Map(prev); if (n.has(doc.id)) n.delete(doc.id); else n.set(doc.id, doc); return n; });

  const wrap = (header, body) => (inDialog
    ? <Stack gap={4}>{body}</Stack>
    : <Page wide>{header}{body}</Page>);
  // On a phone the app's header names the page; the kit leaves the title out then.
  const pageHeader = (actions) => <PageHeader title={t('page.title')} icon="archive" actions={actions || undefined} />;

  if (connection?.state === 'disconnected') {
    return wrap(pageHeader(), <NotConnected connection={connection} onConnected={() => refresh()} />);
  }
  if (connection?.state === 'error') {
    return wrap(pageHeader(), <Failed compact={inDialog} title={t('browse.unreachable')} error={connection.error} onRetry={refresh} />);
  }

  const status = (
    <>
      {actionError && <Failed title={t('browse.document_failed')} error={actionError} />}
      {progress && <ProgressBar value={progress.current / progress.total} label={t('browse.attaching', progress)} />}
    </>
  );

  // ─── One document ───
  if (open) {
    const back = () => setOpen(null);
    const subtitle = [nameOf(tax?.correspondents, open.correspondent), formatDate(open.created)].filter(Boolean).join(', ');
    if (inDialog) {
      return (
        <Stack gap={4}>
          <Stack gap={1}>
            <Heading level={3}>{open.title}</Heading>
            {subtitle && <Text tone="muted">{subtitle}</Text>}
          </Stack>
          {status}
          <DocumentDetails client={client} doc={open} tax={tax} />
          <DialogButtons
            buttons={[
              { id: 'back', label: t('browse.back'), variant: 'secondary' },
              { id: 'open', label: t('browse.open_in_paperless'), variant: 'secondary' },
              { id: 'download', label: t('browse.download'), variant: 'secondary', disabled: !!progress },
              { id: 'attach', label: attachLabel(0), variant: 'primary', busy: !!progress },
            ]}
            onClick={(id) => {
              if (id === 'back') back();
              else if (id === 'open') openInPaperless(open);
              else if (id === 'download') void download(open);
              else if (id === 'attach') void attach([open]);
            }}
          />
        </Stack>
      );
    }
    return (
      <Page wide>
        <Row>
          <Button variant="ghost" size="sm" icon="arrow-left" onClick={back}>{t('browse.back')}</Button>
        </Row>
        <Stack gap={1}>
          <Heading level={3}>{open.title}</Heading>
          {subtitle && <Text tone="muted">{subtitle}</Text>}
        </Stack>
        <Row gap={2}>
          <Button icon="paperclip" busy={!!progress} onClick={() => attach([open])}>{t('browse.attach')}</Button>
          <Button variant="secondary" icon="download" disabled={!!progress} onClick={() => download(open)}>{t('browse.download')}</Button>
          <Button variant="secondary" icon="external-link" onClick={() => openInPaperless(open)}>{t('browse.open_in_paperless')}</Button>
        </Row>
        {status}
        <DocumentDetails client={client} doc={open} tax={tax} />
      </Page>
    );
  }

  // ─── The list ───
  const selectionActions = picked.size > 0 && !inDialog && (
    <>
      <Button variant="ghost" onClick={() => setPicked(new Map())}>{t('browse.clear_selection')}</Button>
      <Button icon="paperclip" busy={!!progress} onClick={() => attach(pickedDocs)}>
        {t('browse.attach_count', { count: picked.size })}
      </Button>
    </>
  );

  const body = (
    <Stack gap={4}>
      <div role="search">
        <Row gap={2} wrap={false}>
          <div style={{ flex: '1 1 auto', minWidth: 0 }}>
            <SearchInput className="w-full" value={filters.text} onChange={(text) => set({ text })} label={t('browse.search_label')} placeholder={t('browse.search_placeholder')} />
          </div>
          <Button variant={showFilters || filtered ? 'secondary' : 'ghost'} icon="filter" aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>
            {t('browse.filters')}
          </Button>
        </Row>
      </div>
      {showFilters && tax && (
        <Stack gap={4}>
          <Row gap={4} fill>
            <PickOne label={t('field.correspondent')} items={tax.correspondents} value={filters.correspondent}
              onChange={(v) => set({ correspondent: v })} noneLabel={t('common.any')} />
            <PickOne label={t('field.document_type')} items={tax.documentTypes} value={filters.documentType}
              onChange={(v) => set({ documentType: v })} noneLabel={t('common.any')} />
          </Row>
          <Row gap={4} fill>
            <Field label={t('browse.from')}>
              <DateField value={filters.from} onChange={(from) => set({ from })} />
            </Field>
            <Field label={t('browse.to')}>
              <DateField value={filters.to} min={filters.from || undefined} onChange={(to) => set({ to })} />
            </Field>
          </Row>
          <TagPicker tags={tax.tags} value={filters.tags} onChange={(v) => set({ tags: v })} label={t('browse.with_tags')} />
          {filtered && (
            <Row>
              <LinkButton icon="x" onClick={() => set({ ...EMPTY_FILTERS, text: filters.text })}>{t('browse.clear_filters')}</LinkButton>
            </Row>
          )}
        </Stack>
      )}
      {status}
      {error && <Failed title={t('browse.list_failed')} error={error} onRetry={() => run(1, filters)} />}
      {results === null && !error && <Skeleton lines={8} label={t('common.loading')} />}
      {results !== null && list.length === 0 && !searching && !error && (
        <EmptyState compact icon="file-search" title={t('browse.none')} />
      )}
      {list.length > 0 && (
        <List label={t('browse.results')}>
          {list.map((doc) => (
            <ListRow
              key={doc.id}
              fileName={doc.original_file_name || `${doc.title}.pdf`}
              title={doc.title}
              // Date first, then who and what: one line under the title, which keeps the row's width on a phone.
              subtitle={[
                formatDate(doc.created),
                nameOf(tax?.correspondents, doc.correspondent),
                nameOf(tax?.documentTypes, doc.document_type),
                ...(doc.tags || []).map((id) => nameOf(tax?.tags, id)),
              ].filter(Boolean).join(', ')}
              checked={picked.has(doc.id)}
              onCheck={() => togglePick(doc)}
              checkLabel={t('browse.select', { title: doc.title })}
              onClick={() => setOpen(doc)}
              actions={(
                <Menu
                  variant="row"
                  label={t('browse.document_menu', { title: doc.title })}
                  items={[
                    { id: 'open', label: t('browse.open_in_paperless'), icon: 'external-link', onSelect: () => openInPaperless(doc) },
                    { id: 'download', label: t('browse.download'), icon: 'download', onSelect: () => { void download(doc); } },
                  ]}
                />
              )}
            />
          ))}
        </List>
      )}
      {hasMore && (
        <Row>
          <Button variant="secondary" busy={searching} onClick={() => run(page + 1, filters)}>{t('browse.more')}</Button>
        </Row>
      )}
      {inDialog && (
        <DialogButtons
          buttons={[
            { id: 'cancel', label: t('common.cancel'), variant: 'secondary' },
            { id: 'attach', label: attachLabel(picked.size), variant: 'primary', disabled: picked.size === 0, busy: !!progress },
          ]}
          onClick={(id) => {
            if (id === 'cancel') close();
            else if (id === 'attach') void attach(pickedDocs);
          }}
        />
      )}
    </Stack>
  );

  return wrap(pageHeader(selectionActions), body);
}
