/**
 * External Mail Warning guards the inbox in two directions:
 *
 *   1. Outgoing: onBeforeEmailSend asks before sending to recipients outside
 *      the safe domains, with the recipients listed (api.ui.confirm items).
 *   2. Incoming: a reader notice drawn by the host (onReaderNotices) marks a
 *      message from a sender outside the safe domains, or one whose sender
 *      checks (SPF, DKIM, DMARC, reverse DNS) failed.
 *
 * Safe domains (merged): the administrator's list (configSchema safeDomains,
 * read with api.config.get and kept current with api.config.onChange), the
 * user's own (settings safeDomainsCsv, a list of domains) and the domains of
 * the user's sending identities when treatIdentityDomainAsSafe is on. With no
 * safe domain known at all, no sender counts as external (every one would);
 * only failed checks raise the notice.
 *
 * Bulwark 1.19 and later warn about external mail themselves (Organisation >
 * Security); the plugin steps back per switch (src/lib/handover.js).
 */

import {
  addressOf, authFailures, domainOf, externalRecipients, externalSenders, normaliseDomain, parseDomains,
} from './lib/domains.js';
import { coreConfirmsRecipients, coreLabelsSenders } from './lib/handover.js';

let api = null;

/**
 * Settled once activate() has what the notices need. The reader may ask
 * before that (many plugins starting); the answer waits for it, up to 4 s
 * of the host's 5.
 */
let markReady;
const ready = new Promise((resolve) => { markReady = resolve; });
const whenReady = () => Promise.race([ready, new Promise((resolve) => setTimeout(resolve, 4000))]);
let adminDomains = [];
let identityDomains = [];
let myAddresses = new Set();

const t = (key, vars) => api.i18n.t(key, vars);
const settings = () => api?.plugin?.settings || {};

function listOf(items) {
  try {
    return new Intl.ListFormat(api.i18n.getLocale?.() || 'en', { type: 'conjunction' }).format(items);
  } catch {
    return items.join(', ');
  }
}

async function readAdminDomains() {
  try {
    adminDomains = parseDomains((await api.config.get())?.safeDomains);
  } catch (err) {
    api.log.warn('Could not read the safe domains of the administrator', err);
  }
}

async function refreshIdentities() {
  try {
    const identities = await api.user.getIdentities();
    const emails = (Array.isArray(identities) ? identities : [])
      .map((i) => String(i?.email || '').trim().toLowerCase())
      .filter(Boolean);
    identityDomains = [...new Set(emails.map(domainOf).filter(Boolean))];
    for (const e of emails) void rememberMyAddress(e);
  } catch (err) {
    api.log.warn('Could not load the sending addresses', err);
  }
}

async function rememberMyAddress(addr) {
  const norm = addressOf(addr).toLowerCase();
  if (!norm || myAddresses.has(norm)) return;
  myAddresses.add(norm);
  await api.storage.set('myAddresses', [...myAddresses]);
}

/** Every safe domain: the administrator's, the user's own and their sending domains. */
export function safeDomains(extra = []) {
  const own = settings().treatIdentityDomainAsSafe !== false ? [...identityDomains, ...extra] : [];
  return [...new Set([...adminDomains, ...parseDomains(settings().safeDomainsCsv), ...own].map(normaliseDomain).filter(Boolean))];
}

function isFromSelf(email) {
  return Array.isArray(email?.from) && email.from.length > 0 && email.from.every((s) => myAddresses.has(addressOf(s?.email).toLowerCase()));
}

/** The notice for a message, or none. */
export function noticesFor(email) {
  if (!api || !email || coreLabelsSenders(api) || settings().warnOnIncoming === false) return [];
  const fails = settings().warnOnAuthFailure !== false ? authFailures(email) : [];
  if (fails.length > 0) {
    return [{
      id: 'unverified',
      tone: 'danger',
      icon: 'alert-triangle',
      title: t('notice.unverified'),
      text: t('notice.unverified_text', { checks: listOf(fails) }),
    }];
  }
  if (isFromSelf(email)) return [];
  const safe = safeDomains();
  if (safe.length === 0 || externalSenders(email, safe).length === 0) return [];
  return [{ id: 'external', tone: 'warning', icon: 'alert-triangle', title: t('notice.external') }];
}

export const hooks = {
  async onReaderNotices(_notices, { email } = {}) {
    await whenReady();
    return noticesFor(email);
  },

  async onBeforeEmailSend(email) {
    if (!email || !api) return undefined;
    // Bulwark asks itself; asking here too would be a second dialog.
    if (coreConfirmsRecipients(api)) return undefined;
    void rememberMyAddress(email.fromEmail);
    const from = domainOf(email.fromEmail);
    const externals = externalRecipients(email, safeDomains(from ? [from] : []), settings().warnOnCcBcc !== false);
    if (externals.length === 0) return undefined;
    const answer = await api.ui.confirm({
      title: t('confirm.title'),
      message: externals.length === 1 ? t('confirm.message_one') : t('confirm.message_other', { count: externals.length }),
      items: externals.slice(0, 100).map((e) => e.address),
      confirmLabel: t('confirm.send'),
      danger: true,
    });
    return answer === true ? undefined : false;
  },

  onNewEmailReceived(notif) {
    if (!api || coreLabelsSenders(api) || settings().notifyOnIncomingExternal !== true || !notif?.from) return;
    const senders = (Array.isArray(notif.from) ? notif.from : [notif.from]).map((s) => (typeof s === 'string' ? { email: s } : s));
    const email = { from: senders };
    if (isFromSelf(email)) return;
    const safe = safeDomains();
    if (safe.length === 0) return;
    const [first] = externalSenders(email, safe);
    if (first) api.toast.warning(t('toast.incoming', { domain: first.domain }));
  },

  // Keep the sending domains current when identities are added or changed.
  onIdentitiesLoaded() {
    if (api) void refreshIdentities();
  },
};

export async function activate(pluginApi) {
  api = pluginApi;
  const stored = await api.storage.get('myAddresses');
  myAddresses = new Set((Array.isArray(stored) ? stored : []).map((s) => String(s).trim().toLowerCase()));
  api.config.onChange((config) => { adminDomains = parseDomains(config?.safeDomains); });
  // Ready before the first message opens: the notice is answered at once.
  await Promise.all([readAdminDomains(), refreshIdentities()]);
  markReady();
}
