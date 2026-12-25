// The background side: the reader notice for a message with an e-invoice,
// the attachment menu entry, the list filter and badge, and the look at new
// mail (tag e-invoices, forward them on their own when the user turned that
// on). index.js wires it to the host.
//
// The notice: a message whose attachments hold an e-invoice gets one,
// drawn by the host (onReaderNotices). Finding out means reading the XML or
// PDF attachments, so the hook answers at once and the notice follows with
// setReaderNotices once the invoice is read. What was found is remembered
// in plugin storage (a few fields per message, enough for the notice), and
// messages without an invoice too, so opening a message again shows its
// notice from the first paint and reads nothing.

import { candidates, findInvoice, invoiceFromBytes, kindOf } from './detect.js';
import { oneLine } from './present.js';
import { checkInvoice } from './check.js';
import { FORWARDED_KEY, forwardToAccounting, messageKey } from './forward.js';
import { createAutoForward } from './auto-forward.js';
import { EINVOICE_KEYWORD, FOUND_KEY, SCANNED_KEY, remember } from './scan-cache.js';

export const ACTION_SHOW = 'show-invoice';
const NOTICE = 'invoice';
/** Parsed invoices kept for the dialog, so a click opens it without reading the file again. */
const KEPT_INVOICES = 20;

/** The fields of an invoice the notice needs, kept in storage. */
export function slimInvoice(invoice) {
  return {
    typeCode: invoice.typeCode,
    isCreditNote: !!invoice.isCreditNote,
    number: invoice.number || '',
    seller: { name: invoice.seller?.name || '' },
    currency: invoice.currency,
    totals: { due: invoice.totals?.due, grandTotal: invoice.totals?.grandTotal },
    dueDate: invoice.dueDate || '',
  };
}

/** Whole days the invoice is overdue today (0 when not, or nothing is owed). */
export function overdueDays(slim, today = new Date()) {
  if (!slim?.dueDate || slim.isCreditNote) return 0;
  const owed = slim.totals?.due ?? slim.totals?.grandTotal;
  if (!(typeof owed === 'number' && owed > 0)) return 0;
  const due = Date.parse(`${slim.dueDate}T00:00:00Z`);
  if (Number.isNaN(due)) return 0;
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.max(0, Math.round((now - due) / 86400000));
}

export function createBackground(api, { openDialog, tag }) {
  const t = (key, vars) => api.i18n.t(key, vars);
  const i18n = () => ({ t, has: (k) => api.i18n.has(k), locale: api.i18n.getLocale() });
  let queue = Promise.resolve();
  let found = {};
  let scanned = {};
  let forwarded = {};
  /** key -> { invoice, source } */
  const invoices = new Map();
  /** key -> the message view the reader gave */
  const views = new Map();
  const scanning = new Set();
  /** Counts the account switches: what was read before the last one is dropped. */
  let turn = 0;
  /** The records above are read; nothing is written over them before. */
  let stored = Promise.resolve();
  /** One message at a time, so a burst of new mail doesn't download everything at once. */
  const enqueue = (work) => {
    queue = queue.then(work).catch((err) => { api.log.warn('e-invoice: new mail', err); });
    return queue;
  };
  const auto = createAutoForward(api, {
    findInvoice: (email) => findInvoice(email.attachments, readAttachment(email)),
    onInvoice: (email) => { if (api.plugin.settings?.tagMessages !== false) tag(email); },
    isUnwanted,
    enqueue,
  });

  /** What the signed-in account's storage remembers. */
  async function readStored() {
    const started = turn;
    const [f, s, fw] = await Promise.all([FOUND_KEY, SCANNED_KEY, FORWARDED_KEY].map((k) => Promise.resolve(api.storage.get(k)).catch(() => null)));
    if (started !== turn) return;
    found = f || {};
    scanned = s || {};
    forwarded = fw || {};
  }

  async function load() {
    stored = readStored();
    await stored;
    // The dialog records a forward in its own frame.
    api.storage.onChange(FORWARDED_KEY, ({ value }) => {
      forwarded = value || {};
      for (const key of views.keys()) if (found[key]) void push(key);
    });
  }

  /** Another account: nothing of the one before stays, in memory or in its storage. */
  async function accountSwitched() {
    turn += 1;
    found = {};
    scanned = {};
    forwarded = {};
    invoices.clear();
    views.clear();
    scanning.clear();
    void auto.start();
    stored = readStored();
    await stored;
    for (const key of views.keys()) if (found[key]) void push(key);
  }

  async function registerUi() {
    await Promise.resolve(api.ui.setActions('attachment-menu', [
      { id: ACTION_SHOW, label: t('action.show'), icon: 'file-invoice', mimeTypes: ['application/pdf', 'application/xml', 'text/xml'] },
    ])).catch(() => {});
    const tagging = api.plugin.settings?.tagMessages !== false;
    await Promise.resolve(api.ui.setListFilters(tagging
      ? [{ id: 'einvoices', label: t('filter.label'), icon: 'file-invoice', hasKeyword: EINVOICE_KEYWORD }]
      : [])).catch(() => {});
    await Promise.resolve(api.ui.setKeywordBadges(tagging
      ? [{ keyword: EINVOICE_KEYWORD, label: t('badge.list'), icon: 'file-invoice', tone: 'info', title: t('badge.list_title') }]
      : [])).catch(() => {});
    for (const key of views.keys()) if (found[key]) void push(key);
  }

  function keep(key, entry) {
    invoices.delete(key);
    invoices.set(key, entry);
    while (invoices.size > KEPT_INVOICES) invoices.delete(invoices.keys().next().value);
  }

  /** The notice for a message whose invoice was found. */
  function noticeFor(key) {
    const summary = found[key];
    if (!summary) return [];
    const lines = [];
    const days = overdueDays(summary.invoice);
    if (days > 0) lines.push(t('check.overdue', { days }));
    if (summary.warnings > 0) lines.push(t('notice.warnings'));
    const sent = forwarded[key];
    if (sent) lines.push(t('banner.forwarded', { address: sent.to, date: api.i18n.formatDate(new Date(sent.at), { dateStyle: 'medium' }) }));
    return [{
      id: NOTICE,
      tone: days > 0 || summary.warnings > 0 ? 'warning' : 'info',
      icon: 'file-invoice',
      title: oneLine(summary.invoice, i18n()),
      ...(lines.length ? { text: lines.join('\n') } : {}),
      actions: [
        { id: 'show', label: t('banner.show'), primary: true },
        { id: 'forward', label: sent ? t('banner.forward_again') : t('banner.forward') },
      ],
    }];
  }

  async function push(key) {
    const view = views.get(key);
    if (!view) return;
    await Promise.resolve(api.ui.setReaderNotices({ id: view.id, ...(view.accountId ? { accountId: view.accountId } : {}) }, noticeFor(key))).catch(() => {});
  }

  const attachmentKey = (email) => (email.attachments || []).map((a) => a.blobId).join(',');
  const readAttachment = (email) => async (blobId) => (await api.email.getAttachment(email.id, blobId, email.accountId)).data;

  /** Read the message's attachments for an invoice, then show the notice (or remember there is none). */
  async function scan(key, email) {
    if (scanning.has(key)) return;
    scanning.add(key);
    const started = turn;
    try {
      const attachments = attachmentKey(email);
      await stored;
      if (found[key]?.attachments === attachments || scanned[key] === attachments) return;
      const result = await findInvoice(email.attachments, readAttachment(email));
      if (started !== turn) return;
      if (!result) {
        scanned = remember(scanned, key, attachments);
        await Promise.resolve(api.storage.set(SCANNED_KEY, scanned)).catch(() => {});
        return;
      }
      keep(key, result);
      found = remember(found, key, {
        attachments,
        invoice: slimInvoice(result.invoice),
        warnings: checkInvoice(result.invoice).filter((c) => c.level === 'warning').length,
      });
      await Promise.resolve(api.storage.set(FOUND_KEY, found)).catch(() => {});
      if (started !== turn) return;
      tag(email);
      await push(key);
    } catch (err) {
      api.log.warn('e-invoice: could not read the attachments', err);
    } finally {
      if (started === turn) scanning.delete(key);
    }
  }

  /** onReaderNotices: at once from what is known, else after reading the attachments. */
  function readerNotices(email) {
    if (!email?.id) return [];
    const key = messageKey(email);
    views.set(key, { id: email.id, accountId: email.accountId, subject: email.subject, keywords: email.keywords, attachments: email.attachments });
    if (views.size > 300) views.delete(views.keys().next().value);
    const attachments = attachmentKey(email);
    if (found[key]?.attachments === attachments) return noticeFor(key);
    if (scanned[key] === attachments || candidates(email.attachments).length === 0) return [];
    void scan(key, email);
    return [];
  }

  /** The invoice of a message the reader showed: kept, or read again. */
  async function invoiceOf(key) {
    if (invoices.has(key)) return invoices.get(key);
    const view = views.get(key);
    if (!view) return null;
    const started = turn;
    const result = await findInvoice(view.attachments, readAttachment(view));
    if (started !== turn) return null;
    if (result) keep(key, result);
    return result;
  }

  /** The key a notice click names: the reader's view may carry the account where the click doesn't. */
  function keyOf(emailId, accountId) {
    const exact = messageKey({ id: emailId, accountId });
    if (views.has(exact) || accountId) return exact;
    for (const key of views.keys()) if (views.get(key).id === emailId) return key;
    return exact;
  }

  async function onNotice(actionId, context) {
    const key = keyOf(context.emailId, context.accountId);
    const result = await invoiceOf(key);
    const email = views.get(key);
    if (!result || !email) {
      api.toast.error(t('action.failed'));
      return;
    }
    if (actionId === 'show') {
      await openDialog({ invoice: result.invoice, source: result.source, email });
    } else if (actionId === 'forward') {
      if (await forwardToAccounting(api, { email, invoice: result.invoice, source: result.source }) === 'sent') {
        forwarded = (await Promise.resolve(api.storage.get(FORWARDED_KEY)).catch(() => null)) || forwarded;
        await push(key);
      }
    }
  }

  async function showAttachment({ emailId, accountId, blobId, name, type }) {
    if (!kindOf({ name, type })) return;
    const [file, email] = await Promise.all([
      api.email.getAttachment(emailId, blobId, accountId),
      Promise.resolve(api.email.get(emailId, accountId)).catch(() => null),
    ]);
    const kind = kindOf({ name: file.name, type: file.type });
    const result = invoiceFromBytes(kind, file.data);
    if (!result) {
      api.toast.info(t('action.not_invoice', { name: file.name }));
      return;
    }
    await openDialog({ invoice: result.invoice, source: { blobId, name: file.name, kind, embeddedName: result.embeddedName || '' }, email });
  }

  async function onAction({ surface, actionId, context }) {
    try {
      if (surface === 'attachment-menu' && actionId === ACTION_SHOW && context?.emailId && context?.blobId) await showAttachment(context);
      else if (surface === 'reader-notices' && context?.emailId) await onNotice(actionId, context);
    } catch (err) {
      api.log.warn('e-invoice: action failed', err);
      api.toast.error(t('action.failed'));
    }
  }

  /** Whether the message is junk, phishing or deleted, by its keywords or folder. */
  async function isUnwanted(email) {
    const keywords = new Set((email.keywords || []).map((k) => String(k).toLowerCase()));
    if (keywords.has('$phishing') || (keywords.has('$junk') && !keywords.has('$notjunk'))) return true;
    const folders = await Promise.resolve(api.mailboxes.list()).catch(() => null) || [];
    return folders.some((f) => (f.role === 'junk' || f.role === 'trash') && (email.mailboxIds || []).includes(f.id));
  }

  async function lookAtNewEmail(summary) {
    if (api.plugin.settings?.tagMessages === false) return;
    const started = turn;
    const email = await api.email.get(summary.id, summary.accountId);
    if (email && await findInvoice(email.attachments, readAttachment(email)) && started === turn) tag(email);
  }

  async function onNewEmail(summary) {
    if (!summary?.hasAttachment) return undefined;
    const heard = turn;
    if (api.plugin.settings?.autoForward) {
      // Noted at once, not after the messages before it: they can take long,
      // and the page may close or the account change meanwhile.
      try {
        await auto.add(summary);
      } catch (err) {
        api.log.warn('e-invoice: new mail', err);
        return undefined;
      }
      return enqueue(auto.run);
    }
    return enqueue(() => (heard === turn ? lookAtNewEmail(summary) : undefined));
  }

  return { load, registerUi, readerNotices, onAction, onNewEmail, start: auto.start, accountSwitched };
}
