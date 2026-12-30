// The background side: buttons on the mail surfaces, the send flow, the
// task follow-up and the rules on new mail. index.js wires it to the host.

import { createClient } from './client.js';
import { PERSONAL, RECENT_KEY, SHARED, TAXONOMIES_KEY, clientFor, connectPersonal, rememberedConnection, resolveConnection } from './connection.js';
import { errorText, mayPass, toPaperlessError } from './errors.js';
import { documentLink, titleSearchLink } from './links.js';
import { noteLogin, ownApi } from './login.js';
import {
  PROCESSED_KEY, RETRY_KEY, RETRY_MAX_AGE_MS, RULES_KEY, cleanRetries, findRule, markProcessed, normalizeRules, retryDelay,
} from './rules.js';
import { isDoubtful } from './sender-check.js';
import { collectAttachment, collectMessage, collectMessages, forDialog, plannedUploads } from './send.js';
import { rememberChoice } from './suggest.js';
import { TASKS_KEY, createPoller, createTaskTracker } from './tasks.js';

export const REMEMBERED_KEY = 'remembered';
export const LINKS_KEY = 'links';
/** What belongs to the connected account: names and ids of its server, and the imports it is working on. */
const ACCOUNT_KEYS = [RECENT_KEY, TAXONOMIES_KEY, LINKS_KEY, REMEMBERED_KEY, TASKS_KEY];

export const ACTION_ATTACHMENT = 'send-attachment';
export const ACTION_MESSAGE = 'send-message';
export const ACTION_BULK = 'send-bulk';
export const ACTION_COMPOSER = 'from-paperless';

/**
 * Why Paperless couldn't file a document, as a message key, from the task's
 * own text (which is Paperless' English and never shown as it is).
 */
export function failureKey(error) {
  const text = String(error || '');
  if (/tika|gotenberg/i.test(text)) return 'failed.needs_tika';
  if (/mime ?type|unsupported|not supported|file type/i.test(text)) return 'failed.unsupported';
  return 'failed.other';
}

export function createBackground(api, { setTimer = setTimeout, now = () => Date.now() } = {}) {
  const t = (key, vars) => api.i18n.t(key, vars);
  const toastError = (err) => api.toast.error(errorText(t, err));

  const tracker = createTaskTracker({
    storage: api.storage,
    clientFor: async (entry) => createClient({ proxyFetch: (...a) => api.proxy.fetch(...a), credentialId: entry.credentialId, base: entry.base }),
    onDone: (entry, outcome) => { void reportDone(entry, outcome); },
  });
  const poller = createPoller(tracker, { setTimer });

  /**
   * A notification (also a toast and an entry in the notification centre),
   * with an "Open in Paperless" link when there is one. Without the
   * notification permission, or with notifications off, a plain toast.
   */
  async function tell({ title, body, tag, error, url }) {
    if (api.plugin.settings?.notify !== false) {
      const note = { title: title.slice(0, 120), body: (body || '').slice(0, 300), ...(tag ? { tag } : {}) };
      const action = url ? { label: t('browse.open_in_paperless'), url } : null;
      try {
        await api.notifications.show(action ? { ...note, action } : note);
        return;
      } catch { /* the host refused the link, no permission or rate limited */ }
      if (action) {
        try {
          await api.notifications.show(note);
          return;
        } catch { /* fall back to a toast */ }
      }
    }
    const text = body ? `${title}: ${body}` : title;
    if (error) api.toast.error(text); else api.toast.success(text);
  }

  async function rememberLink(tag, url) {
    const links = (await api.storage.get(LINKS_KEY).catch(() => null)) || {};
    const keys = Object.keys(links);
    for (const k of keys.slice(0, Math.max(0, keys.length - 50))) delete links[k];
    links[tag] = url;
    await api.storage.set(LINKS_KEY, links).catch(() => {});
  }

  async function reportDone(entry, outcome) {
    const name = entry.name || entry.fileName || '';
    // Without the document's id: the list, filtered by the title it was sent with.
    const found = entry.base ? titleSearchLink(entry.base, name) : null;
    if (outcome.state === 'success') {
      const known = outcome.documentId != null && entry.base;
      const url = known ? documentLink(entry.base, outcome.documentId) : found;
      const tag = known ? `doc-${outcome.documentId}` : undefined;
      // A click on a system notification arrives as onNotificationClick with the tag.
      if (tag) await rememberLink(tag, url);
      await tell({ title: t('done.title'), body: t('done.body', { name }), tag, url });
    } else if (outcome.state === 'failure') {
      const duplicate = outcome.duplicateOf != null || /duplicate/i.test(outcome.error || '');
      const body = duplicate ? t('failed.duplicate', { name }) : t(failureKey(outcome.error), { name });
      // The copy that is already there.
      const url = outcome.duplicateOf != null && entry.base ? documentLink(entry.base, outcome.duplicateOf) : null;
      const tag = url ? `doc-${outcome.duplicateOf}` : undefined;
      if (tag) await rememberLink(tag, url);
      await tell({ title: t('failed.title'), body, error: true, tag, url });
    } else if (outcome.state === 'timeout') {
      await tell({ title: t('failed.title'), body: t('failed.timeout', { name }), error: true, url: found });
    } else {
      await tell({ title: t('failed.title'), body: `${name}: ${t(outcome.errorKey || 'error.unexpected', {})}`, error: true, url: found });
    }
  }

  /**
   * A connected state. Without one the app's Connect dialog opens right
   * away: it names the plugin and the server, so no dialog of ours first.
   * `own`, here and below: the api of the account the work is for (ownApi).
   */
  async function ensureConnection(own) {
    const connection = await resolveConnection(own);
    if (connection.state === 'connected') return connection;
    if (connection.state === 'error') throw connection.error;
    const result = await connectPersonal(own, connection.suggestedServer);
    if (!result.connected) {
      if (result.error) throw result.error;
      return null;
    }
    return result.connection;
  }

  /**
   * Upload the chosen items and follow the tasks. `error` is the first
   * failure, `left` the keys of the items that may go through later.
   */
  async function uploadAll(own, connection, groups, choice) {
    const client = clientFor(own, connection);
    const plan = plannedUploads(groups, choice);
    const left = [];
    let sent = 0;
    let firstError = null;
    for (const [n, { item, doc }] of plan.entries()) {
      try {
        const taskId = await client.upload(doc);
        sent++;
        // Sent also when it can't be followed: the tasks are kept with the account.
        if (await own.isActive()) {
          await tracker.add({ taskId, name: doc.title || item.name, base: connection.base, credentialId: connection.credentialId }).catch(() => {});
        }
      } catch (err) {
        firstError ||= err;
        // A bad token or a full disk won't get better for the next file.
        const key = toPaperlessError(err).key;
        const stop = ['error.token', 'error.full', 'error.forbidden', 'error.not_connected', 'error.rate_limit', 'error.switched'].includes(key);
        if (mayPass(err)) left.push(...plan.slice(n, stop ? undefined : n + 1).map((p) => p.item.key));
        if (stop) break;
      }
    }
    if (sent) {
      poller.start();
      api.toast.info(t('send.queued', { count: sent }));
    }
    return { sent, failed: plan.length - sent, error: firstError, left };
  }

  /** Upload what the user picked. */
  async function upload(own, connection, groups, choice) {
    const { sent, failed, error } = await uploadAll(own, connection, groups, choice);
    if (error) toastError(error);
    return { sent, failed };
  }

  async function sendFlow(collect) {
    const own = ownApi(api);
    let connection;
    try {
      connection = await ensureConnection(own);
      if (!connection) return null;
    } catch (err) {
      toastError(err);
      return null;
    }
    let groups;
    try {
      groups = await collect(own);
    } catch (err) {
      toastError(err);
      return null;
    }
    if (!groups.length || !groups.some((g) => g.items.length)) {
      api.toast.info(t('send.nothing'));
      return null;
    }
    let choice;
    try {
      choice = await own.ui.openDialog({
        title: t('dialog.title'),
        slot: 'plugin-dialog',
        extraProps: { view: 'send', groups: forDialog(groups), connection },
        width: 640,
      });
    } catch (err) {
      toastError(err);
      return null;
    }
    if (!choice || !Array.isArray(choice.selected) || choice.selected.length === 0) return null;
    if (choice.remember && choice.senderEmail) {
      const remembered = (await own.storage.get(REMEMBERED_KEY).catch(() => null)) || {};
      await own.storage.set(REMEMBERED_KEY, rememberChoice(remembered, choice.senderEmail, choice)).catch(() => {});
    }
    return upload(own, connection, groups, choice);
  }

  /**
   * "From Paperless" in a composer's Attach menu: the browser attaches the
   * picked documents to that message (it asks to connect first when needed).
   */
  async function attachFromPaperless(composerId) {
    const own = ownApi(api);
    let result;
    try {
      const connection = await ensureConnection(own);
      if (!connection) return 0;
      result = await own.ui.openDialog({
        title: t('page.title'),
        slot: 'plugin-dialog',
        extraProps: { view: 'browse', composerId, connection },
        width: 900,
      });
    } catch (err) {
      toastError(err);
      return 0;
    }
    const attached = Number(result?.attached) || 0;
    if (attached) api.toast.success(t('composer.attached', { count: attached }));
    return attached;
  }

  /** onAction: start the flow and return at once (the host times hooks out). */
  function onAction({ surface, actionId, context } = {}) {
    const ctx = context || {};
    if (actionId === ACTION_COMPOSER && typeof ctx.composerId === 'string' && ctx.composerId) {
      return attachFromPaperless(ctx.composerId);
    }
    if (actionId === ACTION_ATTACHMENT && ctx.emailId && ctx.blobId) {
      return sendFlow((own) => collectAttachment(own, ctx));
    }
    if (actionId === ACTION_MESSAGE && ctx.emailId) {
      return sendFlow(async (own) => [await collectMessage(own, ctx.emailId, ctx.accountId)]);
    }
    if (actionId === ACTION_BULK && Array.isArray(ctx.emailIds) && ctx.emailIds.length) {
      if (ctx.emailIds.length > 25) api.toast.warning(t('send.bulk_limit', { count: 25 }));
      return sendFlow((own) => collectMessages(own, ctx.emailIds));
    }
    void surface;
    return null;
  }

  // One change to the rules' lists at a time: several messages can arrive together.
  let turn = Promise.resolve();
  const inTurn = (fn) => {
    const run = turn.then(fn);
    turn = run.catch(() => {});
    return run;
  };
  const readRetries = async (own) => cleanRetries(await own.storage.get(RETRY_KEY).catch(() => null));
  const entryKey = (emailId, accountId) => (accountId ? `${accountId}:${emailId}` : emailId);

  /**
   * Change a message's entry in the retry list, or take it out (null). An
   * entry that is gone stays gone.
   */
  const changeRetry = (own, emailId, accountId, change) => inTurn(async () => {
    const list = await readRetries(own);
    const key = entryKey(emailId, accountId);
    const entry = list.find((e) => entryKey(e.emailId, e.accountId) === key);
    if (!entry) return;
    const next = change(entry);
    if (next !== entry) await own.storage.set(RETRY_KEY, list.flatMap((e) => (e === entry ? next ?? [] : e)));
  });

  /** Messages a rule is sending right now. */
  const sending = new Set();

  /** Junk, phishing, deleted or with sender checks against it. */
  async function leftAlone(own, view) {
    if (isDoubtful(view)) return true;
    const folders = await Promise.resolve(own.mailboxes.list()).catch(() => null) || [];
    return folders.some((f) => (f.role === 'junk' || f.role === 'trash') && (view.mailboxIds || []).includes(f.id));
  }

  /**
   * Send what the rule names of a message in the retry list. It leaves the
   * list when it is sent or can't be; the user is told of the first failure
   * and when the rule gives up. After a switch to another account it waits
   * in the list for its own.
   */
  async function runRule(own, entry, rule) {
    let result = null;
    let error = null;
    let again = false;
    let left = entry.items;
    const key = entryKey(entry.emailId, entry.accountId);
    sending.add(key);
    try {
      const connection = await resolveConnection(own);
      clientFor(own, connection); // says why when there is no connection
      // The event's summary has no sender checks; the message itself does. It is read
      // at each try, since it can be marked or moved in between, and before
      // anything else of it is fetched.
      const view = await own.email.get(entry.emailId, ...(entry.accountId ? [entry.accountId] : []));
      if (!view) throw new Error('email.get: no message with that id');
      const group = await leftAlone(own, view) ? null : await collectMessage(own, entry.emailId, entry.accountId);
      const items = (group?.items ?? [])
        .filter((i) => (rule.what === 'message' ? i.kind === 'eml' : i.kind === 'file' && i.support === 'yes'))
        .filter((i) => !entry.items || entry.items.includes(i.key));
      if (items.length) {
        const done = await uploadAll(own, connection, [group], {
          selected: items.map((i) => i.key), correspondent: rule.correspondent, documentType: rule.documentType,
          storagePath: rule.storagePath, tags: rule.tags,
        });
        result = { sent: done.sent, failed: done.failed };
        ({ error, left } = done);
        again = left.length > 0;
      }
    } catch (err) {
      error = err;
      // api.email.get returns null on network failures too, not only deleted mail.
      again = mayPass(err) || err?.message === 'email.get: no message with that id';
    } finally {
      sending.delete(key);
    }
    if (error && !(await own.isActive())) return result;
    again &&= now() - entry.since < RETRY_MAX_AGE_MS;
    await changeRetry(own, entry.emailId, entry.accountId, (e) => (again ? { ...e, items: left } : null)).catch(() => {});
    if (error && (entry.tries === 1 || !again)) {
      const why = [errorText(t, error), again ? t('rules.retry') : ''].filter(Boolean).join(' ');
      await tell({ title: t('failed.title'), body: `${entry.name || t('send.no_subject')}: ${why}`, tag: 'rule-failed', error: true });
    }
    return result;
  }

  /** A rule the user switched on sends matching new mail without a dialog. */
  async function onNewEmail(email) {
    if (!email?.id) return null;
    const own = ownApi(api);
    const rules = await own.storage.get(RULES_KEY).catch(() => null);
    const rule = findRule(rules, email);
    if (!rule) return null;
    // Marked before it is sent, so another tab leaves it alone. The entry in
    // the retry list stays until it is sent.
    const entry = await inTurn(async () => {
      const processed = await own.storage.get(PROCESSED_KEY).catch(() => null);
      const mark = markProcessed(processed, entryKey(email.id, email.accountId));
      if (!mark.added) return null;
      await own.storage.set(PROCESSED_KEY, mark.list);
      const added = {
        emailId: email.id, ...(email.accountId ? { accountId: email.accountId } : {}),
        ruleId: rule.id, name: String(email.subject || '').slice(0, 200), items: null,
        since: now(), tries: 1, nextAt: now() + retryDelay(1),
      };
      await own.storage.set(RETRY_KEY, [...await readRetries(own), added]).catch(() => {});
      return added;
    });
    return entry ? runRule(own, entry, rule) : null;
  }

  /** Try the messages again that a rule could not send, when their time has come. */
  let retrying = false;
  async function retryRules() {
    if (retrying) return;
    retrying = true;
    const own = ownApi(api);
    try {
      const isDue = (e) => e.nextAt <= now() && !sending.has(entryKey(e.emailId, e.accountId));
      for (const { emailId, accountId } of (await readRetries(own)).filter(isDue)) {
        const rules = normalizeRules(await own.storage.get(RULES_KEY).catch(() => null));
        let entry = null;
        let rule = null;
        await changeRetry(own, emailId, accountId, (e) => {
          if (!isDue(e)) return e;
          rule = rules.find((r) => r.enabled && r.id === e.ruleId) ?? null;
          // Switched off or deleted since: no longer wanted.
          if (!rule) return null;
          const tries = (e.tries || 1) + 1;
          entry = { ...e, tries, nextAt: now() + retryDelay(tries) };
          return entry;
        });
        if (entry) await runRule(own, entry, rule);
      }
    } finally {
      retrying = false;
    }
  }

  /**
   * The user pressed Disconnect in Settings. The token is the user's own
   * Paperless token, which other apps may use too: it stays valid, and we
   * say so. The app deletes the credential once this returns. What was kept
   * of the account goes too. The rules are the user's and stay, with the
   * messages they still have to send: a new token is set by disconnecting
   * and connecting again.
   */
  function onDisconnect({ credentialId } = {}) {
    if (credentialId !== PERSONAL) return;
    api.toast.info(t('disconnect.token_kept'));
    void forgetAccount().catch(() => {});
  }

  async function forgetAccount() {
    // With the administrator's token in use, what is kept is of that account.
    const own = ownApi(api);
    if ((await rememberedConnection(own))?.mode === SHARED) return;
    for (const key of ACCOUNT_KEYS) await own.storage.remove(key);
  }

  async function onNotificationClick({ tag } = {}) {
    if (typeof tag !== 'string' || !tag.startsWith('doc-')) return;
    const links = (await api.storage.get(LINKS_KEY).catch(() => null)) || {};
    if (links[tag]) await api.ui.openExternalUrl(links[tag]);
  }

  /** Buttons and the page, in the current language. */
  async function registerUi() {
    const label = t('action.send');
    const calls = [
      api.ui.setActions('attachment-menu', [{ id: ACTION_ATTACHMENT, label, icon: 'archive-restore', static: true }]),
      api.ui.setActions('reader-actions', [{ id: ACTION_MESSAGE, label, icon: 'archive-restore', static: true }]),
      api.ui.setActions('message-bulk-actions', [{ id: ACTION_BULK, label, icon: 'archive-restore', static: true }]),
      api.ui.setActions('composer-attach-menu', [{ id: ACTION_COMPOSER, label: t('composer.attach_menu'), icon: 'archive', static: true }]),
      api.ui.setPages([{ id: 'documents', title: t('page.title'), icon: 'archive' }]),
    ];
    await Promise.all(calls.map((p) => Promise.resolve(p).catch((err) => api.log?.warn?.('setup failed', err?.message))));
  }

  async function resume() {
    const open = await tracker.pending().catch(() => []);
    if (open.length) poller.start();
  }

  /** Another account: its frames start anew, and its open imports are followed. */
  async function accountSwitched() {
    await noteLogin(api, { switched: true });
    await resume();
  }

  return { accountSwitched, onAction, onDisconnect, onNewEmail, onNotificationClick, registerUi, resume, retryRules, tracker, poller, sendFlow, upload, reportDone };
}
