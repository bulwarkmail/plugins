// The background side: "From Immich" in the composer's Attach menu and
// "Save to Immich" on attachments. index.js wires it to the host.

import {
  CONNECTION_KEY, PERSONAL, clientFor, connectPersonal, rememberedConnection, resolveConnection,
} from './connection.js';
import { errorText } from './errors.js';
import { saveAttachment } from './media.js';
import { forgetRecent } from './recent.js';

export const ACTION_ATTACH = 'from-immich';
export const ACTION_SAVE = 'save-attachment';

/** The slots the plugin declares; the settings row only while nothing is connected. */
export const DIALOG_SLOTS = ['plugin-dialog'];
export const ALL_SLOTS = ['plugin-dialog', 'settings-section'];

/** A look at the server after start, once the page has settled. */
const REFRESH_AFTER_MS = 8000;
/** After Disconnect: when to look whether the app has deleted the account. */
export const DISCONNECT_CHECKS_MS = [800, 4000];

export function createBackground(api) {
  const t = (key, vars) => api.i18n.t(key, vars);
  let connection = null;

  /** Settings shows its Connect row only while there is nothing to disconnect (the app lists the account). */
  function offerSlots(next) {
    connection = next;
    const slots = next?.state === 'connected' ? DIALOG_SLOTS : ALL_SLOTS;
    return Promise.resolve(api.ui.setOfferedSlots?.(slots)).catch(() => {});
  }

  async function refresh({ gone = false } = {}) {
    await offerSlots(await resolveConnection(api, { gone }));
    return connection;
  }

  /**
   * A connected state. Without one the app's Connect dialog opens right
   * away: it names the plugin and the server, so no dialog of ours first.
   */
  async function ensureConnection() {
    const current = await resolveConnection(api);
    await offerSlots(current);
    if (current.state === 'connected') return current;
    const result = await connectPersonal(api, current.suggestedServer);
    if (!result.connected) {
      if (result.error) throw result.error;
      return null;
    }
    await offerSlots(result.connection);
    return result.connection;
  }

  /** The picker for one composer; it attaches there and says how many it did. */
  async function attachFromImmich(composerId) {
    try {
      const current = await ensureConnection();
      if (!current) return 0;
      const result = await api.ui.openDialog({
        title: t('picker.title'),
        slot: 'plugin-dialog',
        extraProps: { view: 'picker', composerId, base: current.base },
        width: 900,
      });
      const attached = Number(result?.attached) || 0;
      if (attached) api.toast.success(t('picker.attached', { count: attached }));
      return attached;
    } catch (err) {
      api.toast.error(errorText(t, err));
      return 0;
    }
  }

  async function save(ctx) {
    try {
      const current = await ensureConnection();
      if (!current) return null;
      const result = await saveAttachment(api, clientFor(api, current), ctx);
      api.toast.success(t(result.duplicate ? 'save.duplicate' : 'save.done', { name: result.name }));
      return result;
    } catch (err) {
      api.toast.error(errorText(t, err));
      return null;
    }
  }

  /** onAction: start the work and return at once (the host times hooks out). */
  function onAction({ actionId, context } = {}) {
    const ctx = context || {};
    if (actionId === ACTION_ATTACH && typeof ctx.composerId === 'string' && ctx.composerId) return attachFromImmich(ctx.composerId);
    if (actionId === ACTION_SAVE && ctx.emailId && ctx.blobId) return save(ctx);
    return null;
  }

  /**
   * The user pressed Disconnect in Settings. The key is one they made in
   * Immich and may use elsewhere: it stays there, and we say so. The app
   * deletes the credential once this returns; the Connect row comes back
   * when the server no longer lists the account.
   */
  function onDisconnect({ credentialId } = {}) {
    if (credentialId !== PERSONAL) return;
    api.toast.info(t('disconnect.key_kept'));
    void forgetRecent(api);
    for (const ms of DISCONNECT_CHECKS_MS) setTimeout(() => { void refresh({ gone: true }).catch(() => {}); }, ms);
  }

  /** The menu entries, in the current language. */
  async function registerUi() {
    const calls = [
      api.ui.setActions('composer-attach-menu', [{ id: ACTION_ATTACH, label: t('composer.attach_menu'), icon: 'photo', static: true }]),
      // Only on photos and videos, and on files the mail didn't type (the extension decides then).
      api.ui.setActions('attachment-menu', [{
        id: ACTION_SAVE, label: t('save.action'), icon: 'cloud-upload', static: true,
        mimeTypes: ['image/', 'video/', 'application/octet-stream'],
      }]),
    ];
    await Promise.all(calls.map((p) => Promise.resolve(p).catch((err) => api.log?.warn?.('setup failed', err?.message))));
  }

  /** Start: offer what the last state allows at once, then look at the server once the page has settled. */
  async function start() {
    await registerUi();
    const remembered = await rememberedConnection(api);
    if (remembered) await offerSlots(remembered);
    // The settings page connects in its own frame: follow it.
    api.storage.onChange?.(CONNECTION_KEY, ({ value, removed }) => {
      if (removed || !value) return;
      if (value.state !== connection?.state) void offerSlots(value.state === 'connected' ? { state: 'connected', base: value.base, credentialId: PERSONAL } : value);
    });
    setTimeout(() => { void refresh().catch(() => {}); }, remembered ? REFRESH_AFTER_MS : 0);
  }

  return { onAction, onDisconnect, registerUi, refresh, save, start, attachFromImmich };
}
