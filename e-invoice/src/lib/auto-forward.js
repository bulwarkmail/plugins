// Forwarding new e-invoices on their own. Every open webmail hears about new
// mail, so before one of them sends it takes the message:
//   - in this browser with an entry in plugin storage (one key per message),
//     which one tab holds at a time;
//   - for other browsers with a keyword on the message.
// The entry stays until the message is dealt with, also over a reload, so a
// forward that failed is tried again. A send whose answer never came may
// have gone out: its copy is looked for before another try, and when that
// can't be told the user is, instead of accounting getting it twice.

import { currentAddress, forwardToAccounting, forwardedInfo, invoicesToSend, recordForward } from './forward.js';

export const AUTO_KEYWORD = '$einvoice-auto';
export const PENDING_PREFIX = 'auto:';

/** Milliseconds; an object so tests can shorten them. */
export const TIMES = {
  /** Between writing the entry and looking whether another tab wrote it too. */
  settle: 1000,
  /** Up to this long before the last look at the message, so browsers don't look at the same moment. */
  spread: 3000,
  /** How long a tab holds a message without saying so again. */
  lease: 5 * 60_000,
  /** The first wait after a failure; it doubles with each one. */
  retry: 60_000,
};
const MAX_RETRY = 30 * 60_000;
const MAX_TRIES = 6;
/** Messages looked through per folder for a copy that went out. */
const COPY_PAGE = 100;
const DAY = 24 * 60 * 60_000;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
/** The host sends no more forwards in this minute; it says so before it does anything. */
const isRateLimit = (err) => /at most \d+ forwards a minute/.test(String(err?.message ?? err));

/**
 * `findInvoice(email)`: { invoice, source } or null, throws when a file
 * couldn't be read. `onInvoice(email)`: the message holds one.
 * `isUnwanted(email)`: not to be forwarded on its own. `enqueue(work)`: runs
 * after the work before it.
 */
export function createAutoForward(api, { findInvoice, onInvoice, isUnwanted, enqueue }) {
  const t = (key, vars) => api.i18n.t(key, vars);
  const me = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  let timer = null;
  /** Counts the account switches: storage and mail are the new account's from then on. */
  let turn = 0;

  const keyFor = (summary) => `${PENDING_PREFIX}${summary.accountId || ''}:${summary.id}`;

  /** Note a new message; another tab may have done so already. */
  async function add(summary) {
    const key = keyFor(summary);
    if (await api.storage.get(key)) return;
    const now = Date.now();
    await api.storage.set(key, {
      id: summary.id, ...(summary.accountId ? { accountId: summary.accountId } : {}),
      subject: summary.subject || '', at: now, next: now, tries: 0, by: '',
    });
  }

  /** The entry, when this tab holds it now. */
  async function take(key) {
    const entry = await api.storage.get(key);
    if (!entry || entry.next > Date.now()) return null;
    await api.storage.set(key, { ...entry, by: me, next: Date.now() + TIMES.lease });
    await sleep(TIMES.settle);
    const now = await api.storage.get(key);
    return now?.by === me ? now : null;
  }

  /**
   * Whether an earlier send went out: 'sent', 'none', or 'unclear' when a
   * draft of it is there or not everything could be looked through.
   */
  async function findCopy(email, source, since) {
    const address = (await currentAddress(api)).toLowerCase();
    const file = (email.attachments || []).find((a) => a.blobId === source.blobId);
    const folders = (await api.mailboxes.list()).filter((f) => f.role === 'sent' || f.role === 'drafts' || f.role === 'scheduled');
    if (!address || !file || !folders.some((f) => f.role === 'sent')) return 'unclear';
    let unclear = false;
    for (const folder of folders) {
      const page = (await api.email.list({ mailboxId: folder.id, limit: COPY_PAGE })) || [];
      if (page.length === COPY_PAGE && page.every((m) => Date.parse(m.receivedAt) > since)) unclear = true;
      for (const m of page) {
        if (!(m.to || []).some((a) => String(a.email).toLowerCase() === address)) continue;
        // A day of room for clocks that differ.
        if (Date.parse(m.receivedAt) < since - DAY || !String(m.subject || '').includes(email.subject || '')) continue;
        const copy = await api.email.get(m.id, m.accountId);
        if (!(copy?.attachments || []).some((a) => a.size === file.size && (a.name || '') === (file.name || 'attachment'))) continue;
        if (folder.role === 'sent' && !(copy.keywords || []).includes('$draft')) return 'sent';
        unclear = true;
      }
    }
    return unclear ? 'unclear' : 'none';
  }

  /** Deal with one message this tab holds. Resolves to 'done', 'limit' or 'unclear'; throws to be tried again. */
  async function deal(key, entry, started) {
    const switched = () => started !== turn;
    const save = async () => { if (!switched()) await api.storage.set(key, entry); };

    const first = await api.email.get(entry.id, entry.accountId);
    if (switched()) return 'switched';
    if (!first) return 'done';
    const result = await findInvoice(first);
    if (!result) return 'done';
    entry.invoice = true;
    // What the user is told when it can't be forwarded.
    entry.subject = first.subject || result.invoice.number || result.source.name;
    if (switched()) return 'switched';
    onInvoice(first);
    if (await forwardedInfo(api.storage, first)) return 'done';

    if (!entry.marked) await sleep(Math.random() * TIMES.spread);
    const email = await api.email.get(entry.id, entry.accountId);
    if (switched()) return 'switched';
    if (!email) return 'done';
    const keywords = new Set((email.keywords || []).map((k) => String(k).toLowerCase()));
    // Forwarded already, or another browser has it.
    if (keywords.has('$forwarded') || (!entry.marked && keywords.has(AUTO_KEYWORD))) return 'done';
    if (await isUnwanted(email)) return 'done';
    // Before the send is noted: a file that can't be read is no failed send.
    const invoices = await invoicesToSend(api, { email, invoice: result.invoice, source: result.source });
    if (switched()) return 'switched';

    if (entry.since) {
      const copy = await findCopy(email, result.source, entry.since);
      if (switched()) return 'switched';
      if (copy === 'unclear') return 'unclear';
      if (copy === 'sent') {
        await recordForward(api.storage, email, { to: await currentAddress(api), at: new Date(entry.since).toISOString() });
        return 'done';
      }
    }
    if (!entry.marked) {
      // Noted first: a mark this entry doesn't know of counts as another browser's.
      entry.marked = true;
      await save();
      if (switched()) return 'switched';
      try {
        await api.email.updateKeywords(entry.id, { [AUTO_KEYWORD]: true }, entry.accountId);
      } catch (err) {
        // A shared mailbox the user may only read.
        api.log.warn('e-invoice: could not mark the message', err);
      }
    }
    // Noted before the send: without an answer it is not known to have failed.
    entry.since = Date.now();
    await save();
    if (switched()) return 'switched';

    let error = null;
    const outcome = await forwardToAccounting(api, {
      email, invoice: result.invoice, source: result.source, invoices, quiet: true, onError: (err) => { error = err; },
    });
    if (outcome === 'sent') api.toast.info(t('auto.done', { subject: email.subject || '' }));
    if (outcome !== 'failed') return 'done';
    if (isRateLimit(error)) {
      delete entry.since;
      return 'limit';
    }
    throw error ?? new Error('the forward failed');
  }

  function giveUp(entry) {
    // Never known to be an invoice: nothing the user waits for.
    if (entry.invoice) api.toast.error(t('forward.failed', { error: entry.subject }));
  }

  /** Take one message and deal with it. Resolves to 'limit' when the host sends no more for now. */
  async function attempt(key, started) {
    const entry = await take(key);
    if (!entry || started !== turn) return undefined;
    // The question before the first forward can stay open for long.
    const hold = setInterval(() => {
      if (started === turn) void Promise.resolve(api.storage.set(key, { ...entry, next: Date.now() + TIMES.lease })).catch(() => {});
    }, TIMES.lease / 5);
    let outcome;
    try {
      outcome = await deal(key, entry, started);
    } catch (err) {
      api.log.warn('e-invoice: the automatic forward failed', err);
      entry.tries += 1;
      // While its files can't be read, it may still be an invoice.
      const unread = !entry.invoice && Date.now() - entry.at < DAY;
      outcome = entry.tries >= MAX_TRIES && !unread ? 'unclear' : 'later';
    } finally {
      clearInterval(hold);
    }
    // The entry waits in the other account's storage until its lease ends.
    if (started !== turn) return undefined;
    if (outcome === 'later' || outcome === 'limit') {
      const wait = outcome === 'limit' ? TIMES.retry : Math.min(TIMES.retry * 2 ** (entry.tries - 1), MAX_RETRY);
      await api.storage.set(key, { ...entry, by: '', next: Date.now() + wait });
      return outcome;
    }
    await api.storage.remove(key);
    if (outcome === 'unclear') giveUp(entry);
    return outcome;
  }

  async function pending() {
    const keys = ((await api.storage.keys()) || []).filter((k) => k.startsWith(PENDING_PREFIX));
    const entries = await Promise.all(keys.map(async (key) => ({ key, entry: await api.storage.get(key) })));
    return entries.filter((e) => e.entry).sort((a, b) => a.entry.at - b.entry.at);
  }

  /** Deal with every message that is due, and come back for the others. */
  async function run() {
    const started = turn;
    clearTimeout(timer);
    timer = null;
    const waiting = await pending();
    if (!api.plugin.settings?.autoForward) {
      for (const { key } of waiting) if (started === turn) await api.storage.remove(key);
      return;
    }
    for (const { key, entry } of waiting) {
      if (started !== turn) return;
      if (entry.next <= Date.now() && (await attempt(key, started)) === 'limit') break;
    }
    if (started !== turn) return;
    const left = await pending();
    if (left.length === 0 || timer || started !== turn) return;
    const next = Math.min(...left.map((e) => e.entry.next));
    // Not at once: after the limit the ones that are due wait too.
    timer = setTimeout(() => { void enqueue(run); }, Math.min(Math.max(next - Date.now(), TIMES.retry), MAX_RETRY));
  }

  /** The signed-in account's waiting messages, after the start and after an account switch. */
  function start() {
    turn += 1;
    clearTimeout(timer);
    timer = null;
    return enqueue(run);
  }

  return { add, run, start };
}
