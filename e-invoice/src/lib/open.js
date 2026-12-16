// Opening the invoice dialog and tagging a message, shared by the reader
// notice, the attachment menu and the look at new mail.

import { EINVOICE_KEYWORD } from './scan-cache.js';

export function openInvoiceDialog(api, { invoice, source, email }) {
  return api.ui.openDialog({
    title: api.i18n.t('dialog.title'),
    slot: 'plugin-dialog',
    width: 880,
    extraProps: { invoice, source, email: email ? { id: email.id, accountId: email.accountId, subject: email.subject } : null },
  });
}

/** Tag the message so the list shows a badge and the E-invoices filter finds it. */
export function tagInvoice(api, email) {
  if (api.plugin.settings?.tagMessages === false) return;
  if ((email.keywords || []).includes(EINVOICE_KEYWORD)) return;
  void Promise.resolve(api.email.setKeyword(email.id, EINVOICE_KEYWORD, email.accountId)).catch(() => {});
}
