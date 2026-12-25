// The mail accounts the assistant can look into: the user's own, team
// mailboxes (group accounts) and mailboxes other people shared. The webmail
// names the folders and calendars of another account "<accountId>:<id>".
// Message ids repeat across accounts, so a message of another account goes
// to the model as "<accountId>:<id>" too, and back to the webmail with its
// account.

const SEP = ':';

/**
 * The login account that became the active one: { accountId, at }. The
 * background part writes it into that account's storage, so the frames that
 * stay open hear of the switch (useAccountKey in ui/common.jsx).
 */
export const ACCOUNT_KEY = 'account:active';

/** Whether a folder or calendar id is one of another account's. */
export const inOtherAccount = (id) => String(id ?? '').includes(SEP);

/** The account in front of another account's folder or calendar id. */
export const accountOfId = (id) => (inOtherAccount(id) ? String(id).slice(0, String(id).indexOf(SEP)) : undefined);

/** The folders of another account, or the user's own when accountId is not given. */
export function foldersOf(mailboxes, accountId) {
  return (mailboxes ?? []).filter((m) => (accountId ? accountOfId(m.id) === accountId : !inOtherAccount(m.id)));
}

/**
 * The account a message is in when that is not the user's own, else
 * undefined. The webmail stamps every message with its account; one of
 * another account's folders carries the same id.
 */
export function otherAccountOf(email, mailboxes) {
  const accountId = email?.accountId;
  return accountId && foldersOf(mailboxes, accountId).length ? String(accountId) : undefined;
}

/**
 * The account of the message shown next to the panel: its id in another
 * account, null in the user's own, undefined when it can't be told. The
 * webmail leaves the account out when the list shows one account only; the
 * message is read for it then.
 */
export async function shownAccount(api, email) {
  try {
    const mailboxes = (await api.mailboxes.list()) ?? [];
    if (!mailboxes.some((m) => inOtherAccount(m.id))) return null;
    const accountId = email.accountId ?? (await api.email.get(email.id))?.accountId;
    return accountId ? (otherAccountOf({ accountId }, mailboxes) ?? null) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * otherAccountOf as a function of the message alone, with the folders read
 * once. Without the folders it is the account the message is stamped with:
 * the webmail takes the user's own by name too.
 */
export async function otherAccounts(api) {
  let mailboxes = null;
  try {
    mailboxes = (await api.mailboxes.list()) ?? [];
  } catch { /* the stamp decides */ }
  return (email) => (mailboxes ? otherAccountOf(email, mailboxes) : (email?.accountId || undefined));
}

/** How the model names a message: its id, with the account in front in another account. */
export const messageRef = (id, accountId) => (accountId ? `${accountId}${SEP}${id}` : String(id ?? ''));

/** A message reference back to { id, accountId? }. */
export function parseMessageRef(ref) {
  const value = String(ref ?? '').trim();
  const at = value.indexOf(SEP);
  return at > 0 ? { id: value.slice(at + 1), accountId: value.slice(0, at) } : { id: value };
}

/**
 * Whether a message reference names the message open next to the panel: the
 * same id in the same account (ctx.openEmailId, ctx.openEmailAccountId; the
 * composer has no open message). The webmail leaves out the account of an
 * open message when the list shows one account only; the bare id is read
 * from that account then, as the open message is.
 */
export async function isOpenMessage(api, ref, ctx = {}) {
  const { id, accountId: named } = parseMessageRef(ref);
  if (!ctx.openEmailId || id !== String(ctx.openEmailId)) return false;
  const open = ctx.openEmailAccountId;
  if (!named && !open) return true;
  const accountOf = async (account) => (await api.email.get(id, ...(account ? [account] : [])))?.accountId ?? account;
  const [wanted, shown] = await Promise.all([accountOf(named), open ?? accountOf()]);
  return !wanted || wanted === shown;
}

/**
 * The login's mail accounts ([{ accountId, name, kind, isOpen }]), or []
 * where the webmail can't list them (before Bulwark 1.19).
 */
export async function mailAccounts(api) {
  try {
    if (typeof api.user?.getMailAccounts !== 'function') return [];
    const list = await api.user.getMailAccounts();
    return Array.isArray(list) ? list.filter((a) => a && typeof a.accountId === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * One of the accounts by its name or address, as the user says it ("info",
 * "info@example.com"): the exact name first, then the one name that fits.
 */
export function findAccount(accounts, wanted) {
  const want = String(wanted ?? '').trim().toLowerCase();
  if (!want) return null;
  const name = (a) => String(a.name ?? '').toLowerCase();
  const exact = accounts.find((a) => name(a) === want || a.accountId === String(wanted).trim());
  if (exact) return exact;
  const local = (value) => value.split('@')[0];
  const partial = accounts.filter((a) => name(a) && (name(a).includes(want) || local(want) === local(name(a))));
  return partial.length === 1 ? partial[0] : null;
}
