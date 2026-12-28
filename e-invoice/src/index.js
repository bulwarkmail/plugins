// E-invoices for Bulwark: XRechnung and ZUGFeRD / Factur-X shown as a
// readable invoice, and forwarded to accounting in one click.
//
// Above a message with an e-invoice the host draws a reader notice
// (onReaderNotices); the list badge is a keyword badge; the readable
// invoice is the plugin's dialog.

import { setApi } from './ui/host.js';
import { openInvoiceDialog, tagInvoice } from './lib/open.js';
import { InvoiceView } from './ui/InvoiceView.jsx';
import { createBackground } from './lib/background.js';

let background = null;

export async function activate(api) {
  setApi(api);
  background = createBackground(api, {
    openDialog: (props) => openInvoiceDialog(api, props),
    tag: (email) => tagInvoice(api, email),
  });
  await background.load();
  await background.registerUi();
  void background.start();
  api.i18n.onLocaleChange(() => { void background.registerUi(); });
  api.plugin.onSettingsChange(() => { void background.registerUi(); });
}

// Hooks answer at once; the work runs on (the host gives up on slow hooks
// and turns off plugins whose hooks keep failing).
export const hooks = {
  onAction(event) {
    if (background) void background.onAction(event);
  },
  onNewEmailReceived(email) {
    if (background) void background.onNewEmail(email);
  },
  onAccountSwitch() {
    if (background) void background.accountSwitched();
  },
  onReaderNotices(_notices, { email } = {}) {
    return background ? background.readerNotices(email) : [];
  },
};

export const slots = {
  'plugin-dialog': { component: InvoiceView },
};
