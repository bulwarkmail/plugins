/**
 * Reply-All Guardrail: asks before reply-all (and, if the user wants, before
 * any send) when the message would reach at least a set number of people.
 *
 * Threshold: the administrator's `forceThreshold` (when set) and the user's
 * own `threshold` are compared and the smaller wins, so admins can tighten
 * the floor without stopping users from tightening it further.
 *
 * The question is the host's confirm dialog with the recipients as its list
 * (a sheet on phones). The user's own addresses (their identities) are left
 * out of the count when "Leave out my own addresses" is on.
 */

// The bare, lowercased address from "Name <addr>" (how the host formats
// outgoing recipients) or a plain "addr".
export function normaliseEmail(addr) {
  if (!addr) return '';
  const s = String(addr).trim();
  const m = s.match(/<([^<>]*)>\s*$/);
  return (m ? m[1] : s).trim().toLowerCase();
}

function collect(lists, exclude, display) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      const n = normaliseEmail(typeof entry === 'string' ? entry : entry?.email);
      if (!n || exclude.has(n) || seen.has(n)) continue;
      seen.add(n);
      out.push({ address: n, label: display(entry) });
    }
  }
  return out;
}

export function outgoingRecipients(email, exclude) {
  return collect([email.to, email.cc, email.bcc], exclude, (a) => String(a).trim());
}

/** The people in a raw address header: `"Bob, Jr." <bob@x.org>, Team: a@x.org, b@x.org;` */
export function parseAddresses(value) {
  const text = String(value ?? '').replace(/\r?\n[ \t]+/g, ' ');
  const out = [];
  let part = '';
  let quoted = false;
  let angle = false;
  let comment = 0;
  const take = () => {
    const email = normaliseEmail(part);
    if (email.includes('@')) {
      const name = part.includes('<') ? part.slice(0, part.lastIndexOf('<')).trim().replace(/^"(.*)"$/, '$1').replace(/\\(["\\])/g, '$1') : '';
      // An encoded name (=?utf-8?...?=) says less than the address alone.
      out.push({ name: name.includes('=?') ? '' : name, email });
    }
    part = '';
    angle = false;
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      part += c;
      if (c === '\\') { i += 1; part += text[i] ?? ''; } else if (c === '"') quoted = false;
    } else if (c === '(') comment += 1;
    else if (comment) { if (c === ')') comment -= 1; }
    else if (c === ',' || c === ';') take();
    else if (c === ':' && !angle) part = ''; // the name of a group
    else {
      if (c === '"') quoted = true;
      else if (c === '<') angle = true;
      else if (c === '>') angle = false;
      part += c;
    }
  }
  take();
  return out;
}

const withoutTag = (address) => address.replace(/\+[^@]*(?=@)/, '');

/**
 * Who the reply goes to besides To and Cc, as the webmail addresses it: the
 * Reply-To addresses when the message has any, else its sender. A message
 * the user sent with a Reply-To of their own keeps the sender: the webmail
 * goes by its To and Cc then. Without loaded headers it is the sender.
 */
function replyTargets(original, exclude) {
  const replyTo = headerValues(original, 'Reply-To').flatMap(parseAddresses);
  if (!replyTo.length) return original.from;
  const ownBase = new Set([...exclude].map(withoutTag));
  const own = (entry) => ownBase.has(withoutTag(normaliseEmail(entry?.email)));
  return own(original.from?.[0]) && replyTo.every(own) ? original.from : replyTo;
}

export function replyAllRecipients(original, exclude) {
  return collect([replyTargets(original, exclude), original.to, original.cc], exclude, (e) => (e?.name ? `${e.name} <${e.email}>` : String(e?.email || '')));
}

/** A header's values from the read view's header map (`{ Name: value | [values] }`). */
function headerValues(email, name) {
  const headers = email?.headers;
  if (!headers || typeof headers !== 'object') return [];
  const wanted = name.toLowerCase();
  const values = Array.isArray(headers)
    ? headers.filter((x) => String(x?.name || '').toLowerCase() === wanted).map((x) => x.value)
    : Object.keys(headers).filter((k) => k.toLowerCase() === wanted).flatMap((k) => headers[k]);
  return values.map((v) => String(v ?? '').trim());
}

/** A header's first value. */
export const headerValue = (email, name) => headerValues(email, name)[0] ?? '';

const stripAngles = (id) => String(id || '').trim().replace(/^<|>$/g, '');

// ─── Module state, set up by activate() ───────────────────────

let pluginApi = null;
let adminThreshold = null;

// Reply-alls the user already confirmed, so the send-time check doesn't ask
// a second time for the same message. Each entry holds the recipients the
// user agreed to and the original's Message-ID, and expires after a while.
const CONFIRMED_TTL_MS = 15 * 60_000;
let confirmed = [];

function rememberConfirmed(original, recipients) {
  const now = Date.now();
  confirmed = confirmed.filter((c) => now - c.at < CONFIRMED_TTL_MS);
  confirmed.push({ at: now, messageId: stripAngles(headerValue(original, 'Message-ID')), recipients: new Set(recipients.map((r) => r.address)) });
}

/**
 * Whether this send is a reply-all the user already confirmed: it goes to
 * no one outside the confirmed recipients and, when both Message-IDs are
 * known, answers the confirmed message. A match is used up.
 */
function takeConfirmed(email, recipients) {
  const now = Date.now();
  confirmed = confirmed.filter((c) => now - c.at < CONFIRMED_TTL_MS);
  const inReplyTo = stripAngles(email.inReplyTo);
  const idx = confirmed.findIndex((c) => (!inReplyTo || !c.messageId || c.messageId === inReplyTo)
    && recipients.every((r) => c.recipients.has(r.address)));
  if (idx < 0) return false;
  confirmed.splice(idx, 1);
  return true;
}

function readAdminThreshold(config) {
  const n = Number(config?.forceThreshold);
  adminThreshold = Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
}

export function effectiveThreshold(settings, admin) {
  const raw = Number(settings?.threshold);
  const user = Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 5;
  return admin !== null && admin < user ? admin : user;
}

/** The user's own addresses, when they are to be left out of the count. */
async function ownAddresses() {
  if (pluginApi.plugin.settings.excludeSelf === false) return new Set();
  try {
    const identities = (await pluginApi.user.getIdentities()) || [];
    return new Set(identities.map((i) => normaliseEmail(i?.email)).filter(Boolean));
  } catch (err) {
    pluginApi.log.warn('could not read the identities', err);
    return new Set();
  }
}

function ask(recipients, mode) {
  const t = (key, vars) => pluginApi.i18n.t(key, vars);
  const count = recipients.length;
  const replyAll = mode === 'reply-all';
  return pluginApi.ui.confirm({
    title: t(replyAll ? 'confirm.replyAllTitle' : 'confirm.sendTitle', { count }),
    message: t('confirm.message'),
    items: recipients.map((r) => r.label),
    confirmLabel: t(replyAll ? 'confirm.replyAll' : 'confirm.send'),
  });
}

// ─── Hooks ────────────────────────────────────────────────────

export const hooks = {
  async onBeforeReplyAll(ctx) {
    if (!ctx?.originalEmail || !pluginApi) return undefined;
    const recipients = replyAllRecipients(ctx.originalEmail, await ownAddresses());
    if (recipients.length < effectiveThreshold(pluginApi.plugin.settings, adminThreshold)) return undefined;
    if (!(await ask(recipients, 'reply-all'))) return false;
    rememberConfirmed(ctx.originalEmail, recipients);
    return undefined;
  },

  async onBeforeEmailSend(email) {
    if (!email || !pluginApi || pluginApi.plugin.settings.warnOnSend === false) return undefined;
    const recipients = outgoingRecipients(email, await ownAddresses());
    if (recipients.length < effectiveThreshold(pluginApi.plugin.settings, adminThreshold)) return undefined;
    // Already confirmed when the user clicked reply-all.
    if (takeConfirmed(email, recipients)) return undefined;
    return (await ask(recipients, 'send')) ? undefined : false;
  },
};

// ─── Activate ─────────────────────────────────────────────────

export async function activate(api) {
  pluginApi = api;
  confirmed = [];
  // Not awaited: the host puts the hooks in once activate returns, and a
  // reply-all before that would not be asked about at all.
  Promise.resolve(api.config.get()).then(readAdminThreshold, (err) => api.log.warn('could not read the organisation threshold', err));
  api.config.onChange(readAdminThreshold);
}
