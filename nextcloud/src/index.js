// Nextcloud for Bulwark Mail.
//
// The background part registers actions and hooks; each slot is a React
// component in its own iframe. Every request to Nextcloud goes through the
// webmail's secret proxy with the "nextcloud" credential, so the app
// password never reaches the plugin.

import { setApi } from './lib/host.js';
import {
  CONNECTION_KEY, getConnection, onDisconnect as cleanUpAccount, rememberedConnection,
} from './lib/connection.js';
import { createClient } from './lib/client.js';
import { NcError, errorText, isSwitched, needsSignIn } from './lib/errors.js';
import { noteLogin, ownApi } from './lib/login.js';
import { offerLargeUpload } from './lib/offload.js';
import { emlName } from './lib/save.js';
import { applyPickerResult } from './lib/picker-result.js';
import { SettingsSection } from './ui/settings-section.js';
import { PluginDialog } from './ui/dialog.js';
import { FilesPage } from './ui/files-page.js';

let bg = null;

/** How long the host still waits for a meeting link after the click (30 s timeout). */
const TALK_CONNECT_WINDOW_MS = 28_000;

async function fetchAdminConfig(api) {
  try {
    const config = await api.config?.get?.();
    return config && typeof config === 'object' ? config : {};
  } catch {
    return null;
  }
}

/** The buttons and menu entries the host draws for the plugin. */
export async function registerActions(api, config) {
  const t = api.i18n.t;
  await api.ui.setActions('attachment-menu', [{ id: 'save-attachment', label: t('save.attachmentAction'), icon: 'cloud-upload', static: true }]);
  await api.ui.setActions('reader-actions', [{ id: 'save-message', label: t('save.messageAction'), icon: 'cloud-upload', order: 200, static: true }]);
  await api.ui.setActions('composer-attach-menu', [{ id: 'from-nextcloud', label: t('composer.attachMenu'), icon: 'cloud', static: true }]);
  await api.ui.setPages([{ id: 'files', title: t('page.title'), icon: 'cloud' }]);
  await registerTalk(api, api.plugin.settings, config);
}

/**
 * "Add Talk meeting" in the event form: shown when the administrator turned
 * it on for everyone or when the user's own setting is on, and only on events
 * without a meeting link (the host checks that itself).
 */
export async function registerTalk(api, settings = api.plugin.settings, config) {
  const admin = config === undefined ? (await fetchAdminConfig(api)) ?? {} : config;
  const on = admin?.talkButton === true || settings?.talkButton === true;
  await api.ui.setActions('calendar-event-actions', on
    ? [{ id: 'talk', label: api.i18n.t('talk.add'), icon: 'video', notMeetingLink: '*' }]
    : []);
}

/** Settings has the plugin's own row only while there is something to connect. */
export const CONNECTED_SLOTS = ['plugin-dialog', 'app-page'];
export const ALL_SLOTS = ['plugin-dialog', 'app-page', 'settings-section'];

export async function offerSlots(api, connected) {
  await Promise.resolve(api.ui.setOfferedSlots?.(connected ? CONNECTED_SLOTS : ALL_SLOTS)).catch(() => {});
}

/**
 * The active account's connection as seen last, then as the server has it
 * once the page settled. The webmail keeps the offer per mail account.
 */
async function offerForLogin(api) {
  const own = ownApi(api);
  const remembered = await rememberedConnection(own);
  if (remembered) await offerSlots(own, remembered.connected);
  setTimeout(() => {
    void getConnection(own).then((conn) => offerSlots(own, !!conn), () => {});
  }, remembered ? 8000 : 0);
}

export async function activate(api) {
  await noteLogin(api);
  bg = api;
  setApi(api);
  let config;
  api.config?.onChange?.((next) => {
    config = next && typeof next === 'object' ? next : {};
    void registerTalk(api, api.plugin.settings, config).catch(() => {});
  });
  const initial = await fetchAdminConfig(api);
  if (config === undefined && initial !== null) config = initial;
  await registerActions(api, config ?? {}).catch((err) => api.log.warn('setActions failed', err));
  api.i18n.onLocaleChange(() => { void registerActions(api, config).catch(() => {}); });
  api.plugin.onSettingsChange?.((settings) => { void registerTalk(api, settings, config).catch(() => {}); });
  api.storage.onChange?.(CONNECTION_KEY, ({ value }) => { void offerSlots(api, value?.connected === true); });
  await offerForLogin(api).catch(() => {});
}

function reportTalkError(api, err) {
  const t = api.i18n.t;
  // Talk answers 404 when the app isn't installed on the server.
  const message = err instanceof NcError && err.code === 'not_found' ? t('talk.unavailable') : errorText(t, err);
  api.toast.error(t('talk.error', { message }));
  return undefined;
}

/**
 * The event form's "Add Talk meeting": a public Talk conversation named
 * after the event; its link goes into the meeting link field. Without a
 * working connection, open the connect dialog and add the meeting once
 * connected.
 */
export async function addTalkMeeting(api, eventData = {}) {
  const t = api.i18n.t;
  const started = Date.now();
  const create = async (conn) => {
    const name = String(eventData?.title ?? '').trim() || t('talk.untitled');
    const url = await createClient(api, conn).createTalkRoom(name, String(eventData?.description ?? '').trim());
    api.toast.success(t('talk.added'));
    return { virtualLocation: url };
  };
  let conn = null;
  let expired = false;
  try {
    conn = await getConnection(api);
  } catch (err) {
    if (!needsSignIn(err)) return reportTalkError(api, err);
    expired = err.code === 'auth';
  }
  if (conn) {
    try {
      return await create(conn);
    } catch (err) {
      if (!needsSignIn(err)) return reportTalkError(api, err);
      expired = err.code === 'auth';
    }
  }
  try {
    const result = await api.ui.openDialog({
      title: t('talk.add'),
      slot: 'plugin-dialog',
      extraProps: { view: 'connect', ...(expired ? { expired: true } : {}) },
      width: 480,
    });
    if (!result?.connected || Date.now() - started >= TALK_CONNECT_WINDOW_MS) return undefined;
    const next = await getConnection(api);
    if (!next) return undefined;
    return await create(next);
  } catch (err) {
    return reportTalkError(api, err);
  }
}

/**
 * "From Nextcloud" in the composer's Attach menu: the picker attaches the
 * chosen files to that composer (its composerId goes to the dialog) or
 * hands back share links, which go into the block of files at its end.
 */
export async function attachFromNextcloud(api, composerId) {
  if (typeof composerId !== 'string' || !composerId) return { attached: 0, links: 0 };
  const result = await api.ui.openDialog({
    title: api.i18n.t('picker.title'),
    slot: 'plugin-dialog',
    extraProps: { view: 'picker', composerId },
    width: 760,
  });
  return applyPickerResult(api, result, composerId);
}

/**
 * Host-drawn entries: "From Nextcloud" in the Attach menu, and "Save to
 * Nextcloud" on an attachment or a message (ask for a folder, save, say where).
 */
export async function onAction(api, { surface, actionId, context } = {}) {
  const t = api.i18n.t;
  if (surface === 'calendar-event-actions' && actionId === 'talk') return addTalkMeeting(api, context?.eventData);
  if (surface === 'composer-attach-menu' && actionId === 'from-nextcloud') {
    await attachFromNextcloud(api, context?.composerId);
    return;
  }
  // Set when the message isn't in the user's own account.
  const account = context?.accountId ? { accountId: context.accountId } : {};
  let props;
  if (surface === 'attachment-menu' && actionId === 'save-attachment') {
    if (!context?.emailId || !context?.blobId) return;
    props = { kind: 'attachment', emailId: context.emailId, ...account, blobId: context.blobId, name: context.name || 'attachment', size: Number(context.size) || 0 };
  } else if (surface === 'reader-actions' && actionId === 'save-message') {
    if (!context?.emailId) return;
    const email = await api.email.get(context.emailId, ...Object.values(account)).catch(() => null);
    props = { kind: 'message', emailId: context.emailId, ...account, name: emlName(email?.subject), size: 0 };
  } else {
    return;
  }
  const title = props.kind === 'message' ? t('save.titleMessage') : t('save.titleAttachment', { name: props.name });
  const result = await api.ui.openDialog({ title, slot: 'plugin-dialog', extraProps: { view: 'save', ...props }, width: 640 });
  if (result && typeof result.path === 'string') api.toast.success(t('save.saved', { path: result.path }));
}

export const hooks = {
  onAction: async (payload) => {
    if (!bg) return undefined;
    try {
      return await onAction(ownApi(bg), payload);
    } catch (err) {
      if (!isSwitched(err)) throw err;
      bg.toast.error(errorText(bg.i18n.t, err));
      return undefined;
    }
  },
  onAccountSwitch: async () => {
    if (!bg) return;
    await noteLogin(bg, { switched: true });
    await offerForLogin(bg).catch(() => {});
  },
  onBeforeBlobUpload: (fileId, info) => (bg ? offerLargeUpload(bg, fileId, info) : undefined),
  // Disconnect in Settings: the app waits for this (5 s), then deletes the credential.
  onDisconnect: async (payload) => { if (bg) await cleanUpAccount(ownApi(bg), payload).catch(() => {}); },
  // Removed by the user (or the administrator while the app is open): the same clean-up.
  onUninstall: async () => { if (bg) await cleanUpAccount(ownApi(bg)).catch(() => {}); },
};

export const slots = {
  // Only offered while nothing is connected (the app lists a connected account with its own Disconnect).
  'settings-section': { component: SettingsSection, placeholderHeight: 64 },
  'plugin-dialog': { component: PluginDialog },
  // The page draws the folder seen last at once, then refreshes it.
  'app-page': { component: FilesPage, placeholderHeight: 600 },
};
