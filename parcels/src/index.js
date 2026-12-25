// Package tracking: finds tracking numbers in mail, shows their live status
// in the reader, lists parcels on their way in the sidebar and notifies when
// a status changes. Logic lives in ./lib (plain modules, unit-tested); this
// file wires it to the host.
//
// Everything but the parcel and add dialogs is drawn by the host from data:
// - a reader notice per parcel a message mentions (onReaderNotices), from
//   what is stored, then updated after a quiet lookup;
// - the Deliveries section as sidebar rows, with Refresh and Add as header
//   buttons (api.ui.setSidebarSection), kept current by api.storage.onChange.

import host from '@plugin-host';
import { detectParcels } from './lib/detect.js';
import { applyOutcome, CARD_REFRESH_MS, followedAgain, getParcel, listParcels, PREFIX, rememberParcels, saveParcel, visibleParcels } from './lib/parcels.js';
import { getBackground } from './lib/runtime.js';
import { createTracker } from './lib/tracking.js';
import { parcelForRow, parcelName, readerNotices, sidebarSection } from './lib/surfaces.js';
import { PluginDialog } from './ui/dialog.js';

const DIALOG_WIDTH = 440;
const bg = () => getBackground(host);
const t = (key, vars) => host.i18n.t(key, vars);
/** Date and time in the user's format and 12/24-hour setting. */
const formatWhen = (d) => host.i18n.formatDate(d, { dateStyle: 'medium', timeStyle: 'short', hour12: host.i18n.hour12 });
let tracker = null;
const getTracker = () => (tracker ??= createTracker(host));

let expanded = false;
let visible = [];
/** The parcels the section was drawn from; null before the first drawing. */
let drawn = null;
const parcelSet = (all) => all.map((p) => `${p.number}:${p.addedAt}`).sort().join(' ');
/** emailId -> { accountId, parcels } of messages the reader showed. */
const shown = new Map();
let pending = null;

/** Draw the section and the open messages' notices again, once per burst of storage changes. */
function scheduleRedraw() {
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    void redraw();
  }, 150);
}

async function redraw() {
  let all = [];
  try {
    all = await listParcels(host.storage);
  } catch (err) {
    host.log.warn('parcels: could not read parcels', err);
  }
  visible = visibleParcels(all);
  drawn = parcelSet(all);
  const lastChecked = Math.max(0, ...all.map((p) => p.lastPolledAt || 0));
  await Promise.resolve(host.ui.setSidebarSection(sidebarSection(t, visible, {
    expanded, lastChecked, formatClock: (d) => host.i18n.formatTime(d),
  }))).catch((err) => host.log.warn('parcels: could not draw the deliveries', err));
  const byNumber = new Map(all.map((p) => [p.number, p]));
  for (const [id, { accountId, parcels: known }] of shown) {
    const parcels = known.map((p) => byNumber.get(p.number)).filter(Boolean);
    // Not all in the store (full, or another account's): the notices stay as they are.
    if (parcels.length < known.length) continue;
    void Promise.resolve(host.ui.setReaderNotices({ id, ...(accountId ? { accountId } : {}) }, readerNotices(t, parcels, host.i18n.getLocale(), formatWhen))).catch(() => {});
  }
}

/** Draw again when the store holds other parcels than the section, as when a drawing ran into an account switch. */
async function redrawIfOther() {
  try {
    if (drawn !== null && parcelSet(await listParcels(host.storage)) !== drawn) await redraw();
  } catch (err) {
    host.log.warn('parcels: could not read parcels', err);
  }
}

/** Look a stored parcel up now and store what the service says. */
async function lookUp(parcel) {
  try {
    const outcome = await getTracker().track(parcel);
    // Gone when the user switched to another account meanwhile.
    const current = await getParcel(host.storage, parcel.number);
    if (current) await saveParcel(host.storage, applyOutcome(current, outcome, Date.now()).parcel);
  } catch (err) {
    host.log.warn('parcels: lookup failed', err);
  }
}

/** onReaderNotices: the stored parcels at once; a lookup for stale ones updates the notices when it's back. */
async function noticesFor(email) {
  if (!email?.id) return [];
  let found = [];
  try {
    found = detectParcels(email);
  } catch {
    found = [];
  }
  if (!found.length) {
    shown.delete(email.id);
    return [];
  }
  const parcels = await rememberParcels(host.storage, found, {
    emailId: email.id, subject: email.subject ?? '', now: Date.now(),
    onSaveError: (err) => host.log.warn('parcels: could not store a parcel', err),
  });
  shown.set(email.id, { accountId: email.accountId, parcels });
  if (shown.size > 100) shown.delete(shown.keys().next().value);
  if (host.plugin.settings?.autoLookup !== false) {
    const now = Date.now();
    for (const p of parcels) {
      if (p.received || p.stopped || p.archived || p.status === 'delivered') continue;
      if (!p.lastPolledAt || now - p.lastPolledAt > CARD_REFRESH_MS) void lookUp(p);
    }
  }
  return readerNotices(t, parcels, host.i18n.getLocale(), formatWhen);
}

async function setReceived(number, received) {
  const current = await getParcel(host.storage, number);
  if (current) await saveParcel(host.storage, received ? { ...current, received } : followedAgain(current, Date.now()));
}

async function openParcel(parcel) {
  await host.ui.openDialog({ title: parcelName(t, parcel), slot: 'plugin-dialog', extraProps: { mode: 'parcel', number: parcel.number }, width: DIALOG_WIDTH });
}

async function addNumber() {
  const result = await host.ui.openDialog({ title: t('widget.add'), slot: 'plugin-dialog', extraProps: { mode: 'add' }, width: DIALOG_WIDTH });
  const number = result && typeof result.added === 'string' ? result.added : null;
  if (!number) return;
  // The user asked for it: look it up right away.
  const stored = await getParcel(host.storage, number);
  if (stored) await lookUp(stored);
}

async function onAction({ surface, actionId, context }) {
  try {
    if (surface === 'reader-notices') {
      const [kind, number] = String(actionId).split(/:(.*)/s);
      const parcel = number
        ? (await getParcel(host.storage, number)) ?? shown.get(context?.emailId)?.parcels.find((p) => p.number === number)
        : null;
      if (!parcel) return;
      if (kind === 'track') await host.ui.openExternalUrl(parcel.trackingUrl);
      else if (kind === 'received') await setReceived(number, true);
      else if (kind === 'follow') await setReceived(number, false);
    } else if (surface === 'sidebar-rows') {
      if (actionId === 'refresh') await bg().refresh();
      else if (actionId === 'add') await addNumber();
      else if (actionId === 'more') { expanded = !expanded; await redraw(); }
      else {
        const parcel = parcelForRow(actionId, visible);
        if (parcel) await openParcel(parcel);
      }
    }
  } catch (err) {
    host.log.warn('parcels: action failed', err);
  }
}

export default {
  slots: {
    'plugin-dialog': { component: PluginDialog },
  },
  hooks: {
    // Once a minute; each parcel is asked about at most every 30 minutes.
    onInterval: async () => {
      await redrawIfOther();
      return bg().tick();
    },
    // The storage is the new account's now.
    onAccountSwitch: () => { void redraw(); },
    onNewEmailReceived: (summary) => bg().onNewEmail(summary).then(() => undefined),
    // Back at the window: one check, at most every five minutes.
    onWindowFocus: () => { void redrawIfOther(); void bg().visit(); },
    onReaderNotices: (_notices, { email } = {}) => noticesFor(email),
    onAction,
  },
  activate() {
    host.storage.onChange({ prefix: PREFIX }, scheduleRedraw);
    host.i18n.onLocaleChange(() => { void redraw(); });
    void redraw();
    // A first round shortly after start, so parcels don't wait a minute.
    setTimeout(() => { void bg().visit(); }, 5_000);
  },
};
