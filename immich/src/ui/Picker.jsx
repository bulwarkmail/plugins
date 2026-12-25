import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, DialogButtons, EmptyState, Icon, ProgressBar, Row, SearchInput, Select, Skeleton, Stack, Text } from '@plugin-host/ui';
import { getApi, t, formatDate } from './host.js';
import { Failed, NotConnected, useConnection } from './common.jsx';
import { PERSONAL } from '../lib/connection.js';
import { attachAssets } from '../lib/media.js';
import { createQueue } from '../lib/queue.js';
import { readRecent, writeRecent } from '../lib/recent.js';

/** Wait this long after the last key press before searching. */
const SEARCH_DELAY_MS = 300;
/** Placeholders while the first page loads: about the room 30 photos take. */
const PLACEHOLDERS = 12;

// The kit has no media grid yet: a grid of square tiles, drawn with the
// app's own colour tokens.
const GRID = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: 6 };
const TILE = {
  position: 'relative', aspectRatio: '1 / 1', padding: 0, overflow: 'hidden', cursor: 'pointer', borderRadius: 6,
  border: '1px solid var(--color-border)', background: 'var(--color-muted)', color: 'var(--color-muted-foreground)',
};
const PICKED = { outline: '2px solid var(--color-primary)', outlineOffset: 1 };
const MARK = {
  position: 'absolute', insetInlineEnd: 6, top: 6, width: 22, height: 22, borderRadius: '50%', display: 'flex',
  alignItems: 'center', justifyContent: 'center', background: 'var(--color-primary)', color: 'var(--color-primary-foreground)',
};
const VIDEO = { ...MARK, insetInlineEnd: 'auto', insetInlineStart: 6, top: 'auto', bottom: 6, background: 'var(--color-foreground)', color: 'var(--color-background)', opacity: 0.8 };

/** One photo or video as a tile: its thumbnail, a tick when picked. */
function Tile({ asset, picked, onToggle, load }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let made = null;
    let cancelled = false;
    load(asset.id).then((thumb) => {
      if (cancelled || !thumb) return;
      made = URL.createObjectURL(new Blob([thumb.data], { type: thumb.type }));
      setUrl(made);
    }).catch(() => { /* no thumbnail: the name stands alone */ });
    return () => { cancelled = true; if (made) URL.revokeObjectURL(made); };
  }, [asset.id, load]);
  const label = [asset.name, asset.kind === 'video' ? t('picker.video') : '', formatDate(asset.takenAt, asset)].filter(Boolean).join(', ');
  return (
    <button type="button" aria-pressed={picked} aria-label={label} title={label} onClick={onToggle} style={picked ? { ...TILE, ...PICKED } : TILE}>
      {url
        ? <img src={url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
        : <span style={{ display: 'block', padding: 6, wordBreak: 'break-all' }}><Text tone="muted" size="xs">{asset.name}</Text></span>}
      {asset.kind === 'video' && <span aria-hidden="true" style={VIDEO}><Icon name="player-play" size="xs" /></span>}
      {picked && <span aria-hidden="true" style={MARK}><Icon name="check" size="sm" /></span>}
    </button>
  );
}

function Placeholders() {
  return (
    <div style={GRID} aria-busy="true">
      {Array.from({ length: PLACEHOLDERS }, (_, i) => (
        <div key={i} style={{ aspectRatio: '1 / 1' }}><Skeleton shape="block" height="100%" label={i === 0 ? t('common.loading') : undefined} /></div>
      ))}
    </div>
  );
}

/**
 * The "From Immich" dialog: search or pick an album, tick photos and videos,
 * attach them to the composer `composerId`. `onClose(count)` says how many
 * went into the message. The newest photos seen last are drawn at once and
 * replaced by what Immich has now.
 */
export function Picker({ composerId, base, onClose }) {
  const { connection, client, refresh } = useConnection(base ? { state: 'connected', base, credentialId: PERSONAL } : null);
  const [albums, setAlbums] = useState([]);
  const [text, setText] = useState('');
  const [albumId, setAlbumId] = useState('');
  const [items, setItems] = useState(null);
  const [nextPage, setNextPage] = useState(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(null);
  const [picked, setPicked] = useState(() => new Map());
  const [progress, setProgress] = useState(null);
  const attachedCount = useRef(0);
  const abortRef = useRef(null);
  const queue = useMemo(() => createQueue(4), [client]); // eslint-disable-line react-hooks/exhaustive-deps
  const api = getApi();

  const loadThumb = useCallback((id) => queue.run(() => client.thumbnail(id)), [client, queue]);

  // What was there last time, until Immich answers.
  useEffect(() => {
    let live = true;
    void readRecent(api).then((recent) => {
      if (!live || !recent) return;
      setItems((now) => now ?? recent.items);
      setAlbums((now) => (now.length ? now : recent.albums));
    });
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!client) return;
    client.albums().then(setAlbums).catch(() => setAlbums([]));
  }, [client]);

  // Only the latest search may fill the grid.
  const seq = useRef(0);
  const run = useCallback(async (pageNumber, q, album) => {
    if (!client) return;
    const mine = ++seq.current;
    setSearching(true);
    setError(null);
    try {
      const res = await client.assets({ text: q, albumId: album, pageNumber });
      if (mine !== seq.current) return;
      setItems((prev) => (pageNumber === 1 ? res.items : [...(prev ?? []), ...res.items]));
      setNextPage(res.nextPage);
      if (pageNumber === 1 && !q.trim() && !album) void writeRecent(api, { items: res.items });
    } catch (err) {
      if (mine === seq.current) setError(err);
    } finally {
      if (mine === seq.current) setSearching(false);
    }
  }, [client]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (albums.length) void writeRecent(api, { albums }); }, [albums]); // eslint-disable-line react-hooks/exhaustive-deps

  // Typing waits for a pause; another album loads at once.
  const shown = useRef(null);
  useEffect(() => {
    if (!client) return undefined;
    const typed = shown.current !== null && shown.current === albumId;
    shown.current = albumId;
    const timer = setTimeout(() => { void run(1, text, albumId); }, typed ? SEARCH_DELAY_MS : 0);
    return () => clearTimeout(timer);
  }, [client, text, albumId]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => onClose?.(attachedCount.current);
  const toggle = (asset) => setPicked((prev) => {
    const next = new Map(prev);
    if (next.has(asset.id)) next.delete(asset.id); else next.set(asset.id, asset);
    return next;
  });

  const attach = async () => {
    const assets = [...picked.values()];
    if (!assets.length) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setProgress({ current: 1, total: assets.length });
    try {
      await attachAssets(api, client, composerId, assets, {
        signal: controller.signal,
        onProgress: (i, n) => setProgress({ current: i + 1, total: n }),
        // What is in the message leaves the selection, so trying again doesn't attach it twice.
        onAttached: (asset) => {
          attachedCount.current++;
          setPicked((prev) => { const next = new Map(prev); next.delete(asset.id); return next; });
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

  const albumOptions = [{ value: '', label: t('picker.all') }, ...albums.map((a) => ({ value: a.id, label: a.name }))];
  const nothing = items !== null && items.length === 0 && !searching && !error;
  return (
    <Stack gap={4}>
      <div role="search">
        <Row gap={2} wrap>
          <div style={{ flex: '1 1 14rem', minWidth: 0 }}>
            <SearchInput className="w-full" value={text} onChange={setText} label={t('picker.search_label')} placeholder={t('picker.search_placeholder')} />
          </div>
          {albums.length > 0 && (
            <Select value={albumId} onChange={(v) => setAlbumId(v)} options={albumOptions} aria-label={t('picker.album')} />
          )}
        </Row>
      </div>
      {error && !progress && <Failed title={t('picker.failed')} error={error} onRetry={() => run(1, text, albumId)} />}
      {progress && <ProgressBar value={progress.current / progress.total} label={t('picker.attaching', progress)} />}
      {progress && <Text tone="muted">{t('picker.attaching', progress)}</Text>}
      {nothing && <EmptyState compact icon="photo" title={t('picker.none')} />}
      {items === null && !error && <Placeholders />}
      {items !== null && items.length > 0 && (
        <div role="group" aria-label={t('picker.results')} aria-busy={searching || undefined} style={GRID}>
          {items.map((asset) => (
            <Tile key={asset.id} asset={asset} picked={picked.has(asset.id)} onToggle={() => toggle(asset)} load={loadThumb} />
          ))}
        </div>
      )}
      {nextPage && (
        <Row>
          <Button variant="secondary" busy={searching} onClick={() => run(nextPage, text, albumId)}>{t('picker.more')}</Button>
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

