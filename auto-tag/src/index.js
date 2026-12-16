/**
 * Auto Tag: tags new mail as Newsletter, Invoice or GitHub.
 *
 *   - The tags are the app's own (keywords `$label:<id>`), registered with
 *     api.keywords.add so they show with a name and colour in the list and
 *     under Tags. Removing the plugin removes the tags it added
 *     (onUninstall); the messages keep their keywords, as when a user
 *     deletes a tag in Settings.
 *   - onNewEmailReceived checks each new message while the webmail is open.
 *     The newsletter rule reads the List-Unsubscribe header with
 *     api.email.getHeaders, only when the cheaper rules didn't match.
 *   - api.plugin.onSettingsChange picks up the rules without a reload.
 */

/** The tags, in the order the rules are tried. Ids are the part after `$label:`. */
export const TAGS = [
  { id: 'github', setting: 'tagGithub', label: 'tag.github' },
  { id: 'invoice', setting: 'tagInvoice', label: 'tag.invoice' },
  { id: 'newsletter', setting: 'tagNewsletter', label: 'tag.newsletter' },
];
export const keywordOf = (id) => `$label:${id}`;

/** All sender addresses as one lowercase string. */
function fromText(email) {
  const list = Array.isArray(email?.from) ? email.from : email?.from ? [email.from] : [];
  return list.map((a) => (typeof a === 'string' ? a : `${a?.name || ''} <${a?.email || ''}>`)).join(', ').toLowerCase();
}

const subjectText = (email) => String(email?.subject || '').toLowerCase();

const INVOICE_WORDS = ['invoice', 'receipt', 'payment confirmation', 'order confirmation', 'billing statement', 'rechnung', 'quittung'];
const NEWSLETTER_WORDS = ['weekly digest', 'monthly update', 'newsletter'];

/** Rules that need nothing but the new-mail summary. */
const QUICK = {
  github: (email) => /(^|[<\s])(notifications|noreply)@github\.com/.test(fromText(email)),
  invoice: (email) => INVOICE_WORDS.some((w) => subjectText(email).includes(w)),
  newsletter: (email) => fromText(email).includes('newsletter') || NEWSLETTER_WORDS.some((w) => subjectText(email).includes(w)),
};

/** The tag for a new message, or null. Reads headers only when the quick rules found nothing. */
export async function tagFor(api, email, settings) {
  const on = TAGS.filter((tag) => settings?.[tag.setting] !== false);
  const quick = on.find((tag) => QUICK[tag.id](email));
  if (quick) return quick.id;
  if (!on.some((tag) => tag.id === 'newsletter')) return null;
  try {
    const headers = await api.email.getHeaders(String(email.id), ['List-Unsubscribe'], email.accountId || undefined);
    return headers?.['List-Unsubscribe']?.length ? 'newsletter' : null;
  } catch (err) {
    api.log.warn('auto-tag: could not read the headers', err);
    return null;
  }
}

let pluginApi = null;

/** The tags as the app shows them, named in the user's language. */
async function registerTags(api) {
  const t = (key) => api.i18n.t(key);
  try {
    await api.keywords.add(TAGS.map((tag) => ({ id: tag.id, label: t(tag.label) })));
  } catch (err) {
    api.log.warn('auto-tag: could not add the tags', err);
  }
}

export const hooks = {
  async onNewEmailReceived(email) {
    if (!pluginApi || !email?.id) return;
    const id = await tagFor(pluginApi, email, pluginApi.plugin.settings);
    if (!id) return;
    const keyword = keywordOf(id);
    if (email.keywords?.[keyword]) return;
    try {
      await pluginApi.email.setKeyword(String(email.id), keyword, email.accountId || undefined);
    } catch (err) {
      pluginApi.log.warn(`auto-tag: could not tag "${email.subject || ''}"`, err);
    }
  },

  // The tags this plugin added go with it (only its own: a tag the user made
  // with the same name stays).
  async onUninstall() {
    if (!pluginApi) return;
    await pluginApi.keywords.remove(TAGS.map((tag) => tag.id));
  },
};

export async function activate(api) {
  pluginApi = api;
  // Named once, in the language of the moment; the user may rename them in
  // Settings like any tag. Tags that exist already are left as they are.
  await registerTags(api);
}
