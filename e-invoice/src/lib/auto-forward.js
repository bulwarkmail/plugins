// Forwarding new e-invoices on their own. Every open webmail hears about new
// mail, so before one of them sends it takes the message:
//   - in this browser with an entry in plugin storage (one key per message),
//     which one tab holds at a time;
//   - for other browsers with a keyword on the message.
// The entry stays until the message is dealt with, also over a reload, so a
// forward that failed is tried again. A send whose answer never came may
// have gone out: its copy is looked for before another try, and when that
// can't be told the user is, instead of accounting getting it twice.

import { ADDRESS_KEY, currentAddress, isAddress, forwardToAccounting, forwardedInfo, invoicesToSend, recordForward } from './forward.js';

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
const JOINING = `${AUTO_KEYWORD}-joining:`;
const CLAIM = `${AUTO_KEYWORD}-claim:`;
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
    const started = turn;
    const key = keyFor(summary);
    if (await api.storage.get(key) || started !== turn) return;
    const now = Date.now();
    await api.storage.set(key, {
      id: summary.id, ...(summary.accountId ? { accountId: summary.accountId } : {}),
      subject: summary.subject || '', at: now, next: now, tries: 0, by: '',
    });
  }

  /** The entry, when this tab holds it now. */
  async function take(key, started) {
    const entry = await api.storage.get(key);
    if (!entry || entry.next > Date.now() || started !== turn) return null;
    await api.storage.set(key, { ...entry, by: me, next: Date.now() + TIMES.lease });
    await sleep(TIMES.settle);
    if (started !== turn) return null;
    const now = await api.storage.get(key);
    return started === turn && now?.by === me ? now : null;
  }

  // email.get can return the open message from memory in the signed-in account.
  // Search goes to the server, even when the user has just opened this invoice.
  async function serverKeywords(email) {
    const at = Date.parse(email.receivedAt);
    const query = Number.isFinite(at)
      ? { after: new Date(at - 1000).toISOString(), before: new Date(at + 1000).toISOString(), limit: 50 }
      : { hasAttachment: true, limit: 50 };
    let otherAccount = false;
    for (let position = 0; position < 1000; position += query.limit) {
      const page = await api.email.search({ ...query, position });
      if (!Array.isArray(page)) break;
      const row = page.find((m) => m.id === email.id && (!email.accountId || !m.accountId || m.accountId === email.accountId));
      if (row) return (row.keywords || []).map((k) => String(k).toLowerCase());
      if (email.accountId && page.some((m) => m.accountId && m.accountId !== email.accountId)) otherAccount = true;
      if (page.length < query.limit) break;
    }
    if (email.accountId && !otherAccount) {
      const prefix = `${email.accountId}:`;
      if ((email.mailboxIds || []).some((id) => String(id).startsWith(prefix))) otherAccount = true;
    }
    if (email.accountId && !otherAccount) {
      const sample = await Promise.resolve(api.email.list({ limit: 1 })).catch(() => null);
      if (Array.isArray(sample) && sample.some((m) => m.accountId && m.accountId !== email.accountId)) otherAccount = true;
    }
    if (email.accountId && !otherAccount) {
      const prefix = `${email.accountId}:`;
      const folders = await Promise.resolve(api.mailboxes.list()).catch(() => null);
      if (Array.isArray(folders) && folders.some((f) => String(f.id || '').startsWith(prefix))) otherAccount = true;
    }
    // For a shared or team account, email.search without a folder only scans the
    // signed-in account, while email.get(id, accountId) reads from the server.
    if (otherAccount && email.accountId) {
      const fresh = await api.email.get(email.id, email.accountId);
      if (fresh) return (fresh.keywords || []).map((k) => String(k).toLowerCase());
    }
    throw new Error('could not check the invoice on the server');
  }

  // Register before checking whether entry is still open. The first claim
  // closes entry in the same Email/set. Anyone who saw it open must now
  // have either a joining mark or a claim. Wait for joining marks to clear,
  // then every browser sees the same set of claims and picks the same winner.
  async function claim(email, entry, save, switched) {
    const update = async (changes) => {
      if (switched() || await api.email.updateKeywords(email.id, changes, email.accountId) !== true) {
        throw new Error('could not mark the invoice');
      }
    };
    if (!entry.claim) {
      entry.claim = me;
      if (!await save()) return null;
    }
    const joining = JOINING + entry.claim;
    const mine = CLAIM + entry.claim;
    // Entries saved by v1.1.4 only set $einvoice-auto (entry.marked) without a claim id.
    const taken = (ks) => ks.includes('$forwarded')
      || (ks.includes(AUTO_KEYWORD) && (!entry.marked || ks.some((k) => k.startsWith(CLAIM))));
    let keys = await serverKeywords(email);
    if (!taken(keys)) {
      await update({ [joining]: true });
      keys = await serverKeywords(email);
      if (!keys.includes(joining)) throw new Error('could not confirm the joining mark');
      if (!taken(keys)) {
        await update({ [joining]: false, [mine]: true, [AUTO_KEYWORD]: true });
        keys = await serverKeywords(email);
        if (!keys.includes(mine) || !keys.includes(AUTO_KEYWORD)) throw new Error('could not confirm the claim');
      }
    }
    if (keys.includes(joining)) await update({ [joining]: false });
    if (keys.includes('$forwarded') || !keys.includes(mine)) return false;
    if (keys.some((k) => k.startsWith(JOINING))) throw new Error('another browser is joining');
    return keys.filter((k) => k.startsWith(CLAIM)).sort()[0] === mine;
  }

  // The host can lose its answer after accepting the forward. A matching
  // subject and file size prove nothing, and a missing copy doesn't prove
  // failure (undo delay, filing rules, or a full page of newer messages).
  async function sentCopy(entry) {
    if (!entry.reference || !entry.to) return false;
    const target = entry.to.toLowerCase();
    const folders = (await api.mailboxes.list()) || [];
    for (const folder of folders.filter((f) => f.role === 'sent')) {
      const page = (await api.email.list({ mailboxId: folder.id, limit: COPY_PAGE })) || [];
      for (const m of page) {
        if (!(m.to || []).some((a) => String(a.email).toLowerCase() === target)) continue;
        const at = Date.parse(m.receivedAt);
        if (Number.isFinite(at) && at < entry.since - DAY) continue;
        const copy = await api.email.get(m.id, m.accountId);
        if (!copy) throw new Error('could not read the sent copy');
        if (copy.text?.split(/\r?\n/).some((line) => line.trim() === entry.reference)
          && !(copy.keywords || []).some((k) => String(k).toLowerCase() === '$draft')) return true;
      }
    }
    return false;
  }

  /** Deal with one message this tab holds. Resolves to 'done', 'limit' or 'unclear'; throws to be tried again. */
  async function deal(key, entry, started) {
    const switched = () => started !== turn;
    const save = async () => {
      if (switched() || (await api.storage.get(key))?.by !== me) return false;
      await api.storage.set(key, { ...entry, next: Date.now() + TIMES.lease });
      return true;
    };

    const first = await api.email.get(entry.id, entry.accountId);
    if (switched()) return 'switched';
    if (!first) {
      entry.missing = true;
      throw new Error('could not read the message');
    }
    delete entry.missing;
    const result = await findInvoice(first);
    if (!result) return 'done';
    entry.invoice = true;
    // What the user is told when it can't be forwarded.
    entry.subject = first.subject || result.invoice.number || result.source.name;
    if (switched()) return 'switched';
    onInvoice(first);
    if (await forwardedInfo(api.storage, first)) return 'done';

    if (entry.since) {
      const sent = await sentCopy(entry);
      if (switched()) return 'switched';
      if (!sent) return 'unclear';
      await recordForward(api.storage, first, { to: entry.to, at: new Date(entry.since).toISOString() });
      return 'done';
    }
    if (!entry.claim) await sleep(Math.random() * TIMES.spread);
    const email = await api.email.get(entry.id, entry.accountId);
    if (switched()) return 'switched';
    if (!email) throw new Error('could not read the message');
    const keywords = new Set((email.keywords || []).map((k) => String(k).toLowerCase()));
    // Forwarded already, or another browser has it.
    if (keywords.has('$forwarded') || (!entry.claim && !entry.marked && keywords.has(AUTO_KEYWORD))) return 'done';
    if (await isUnwanted(email)) return 'done';
    // Before the send is noted: a file that can't be read is no failed send.
    const invoices = await invoicesToSend(api, { email, invoice: result.invoice, source: result.source });
    if (switched()) return 'switched';

    const address = await currentAddress(api);
    if (switched()) return 'switched';
    if (!isAddress(address)) {
      if (!entry.needsAddress) api.toast.error(t('auto.address', { subject: entry.subject }));
      entry.needsAddress = true;
      return 'address';
    }
    delete entry.needsAddress;
    const claimed = await claim(email, entry, save, switched);
    if (claimed === null) return 'switched';
    if (!claimed) return 'done';
    // Noted before the send: without an answer it is not known to have failed.
    entry.to = address;
    entry.since = Date.now();
    entry.reference = `[EI-${entry.since.toString(36)}-${Math.random().toString(36).slice(2)}]`;
    if (!await save()) return 'switched';

    let error = null;
    const outcome = await forwardToAccounting(api, {
      email, invoice: result.invoice, source: result.source, invoices, address, reference: entry.reference, quiet: true,
      canRecord: () => !switched(),
      onError: (err) => { error = err; },
    });
    if (switched()) return 'switched';
    if (outcome === 'sent') api.toast.info(t('auto.done', { subject: email.subject || '' }));
    if (outcome !== 'failed') return 'done';
    if (isRateLimit(error)) {
      delete entry.since;
      return 'limit';
    }
    throw error ?? new Error('the forward failed');
  }

  function giveUp(entry) {
    if (entry.since) api.toast.error(t('auto.unclear', { subject: entry.subject }));
    else if (entry.invoice) api.toast.error(t('forward.failed', { error: entry.subject }));
    else api.toast.error(entry.subject ? t('auto.unread', { subject: entry.subject }) : t('auto.unread_unnamed'));
  }

  /** Take one message and deal with it. Resolves to 'limit' when the host sends no more for now. */
  async function attempt(key, started) {
    const entry = await take(key, started);
    if (!entry || started !== turn) return undefined;
    // The question before the first forward can stay open for long.
    let active = true;
    let holding = false;
    const hold = setInterval(() => {
      if (!active || holding || started !== turn) return;
      holding = true;
      void (async () => {
        try {
          const cur = await api.storage.get(key);
          if (active && started === turn && cur?.by === me) {
            await api.storage.set(key, { ...entry, next: Date.now() + TIMES.lease });
          }
        } catch { /* lease expires if storage is unreachable */ }
        finally { holding = false; }
      })();
    }, TIMES.lease / 5);
    let outcome;
    try {
      outcome = await deal(key, entry, started);
    } catch (err) {
      api.log.warn('e-invoice: the automatic forward failed', err);
      entry.tries += 1;
      // While its files can't be read, it may still be an invoice.
      const unread = !entry.missing && !entry.invoice && Date.now() - entry.at < DAY;
      outcome = entry.tries >= MAX_TRIES && !unread ? 'unclear' : 'later';
    } finally {
      active = false;
      clearInterval(hold);
    }
    // The entry waits in the other account's storage until its lease ends, or another tab took it.
    if (started !== turn || outcome === 'switched' || (await api.storage.get(key))?.by !== me) return undefined;
    if (outcome === 'address') {
      await api.storage.set(key, { ...entry, by: '', next: Date.now() + MAX_RETRY });
      return outcome;
    }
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

  function addressChanged() {
    const started = turn;
    void enqueue(async () => {
      let woke = false;
      for (const { key, entry } of await pending()) {
        if (started !== turn) return;
        if (entry.needsAddress && !entry.by) {
          await api.storage.set(key, { ...entry, next: 0 });
          woke = true;
        }
      }
      if (woke && started === turn) await run();
    });
  }
  api.plugin.onSettingsChange(addressChanged);
  api.config.onChange(addressChanged);
  api.storage.onChange(ADDRESS_KEY, addressChanged);

  return { add, run, start };
}
