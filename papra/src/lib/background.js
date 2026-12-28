// The background side: "From Papra" in the composer's Attach menu, and
// "Save to Papra" on attachments and on the open message. index.js wires it
// to the host.

import {
  CONNECTION_KEY, ORGANIZATIONS_KEY, PERSONAL, chooseOrganization, clientFor, connectPersonal, forgetAccount, rememberOrganization,
  rememberOrganizations, rememberedConnection, rememberedOrganizations, resolveConnection, storedOrganization,
} from './connection.js';
import { PapraError, errorText } from './errors.js';
import { readForSaving } from './documents.js';
import { noteLogin, ownApi } from './login.js';

export const ACTION_ATTACH = 'from-papra';
export const ACTION_SAVE_ATTACHMENT = 'save-attachment';
export const ACTION_SAVE_MESSAGE = 'save-message';

export const DIALOG_SLOTS = ['plugin-dialog'];
export const ALL_SLOTS = ['plugin-dialog', 'settings-section'];

/** A look at the server after start, once the page has settled. */
const REFRESH_AFTER_MS = 8000;
/** After Disconnect: when to look whether the app has deleted the account. */
export const DISCONNECT_CHECKS_MS = [800, 4000];

export function createBackground(api) {
  const t = (key, vars) => api.i18n.t(key, vars);
  let connection = null;
  let organizationCount = 0;

  /**
   * Settings has a row of ours only while there is something to do there:
   * Connect, or the organization to save to when there are several. The
   * connected account itself the app lists, with its own Disconnect. The
   * webmail keeps the offer per mail account.
   * `own`, here and below: the api of the account the work is for (ownApi).
   */
  async function offerSlots(own, next = connection) {
    if (!(await own.isActive())) return;
    connection = next;
    const row = next?.state !== 'connected' || organizationCount > 1;
    await Promise.resolve(own.ui.setOfferedSlots?.(row ? ALL_SLOTS : DIALOG_SLOTS)).catch(() => {});
  }

  async function organizationsOf(own, client) {
    const list = await client.organizations();
    if (await own.isActive()) organizationCount = list.length;
    await rememberOrganizations(own, list);
    return list;
  }

  async function refresh({ gone = false, own = ownApi(api) } = {}) {
    const current = await resolveConnection(own, { gone });
    if (current.state === 'connected') await organizationsOf(own, clientFor(own, current)).catch(() => {});
    await offerSlots(own, current);
    return current;
  }

  /**
   * A connected state. Without one the app's Connect dialog opens right
   * away: it names the plugin and the server, so no dialog of ours first.
   */
  async function ensureConnection(own) {
    const current = await resolveConnection(own);
    if (current.state === 'connected') return current;
    await offerSlots(own, current);
    const result = await connectPersonal(own, current.suggestedServer);
    if (!result.connected) {
      if (result.error) throw result.error;
      return null;
    }
    organizationCount = (await rememberedOrganizations(own)).length;
    await offerSlots(own, result.connection);
    return result.connection;
  }

  async function attachFromPapra(composerId) {
    const own = ownApi(api);
    try {
      const current = await ensureConnection(own);
      if (!current) return 0;
      const result = await own.ui.openDialog({
        title: t('picker.title'),
        slot: 'plugin-dialog',
        extraProps: { view: 'picker', composerId, base: current.base },
        width: 820,
      });
      const attached = Number(result?.attached) || 0;
      if (attached) api.toast.success(t('picker.attached', { count: attached }));
      return attached;
    } catch (err) {
      api.toast.error(errorText(t, err));
      return 0;
    }
  }

  /**
   * Save an attachment or the whole message. With one organization it goes
   * straight there; with several the user picks one (the last one picked
   * comes first). The organizations seen last are used at once and checked
   * with Papra on the way.
   */
  async function save(item) {
    const own = ownApi(api);
    try {
      const current = await ensureConnection(own);
      if (!current) return null;
      const client = clientFor(own, current);
      let organizations = await rememberedOrganizations(own);
      const fresh = organizationsOf(own, client);
      if (!organizations.length) organizations = await fresh;
      else fresh.then(() => offerSlots(own)).catch(() => {});
      if (!organizations.length) throw new PapraError('error.no_organization');
      let organizationId = chooseOrganization(organizations, await storedOrganization(own));
      if (organizations.length > 1) {
        const choice = await own.ui.openDialog({
          title: t('save.action'),
          slot: 'plugin-dialog',
          extraProps: { view: 'save', kind: item.kind, name: item.name || '', organizations, organizationId },
          width: 480,
        });
        if (!choice || !organizations.some((o) => o.id === choice.organizationId)) return null;
        organizationId = choice.organizationId;
        await rememberOrganization(own, organizationId);
      }
      const file = await readForSaving(own, item);
      try {
        const doc = await client.upload(organizationId, file);
        api.toast.success(t('save.done', { name: doc.name }));
        return { organizationId, ...doc };
      } catch (err) {
        if (err?.key !== 'error.duplicate') throw err;
        api.toast.info(t('save.duplicate', { name: file.name }));
        return { organizationId, name: file.name, duplicate: true };
      }
    } catch (err) {
      api.toast.error(errorText(t, err));
      return null;
    }
  }

  /** onAction: start the work and return at once (the host times hooks out). */
  function onAction({ actionId, context } = {}) {
    const ctx = context || {};
    if (actionId === ACTION_ATTACH && typeof ctx.composerId === 'string' && ctx.composerId) return attachFromPapra(ctx.composerId);
    if (actionId === ACTION_SAVE_ATTACHMENT && ctx.emailId && ctx.blobId) {
      return save({ kind: 'attachment', emailId: ctx.emailId, accountId: ctx.accountId, blobId: ctx.blobId, name: ctx.name, type: ctx.type });
    }
    if (actionId === ACTION_SAVE_MESSAGE && ctx.emailId) return save({ kind: 'message', emailId: ctx.emailId, accountId: ctx.accountId });
    return null;
  }

  /**
   * The user pressed Disconnect in Settings. The key is one they made in
   * Papra and may use elsewhere: it stays there, and we say so. The app
   * deletes the credential once this returns; the Connect row comes back
   * when the server no longer lists the account.
   */
  function onDisconnect({ credentialId } = {}) {
    if (credentialId !== PERSONAL) return;
    api.toast.info(t('disconnect.key_kept'));
    const own = ownApi(api);
    void forgetAccount(own);
    for (const ms of DISCONNECT_CHECKS_MS) setTimeout(() => { void refresh({ gone: true, own }).catch(() => {}); }, ms);
  }

  /** The menu entries, in the current language. */
  async function registerUi() {
    const calls = [
      api.ui.setActions('composer-attach-menu', [{ id: ACTION_ATTACH, label: t('composer.attach_menu'), icon: 'folder', static: true }]),
      api.ui.setActions('attachment-menu', [{ id: ACTION_SAVE_ATTACHMENT, label: t('save.action'), icon: 'cloud-upload', static: true }]),
      api.ui.setActions('reader-actions', [{ id: ACTION_SAVE_MESSAGE, label: t('save.message_action'), icon: 'cloud-upload', order: 210, static: true }]),
    ];
    await Promise.all(calls.map((p) => Promise.resolve(p).catch((err) => api.log?.warn?.('setup failed', err?.message))));
  }

  /** Offer what the active account's last state allows at once, then look at the server once the page has settled. */
  async function offerForLogin() {
    const own = ownApi(api);
    connection = null;
    const remembered = await rememberedConnection(own);
    organizationCount = (await rememberedOrganizations(own)).length;
    if (remembered) await offerSlots(own, remembered);
    setTimeout(() => { void refresh({ own }).catch(() => {}); }, remembered ? REFRESH_AFTER_MS : 0);
  }

  async function accountSwitched() {
    await noteLogin(api, { switched: true });
    await offerForLogin();
  }

  async function start() {
    await registerUi();
    await offerForLogin();
    // The settings page connects in its own frame: follow it.
    api.storage.onChange?.(CONNECTION_KEY, ({ value, removed }) => {
      if (removed || !value || value.state === connection?.state) return;
      void offerSlots(ownApi(api), value.state === 'connected' ? { state: 'connected', base: value.base, credentialId: PERSONAL } : value);
    });
    api.storage.onChange?.(ORGANIZATIONS_KEY, ({ value }) => {
      const count = Array.isArray(value) ? value.length : 0;
      if (count !== organizationCount) { organizationCount = count; void offerSlots(ownApi(api)); }
    });
  }

  return { accountSwitched, onAction, onDisconnect, registerUi, refresh, save, start, attachFromPapra };
}
