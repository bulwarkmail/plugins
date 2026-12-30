// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import * as plugin from '../src/index.js';
import { PENDING_PREFIX, TIMES } from '../src/lib/auto-forward.js';
import { fixture, makePdf, manifest } from './helpers.mjs';

Object.assign(TIMES, { settle: 5, spread: 0, retry: 5 });

const enc = (s) => new TextEncoder().encode(s);
const xml = enc(fixture('xrechnung-ubl.xml'));
const message = {
  id: 'm1', receivedAt: '2026-12-01T10:00:00Z', subject: 'Rechnung RE-2026-117', keywords: [],
  attachments: [{ blobId: 'x1', name: 'RE-2026-117.xml', type: 'application/xml', size: xml.length, inline: false }],
};

// The open message can be stale. Search reads the server's keywords.
function mailbox() {
  const marks = new Map();
  return {
    'email.updateKeywords': async (id, changes) => {
      const keys = marks.get(id) ?? new Set();
      for (const [k, on] of Object.entries(changes)) on ? keys.add(k) : keys.delete(k);
      marks.set(id, keys);
      return true;
    },
    'email.search': async () => [...marks].map(([id, keys]) => ({ id, keywords: [...keys] })),
    seen: (id) => { if (!marks.has(id)) marks.set(id, new Set()); },
  };
}

async function start({ settings = {}, handlers = {} } = {}) {
  const server = mailbox();
  const get = handlers['email.get'] ?? (async (id) => (id === 'm1' ? message : null));
  const api = fakeApi({
    translations: manifest.locales,
    settings: { forwardWhat: 'forward.all', tagMessages: true, autoForward: false, accountingAddress: 'books@example.com', ...settings },
    handlers: {
      ...server,
      'config.get': async () => ({}),
      'email.getAttachment': async () => ({ name: 'RE-2026-117.xml', type: 'application/xml', size: xml.length, data: xml.buffer }),
      'email.forward': async () => ({ sent: true, emailId: 's1', to: ['books@example.com'] }),
      ...handlers,
      'email.get': async (id, account) => { server.seen(id); return get(id, account); },
    },
  });
  await plugin.activate(api);
  return api;
}

describe('background', () => {
  it('offers "Show as invoice" on XML and PDF attachments and an E-invoices filter', async () => {
    const api = await start();
    expect(api.calls('ui.setActions').map((c) => c.args)).toEqual([[
      'attachment-menu',
      [expect.objectContaining({ id: 'show-invoice', label: 'Show as invoice', mimeTypes: ['application/pdf', 'application/xml', 'text/xml'] })],
    ]]);
    expect(api.calls('ui.setListFilters')[0].args[0]).toEqual([expect.objectContaining({ label: 'E-invoices', hasKeyword: '$einvoice' })]);
  });

  it('opens the invoice from an attachment menu, and says so when a file holds none', async () => {
    const api = await start();
    await plugin.hooks.onAction({ surface: 'attachment-menu', actionId: 'show-invoice', context: { emailId: 'm1', blobId: 'x1', name: 'RE-2026-117.xml', type: 'application/xml' } });
    await vi.waitFor(() => expect(api.calls('ui.openDialog')).toHaveLength(1));
    expect(api.calls('ui.openDialog')[0].args[0].extraProps).toMatchObject({ source: { blobId: 'x1', kind: 'xml' }, email: { id: 'm1' } });

    const other = await start({ handlers: { 'email.getAttachment': async () => ({ name: 'scan.pdf', type: 'application/pdf', data: enc('%PDF-1.4').buffer }) } });
    await plugin.hooks.onAction({ surface: 'attachment-menu', actionId: 'show-invoice', context: { emailId: 'm1', blobId: 'p', name: 'scan.pdf', type: 'application/pdf' } });
    await vi.waitFor(() => expect(other.calls('toast.info')).toHaveLength(1));
    expect(other.calls('toast.info')[0].args[0]).toBe('scan.pdf is not an e-invoice');
  });

  it('tags new e-invoices, and forwards them only when the user turned that on', async () => {
    const api = await start();
    await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
    await vi.waitFor(() => expect(api.calls('email.setKeyword')).toHaveLength(1));
    expect(api.calls('email.forward')).toEqual([]);

    const auto = await start({ settings: { autoForward: true } });
    await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
    await vi.waitFor(() => expect(auto.calls('email.forward')).toHaveLength(1));
    expect(auto.calls('toast.info')[0].args[0]).toBe('Forwarded the e-invoice "Rechnung RE-2026-117" to accounting');
    // Not twice.
    await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(auto.calls('email.forward')).toHaveLength(1);
  });

  it('does not forward junk, deleted or unverified messages on its own', async () => {
    const mail = {
      junkFolder: { mailboxIds: ['junk'] },
      trashFolder: { mailboxIds: ['trash'] },
      markedJunk: { keywords: ['$Junk'] },
      markedPhishing: { keywords: ['$phishing', '$notjunk'] },
      markedNotJunk: { keywords: ['$junk', '$notjunk'] },
      failedDmarc: { auth: { spf: { result: 'pass' }, dmarc: { result: 'fail' } } },
      softfail: { auth: { spf: { result: 'softfail' }, dmarc: { result: 'none' } } },
      ordinary: {},
    };
    const api = await start({
      settings: { autoForward: true },
      handlers: {
        'email.get': async (id) => ({ ...message, id, mailboxIds: ['inbox'], ...mail[id] }),
        'mailboxes.list': async () => ['inbox', 'junk', 'trash'].map((role) => ({ id: role, name: role, role })),
      },
    });
    for (const id of Object.keys(mail)) void plugin.hooks.onNewEmailReceived({ id, hasAttachment: true });
    // New mail is handled in order, so once the last one went out all were looked at.
    const forwarded = () => api.calls('email.forward').map((c) => c.args[0]);
    await vi.waitFor(() => expect(forwarded()).toContain('ordinary'));
    expect(forwarded()).toEqual(['markedNotJunk', 'ordinary']);
    // They still get their tag.
    expect(api.calls('email.setKeyword')).toHaveLength(8);
  });

  describe('forwarding on its own', () => {
    const SENT = { id: 's1', to: [{ email: 'books@example.com' }], subject: 'Fwd: Rechnung RE-2026-117', receivedAt: new Date().toISOString() };
    const mailboxes = async () => [{ id: 'sent', role: 'sent' }, { id: 'drafts', role: 'drafts' }];
    const waiting = (api) => Object.keys(api.storageSnapshot()).filter((k) => k.startsWith(PENDING_PREFIX));
    /** Forwards that answer as `answers` says, one after the other. */
    const forwards = (...answers) => async () => {
      const next = answers.length > 1 ? answers.shift() : answers[0];
      if (next instanceof Error) throw next;
      return next;
    };
    const ok = { sent: true, emailId: 's1', to: ['books@example.com'] };

    it('sends a message once when the webmail is open in two tabs', async () => {
      const { createBackground } = await import('../src/lib/background.js');
      const settings = { forwardWhat: 'forward.all', tagMessages: false, autoForward: true, accountingAddress: 'books@example.com' };
      const server = mailbox();
      server.seen('m1');
      const handlers = {
        ...server,
        'config.get': async () => ({}),
        'email.get': async () => message,
        'email.getAttachment': async () => ({ data: xml.buffer }),
        'email.forward': async () => ok,
      };
      const tabs = [0, 1].map(() => fakeApi({ translations: manifest.locales, settings, handlers }));
      Object.defineProperty(tabs[1], 'storage', { value: tabs[0].storage });
      await Promise.all(tabs.map((api) => createBackground(api, { tag() {} }).onNewEmail({ id: 'm1', hasAttachment: true })));
      expect(tabs.flatMap((api) => api.calls('email.forward'))).toHaveLength(1);
      expect(waiting(tabs[0])).toEqual([]);
    });

    it('does not send twice or revive the queue when a tab loses its lease to another tab', async () => {
      const { createBackground } = await import('../src/lib/background.js');
      const savedLease = TIMES.lease;
      TIMES.lease = 300;
      try {
        const settings = { forwardWhat: 'forward.all', tagMessages: false, autoForward: true, accountingAddress: 'books@example.com' };
        const server = mailbox();
        server.seen('m1');
        let tab1Waiting;
        let releaseTab1;
        let tab2Sending;
        let releaseTab2;
        const tab1Paused = new Promise((resolve) => { tab1Waiting = resolve; });
        const tab1Resume = new Promise((resolve) => { releaseTab1 = resolve; });
        const tab2StartedForward = new Promise((resolve) => { tab2Sending = resolve; });
        const tab2FinishForward = new Promise((resolve) => { releaseTab2 = resolve; });
        let tab1Searches = 0;
        const baseHandlers = {
          ...server,
          'config.get': async () => ({}),
          'email.get': async () => message,
          'email.getAttachment': async () => ({ data: xml.buffer }),
          'email.forward': async () => ok,
        };
        const tab1 = fakeApi({
          translations: manifest.locales,
          settings,
          handlers: {
            ...baseHandlers,
            // Tab 1's confirmation read after setting its claim answers late (after lease expires).
            'email.search': async (...args) => {
              if (++tab1Searches === 3) {
                tab1Waiting();
                await tab1Resume;
              }
              return server['email.search'](...args);
            },
          },
        });
        const tab2 = fakeApi({
          translations: manifest.locales,
          settings,
          handlers: {
            ...baseHandlers,
            'email.forward': async () => {
              tab2Sending();
              await tab2FinishForward;
              return ok;
            },
          },
        });
        Object.defineProperty(tab2, 'storage', { value: tab1.storage });

        const run1 = createBackground(tab1, { tag() {} }).onNewEmail({ id: 'm1', hasAttachment: true });
        await tab1Paused;

        // Tab 1's lease expires while its server call is still in flight; Tab 2 takes over and starts forwarding.
        const [key] = waiting(tab1);
        await tab1.storage.set(key, { ...(await tab1.storage.get(key)), next: 0 });
        const run2 = createBackground(tab2, { tag() {} }).onNewEmail({ id: 'm1', hasAttachment: true });
        await tab2StartedForward;

        // Wait for Tab 1's lease-renewal interval (TIMES.lease / 5 = 60ms) to tick while Tab 2 owns the entry.
        await new Promise((r) => setTimeout(r, 90));

        releaseTab1();
        await run1;
        releaseTab2();
        await run2;

        expect([...tab1.calls('email.forward'), ...tab2.calls('email.forward')]).toHaveLength(1);
        expect(waiting(tab1)).toEqual([]);
      } finally {
        TIMES.lease = savedLease;
      }
    });

    it('does not copy a pending invoice into the next account when switching accounts during take', async () => {
      const api = await start({ settings: { autoForward: true } });
      const origGet = api.storage.get.bind(api.storage);
      let switched = false;
      let reads = 0;
      api.storage.get = async (key) => {
        const value = await origGet(key);
        // 1st read: add(), 2nd read: pending(), 3rd read: take()
        if (!switched && key === `${PENDING_PREFIX}:m1` && ++reads === 3) {
          switched = true;
          api.switchAccount('b');
          plugin.hooks.onAccountSwitch({ accountId: 'b', previousAccountId: 'a' });
        }
        return value;
      };
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await new Promise((r) => setTimeout(r, 30));
      expect(Object.keys(api.storageOf('b')).filter((k) => k.startsWith(PENDING_PREFIX))).toEqual([]);
      expect(api.calls('email.forward')).toEqual([]);
    });

    it('elects one sender across browsers even when email.get returns a stale open message', async () => {
      const { createBackground } = await import('../src/lib/background.js');
      const server = mailbox();
      server.seen('m1');
      let release;
      const both = new Promise((resolve) => { release = resolve; });
      let writers = 0;
      const handlers = {
        ...server,
        'email.get': async () => message,
        'email.getAttachment': async () => ({ data: xml.buffer }),
        'email.updateKeywords': async (...args) => {
          if (++writers === 2) release();
          await both;
          return server['email.updateKeywords'](...args);
        },
        'email.forward': async () => ok,
      };
      const settings = { autoForward: true, accountingAddress: 'books@example.com' };
      const browsers = [0, 1].map(() => fakeApi({ translations: manifest.locales, settings, handlers }));
      await Promise.all(browsers.map((api) => createBackground(api, { tag() {} }).onNewEmail({ id: 'm1', hasAttachment: true })));
      await vi.waitFor(() => expect(browsers.flatMap(waiting)).toEqual([]));
      expect(browsers.flatMap((api) => api.calls('email.forward'))).toHaveLength(1);
    });

    it.each([false, new Error('offline')])('does not send without a confirmed claim (%s)', async (result) => {
      const api = await start({ settings: { autoForward: true }, handlers: { 'email.updateKeywords': forwards(result) } });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(api.calls('toast.error')).toHaveLength(1));
      expect(api.calls('email.forward')).toHaveLength(0);
    });

    it('waits without marking the invoice until an accounting address is set', async () => {
      const api = await start({ settings: { autoForward: true, accountingAddress: '' } });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(api.calls('toast.error')[0]?.args[0]).toMatch(/accounting address/));
      expect(waiting(api)).toHaveLength(1);
      expect(api.calls('email.updateKeywords')).toHaveLength(0);
      expect(api.calls('email.forward')).toHaveLength(0);
      api.changeSettings({ accountingAddress: 'new@example.com' });
      await vi.waitFor(() => expect(api.calls('email.forward')[0]?.args[1].to).toEqual(['new@example.com']));
      expect(waiting(api)).toEqual([]);
    });

    it('retries instead of falling back to the user address when admin config fails transiently', async () => {
      let calls = 0;
      const api = await start({
        settings: { autoForward: true, accountingAddress: 'personal@example.org' },
        handlers: {
          'config.get': async () => {
            if (++calls === 1) throw new Error('HTTP 502');
            return { lockAddress: true, accountingAddress: 'company@example.org' };
          },
        },
      });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(api.calls('email.forward')).toHaveLength(1));
      expect(api.calls('email.forward')[0].args[1].to).toEqual(['company@example.org']);
      expect(api.calls('toast.error')).toEqual([]);
      expect(waiting(api)).toEqual([]);
    });

    it('leaves a message another browser has taken', async () => {
      const api = await start({ settings: { autoForward: true }, handlers: { 'email.get': async () => ({ ...message, keywords: ['$einvoice-auto'] }) } });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(api.calls('email.get')).toHaveLength(2));
      await vi.waitFor(() => expect(waiting(api)).toEqual([]));
      expect(api.calls('email.forward')).toEqual([]);
    });

    it('notes new mail at once, also while another message is dealt with', async () => {
      const api = await start({ settings: { autoForward: true }, handlers: { 'email.get': () => new Promise(() => {}) } });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(api.calls('email.get')).toHaveLength(1));
      await plugin.hooks.onNewEmailReceived({ id: 'm2', hasAttachment: true });
      await vi.waitFor(() => expect(waiting(api)).toEqual([`${PENDING_PREFIX}:m1`, `${PENDING_PREFIX}:m2`]));
    });

    it('knows its own mark again when the page closes right after it was set', async () => {
      let marked = false;
      const settings = { autoForward: true };
      const server = mailbox();
      server.seen('m1');
      const closed = await start({ settings, handlers: {
        ...server,
        'email.updateKeywords': async (id, changes) => {
          await server['email.updateKeywords'](id, changes);
          if (!changes['$einvoice-auto']) return true;
          marked = true;
          return new Promise(() => {});
        },
      } });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(marked).toBe(true));
      const [key] = waiting(closed);
      const entry = await closed.storage.get(key);

      const api = await start({ handlers: server });
      await api.storage.set(key, { ...entry, next: 0 });
      api.changeSettings(settings);
      await plugin.hooks.onAccountSwitch({ accountId: 'a', previousAccountId: 'b' });
      await vi.waitFor(() => expect(api.calls('email.forward')).toHaveLength(1));
    });

    it('forwards a pending entry saved by v1.1.4 (marked without a claim) instead of dropping it', async () => {
      const server = mailbox();
      await server['email.updateKeywords']('m1', { '$einvoice-auto': true });
      const api = await start({
        settings: { autoForward: true },
        handlers: {
          ...server,
          'email.get': async () => ({ ...message, keywords: ['$einvoice-auto'] }),
        },
      });
      const key = `${PENDING_PREFIX}:m1`;
      await api.storage.set(key, { id: 'm1', subject: message.subject, at: Date.now(), next: 0, tries: 0, by: '', marked: true, invoice: true });
      await plugin.hooks.onAccountSwitch({ accountId: 'a', previousAccountId: 'b' });
      await vi.waitFor(() => expect(api.calls('email.forward')).toHaveLength(1));
      expect(waiting(api)).toEqual([]);

      // When another upgraded browser already holds a claim alongside $einvoice-auto, do not resend.
      const claimedServer = mailbox();
      await claimedServer['email.updateKeywords']('m1', { '$einvoice-auto': true, '$einvoice-auto-claim:other': true });
      const second = await start({
        settings: { autoForward: true },
        handlers: {
          ...claimedServer,
          'email.get': async () => ({ ...message, keywords: ['$einvoice-auto', '$einvoice-auto-claim:other'] }),
        },
      });
      await second.storage.set(key, { id: 'm1', subject: message.subject, at: Date.now(), next: 0, tries: 0, by: '', marked: true, invoice: true });
      await plugin.hooks.onAccountSwitch({ accountId: 'a', previousAccountId: 'b' });
      await vi.waitFor(() => expect(waiting(second)).toEqual([]));
      expect(second.calls('email.forward')).toHaveLength(0);
    });

    it('forwards shared-account invoices even when the primary mailbox is empty', async () => {
      const server = mailbox();
      const api = await start({
        settings: { autoForward: true },
        handlers: {
          'email.updateKeywords': (id, changes, accountId) => (accountId === 'team' ? server['email.updateKeywords'](id, changes) : false),
          // Primary account is empty: search and list without a shared folder return nothing.
          'email.search': async () => [],
          'email.list': async () => [],
          'mailboxes.list': async () => [{ id: 'inbox', role: 'inbox' }, { id: 'team:inbox', role: 'inbox' }],
          'email.get': async (id, accountId) => {
            if (id !== 'm1' || accountId !== 'team') return null;
            const rows = await server['email.search']();
            const keywords = rows.find((r) => r.id === id)?.keywords ?? [];
            return { ...message, accountId: 'team', mailboxIds: ['team:inbox'], keywords };
          },
        },
      });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', accountId: 'team', hasAttachment: true });
      await vi.waitFor(() => expect(api.calls('email.forward')).toHaveLength(1));
      expect(api.calls('email.forward')[0].args[1].accountId).toBe('team');
      expect(api.calls('toast.error')).toEqual([]);
      expect(waiting(api)).toEqual([]);
    });

    it.each([1, 2])('keeps new mail when read %i of the original returns null', async (missing) => {
      let reads = 0;
      const api = await start({ settings: { autoForward: true }, handlers: {
        'email.get': async () => (++reads === missing ? null : message),
      } });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(api.calls('email.forward')).toHaveLength(1));
      expect(waiting(api)).toEqual([]);
    });

    it('warns neutrally when it never manages to read the incoming message', async () => {
      const api = await start({ settings: { autoForward: true }, handlers: { 'email.get': async () => null } });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', subject: 'March invoice', hasAttachment: true });
      await vi.waitFor(() => expect(api.calls('toast.error')[0]?.args[0]).toBe('Could not check "March invoice" for an e-invoice.'));
      expect(waiting(api)).toEqual([]);
    });

    it('checks an unreadable Sent copy again without resending the invoice', async () => {
      let copies = 0;
      const api = await start({ settings: { autoForward: true }, handlers: {
        'email.forward': forwards(new Error('Failed to fetch')),
        'mailboxes.list': mailboxes,
        'email.list': async () => [SENT],
        'email.get': async (id) => (id === 'm1' ? message : (++copies === 1 ? null
          : { ...SENT, text: api.calls('email.forward')[0].args[1].text })),
      } });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(api.storageSnapshot().forwarded?.[':m1']).toBeTruthy());
      expect(api.calls('email.forward')).toHaveLength(1);
    });

    it('goes on trying while the attachments can not be read', async () => {
      let online = false;
      const api = await start({ settings: { autoForward: true }, handlers: { 'email.getAttachment': async () => {
        if (!online) throw new Error('Failed to fetch');
        return { data: xml.buffer };
      } } });
      const key = `${PENDING_PREFIX}:m1`;
      await api.storage.set(key, { id: 'm1', subject: '', at: Date.now(), next: 0, tries: 5, by: '' });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(async () => expect((await api.storage.get(key)).tries).toBe(6));
      online = true;
      await api.storage.set(key, { ...await api.storage.get(key), by: '', next: 0 });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(api.calls('email.forward')).toHaveLength(1));
    });

    it('waits when the host sends no more for now, and sends then', async () => {
      const api = await start({ settings: { autoForward: true }, handlers: { 'email.forward': forwards(new Error('email.forward: at most 10 forwards a minute'), ok) } });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(api.calls('toast.info')).toHaveLength(1));
      expect(api.calls('email.forward')).toHaveLength(2);
      expect(waiting(api)).toEqual([]);
    });

    it('warns instead of resending when the server lost the answer and Sent is still empty', async () => {
      const api = await start({
        settings: { autoForward: true },
        handlers: { 'email.forward': forwards(new Error('Failed to fetch'), ok), 'mailboxes.list': mailboxes, 'email.list': async () => [] },
      });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(api.calls('toast.error')[0]?.args[0]).toMatch(/Check Sent/));
      expect(api.calls('email.forward')).toHaveLength(1);
    });

    it('does not count another invoice with the same subject, file name and size as sent', async () => {
      const api = await start({
        settings: { autoForward: true },
        handlers: {
          'email.forward': forwards(new Error('Failed to fetch')),
          'mailboxes.list': mailboxes,
          'email.list': async () => [SENT],
          'email.get': async (id) => (id === 'm1' ? message : { ...SENT, text: 'Invoice 118', attachments: message.attachments }),
        },
      });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(api.calls('toast.error')).toHaveLength(1));
      expect(api.storageSnapshot().forwarded).toBeUndefined();
      expect(api.calls('email.forward')).toHaveLength(1);
    });

    it('does not send again when the copy is in Sent', async () => {
      const api = await start({
        settings: { autoForward: true },
        handlers: {
          'email.forward': forwards(new Error('Failed to fetch')),
          'mailboxes.list': mailboxes,
          'email.list': async ({ mailboxId }) => (mailboxId === 'sent' ? [SENT] : []),
          'email.get': async (id) => (id === 'm1' ? message : { ...SENT, text: api.calls('email.forward')[0].args[1].text, keywords: ['$seen'], attachments: message.attachments }),
        },
      });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(api.storageSnapshot().forwarded).toMatchObject({ ':m1': { to: 'books@example.com' } }));
      expect(api.calls('email.forward')).toHaveLength(1);
      expect(api.calls('toast.error')).toEqual([]);
    });

    it.each([
      ['Rechnung RE-2026-117', 'Check Sent before forwarding "Rechnung RE-2026-117" again. Delivery could not be confirmed.'],
      // Without a subject by the invoice's number, not the message's id.
      ['', 'Check Sent before forwarding "RE-2026-117" again. Delivery could not be confirmed.'],
    ])('tells the user when it cannot know whether the forward went out (subject "%s")', async (subject, told) => {
      const api = await start({
        settings: { autoForward: true },
        handlers: { 'email.get': async () => ({ ...message, subject }), 'email.forward': forwards(new Error('Failed to fetch')), 'mailboxes.list': async () => [] },
      });
      await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: true });
      await vi.waitFor(() => expect(api.calls('toast.error')).toHaveLength(1));
      expect(api.calls('toast.error')[0].args[0]).toBe(told);
      expect(api.calls('email.forward')).toHaveLength(1);
      expect(waiting(api)).toEqual([]);
    });
  });

  it('starts afresh for the account switched to', async () => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const api = await start({ handlers: { 'email.getAttachment': async () => { await held; return { data: xml.buffer }; } } });
    plugin.hooks.onReaderNotices([], { email: message });
    await vi.waitFor(() => expect(api.calls('email.getAttachment')).toHaveLength(1));
    // The other account's storage: it has its own record of what was forwarded.
    await api.storage.set('found', { ':m2': { attachments: 'x1', invoice: { number: 'B-1', seller: { name: 'B' }, currency: 'EUR', totals: {}, dueDate: '' }, warnings: 0 } });
    await api.storage.set('forwarded', { ':m2': { to: 'books@example.com', at: '2026-12-01T10:00:00.000Z' } });
    plugin.hooks.onAccountSwitch({ accountId: 'b', previousAccountId: 'a' });
    await vi.waitFor(() => expect(plugin.hooks.onReaderNotices([], { email: { ...message, id: 'm2' } })[0]?.text).toMatch(/^Forwarded to books@example\.com/));
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(Object.keys(api.storageSnapshot().found)).toEqual([':m2']);
    expect(api.calls('email.setKeyword')).toEqual([]);
  });

  it('leaves mail without attachments alone', async () => {
    const api = await start({ settings: { autoForward: true } });
    await plugin.hooks.onNewEmailReceived({ id: 'm1', hasAttachment: false });
    await new Promise((r) => setTimeout(r, 20));
    expect(api.calls('email.get')).toEqual([]);
  });

  it('badges tagged messages in the list with a keyword badge the host draws', async () => {
    const api = await start();
    expect(api.calls('ui.setKeywordBadges')[0].args[0]).toEqual([{ keyword: '$einvoice', label: 'E-invoice', icon: 'file-invoice', tone: 'info', title: 'XRechnung or ZUGFeRD invoice' }]);
    expect(plugin.hooks.onEmailListItemRender).toBeUndefined();
    const off = await start({ settings: { tagMessages: false } });
    expect(off.calls('ui.setKeywordBadges')[0].args[0]).toEqual([]);
  });

  it('reads a PDF attachment from the menu too', async () => {
    const pdf = makePdf([{ name: 'factur-x.xml', content: fixture('zugferd-cii.xml') }]);
    const api = await start({ handlers: { 'email.getAttachment': async () => ({ name: 'R.pdf', type: 'application/pdf', data: pdf.buffer }) } });
    await plugin.hooks.onAction({ surface: 'attachment-menu', actionId: 'show-invoice', context: { emailId: 'm1', blobId: 'p', name: 'R.pdf', type: 'application/pdf' } });
    await vi.waitFor(() => expect(api.calls('ui.openDialog')).toHaveLength(1));
    expect(api.calls('ui.openDialog')[0].args[0].extraProps.source).toMatchObject({ kind: 'pdf', embeddedName: 'factur-x.xml' });
  });
});
