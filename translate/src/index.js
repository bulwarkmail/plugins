/**
 * Translate: offers to translate a message that is in another language than
 * the user's, through the translation service the administrator set up on
 * the server (api.translate). Runs in the background frame only:
 *
 * - onReaderNotices: a host-drawn notice on foreign mail ("This message is
 *   in Swedish" with "Translate into English"); nothing on mail in the
 *   user's language or whose language can't be told.
 * - onAction: Translate, Show original, Show translation, Try again.
 * - onRenderEmailBody: the translation in place of the message body while
 *   the user wants to see it.
 * - onAccountSwitch, onAfterLogout: the kept translations go.
 *
 * The plugin never names the route or the provider; the host does.
 */

import { createTranslator } from './lib/translator.js';

let translator = null;

export const hooks = {
  onReaderNotices(_notices, { email } = {}) {
    return translator ? translator.readerNotices(email) : [];
  },
  async onAction({ surface, actionId, context } = {}) {
    if (surface !== 'reader-notices' || !translator) return;
    await translator.action(actionId, context);
  },
  onRenderEmailBody(body, ctx) {
    return translator ? translator.renderBody(body, ctx) : body;
  },
  onAccountSwitch() {
    translator?.forget();
  },
  onAfterLogout() {
    translator?.forget();
  },
};

export function activate(api) {
  translator = createTranslator(api);
  // Whether a service is set up; notices before the answer offer translating.
  void translator.start();
}
