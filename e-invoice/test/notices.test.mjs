// @vitest-environment jsdom
// The reader notice above a message with an e-invoice.
import { describe, expect, it, vi } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import * as plugin from '../src/index.js';
import { overdueDays } from '../src/lib/background.js';
import { fixture, makePdf, manifest } from './helpers.mjs';

const pdf = makePdf([{ name: 'factur-x.xml', content: fixture('zugferd-cii.xml') }]);
const email = {
  id: 'm1', subject: 'Rechnung', keywords: [],
  attachments: [{ blobId: 'p1', name: 'Rechnung.pdf', type: 'application/pdf', size: pdf.length, inline: false }],
};

async function start({ handlers = {}, stored = {}, settings = {} } = {}) {
  const getAttachment = vi.fn(async () => ({ name: 'Rechnung.pdf', type: 'application/pdf', size: pdf.length, data: pdf.buffer }));
  const api = fakeApi({
    translations: manifest.locales,
    settings: { forwardWhat: 'forward.all', tagMessages: true, accountingAddress: 'books@example.com', ...settings },
    handlers: {
      'config.get': async () => ({}),
      'email.getAttachment': getAttachment,
      'email.forward': async () => ({ sent: true, emailId: 's1', to: ['books@example.com'] }),
      ...handlers,
    },
  });
  for (const [k, v] of Object.entries(stored)) await api.storage.set(k, v);
  await plugin.activate(api);
  return { api, getAttachment };
}

const pushed = (api) => api.calls('ui.setReaderNotices').at(-1)?.args;

describe('the reader notice', () => {
  it('reads the attachments, then shows the invoice in one line with Show and Forward, and tags it', async () => {
    const { api } = await start();
    expect(plugin.hooks.onReaderNotices([], { email })).toEqual([]);
    await vi.waitFor(() => expect(api.calls('ui.setReaderNotices')).toHaveLength(1));
    const [target, [notice]] = pushed(api);
    expect(target).toEqual({ id: 'm1' });
    expect(notice).toMatchObject({ id: 'invoice', icon: 'file-invoice', actions: [{ id: 'show', label: 'Show invoice', primary: true }, { id: 'forward', label: 'Forward to accounting' }] });
    expect(notice.title).toMatch(/^Invoice RE-2026-117 from Musterlieferant GmbH, €846\.00, due /);
    // No eyebrow with the format, no pills.
    expect(JSON.stringify(notice)).not.toMatch(/ZUGFeRD|Factur-X/);
    expect(api.calls('email.setKeyword').map((c) => c.args)).toEqual([['m1', '$einvoice', undefined]]);
  });

  it('shows the notice at once when the message opens again, also after a reload, without reading anything', async () => {
    const first = await start();
    plugin.hooks.onReaderNotices([], { email });
    await vi.waitFor(() => expect(first.api.calls('ui.setReaderNotices')).toHaveLength(1));
    const stored = first.api.storageSnapshot();

    const { getAttachment } = await start({ stored });
    const [notice] = plugin.hooks.onReaderNotices([], { email });
    expect(notice.title).toMatch(/^Invoice RE-2026-117/);
    expect(getAttachment).not.toHaveBeenCalled();
  });

  it('remembers a PDF without an invoice and doesn’t read it again', async () => {
    const getAttachment = vi.fn(async () => ({ data: new TextEncoder().encode('%PDF-1.4\n%%EOF').buffer }));
    const { api } = await start({ handlers: { 'email.getAttachment': getAttachment } });
    plugin.hooks.onReaderNotices([], { email });
    await vi.waitFor(() => expect(getAttachment).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(plugin.hooks.onReaderNotices([], { email })).toEqual([]);
    expect(getAttachment).toHaveBeenCalledTimes(1);
    expect(api.calls('ui.setReaderNotices')).toEqual([]);
  });

  it('reads an attachment that failed to load again at the next opening', async () => {
    let online = false;
    const { api } = await start({ handlers: { 'email.getAttachment': async () => {
      if (!online) throw new Error('Failed to fetch');
      return { data: pdf.buffer };
    } } });
    plugin.hooks.onReaderNotices([], { email });
    await vi.waitFor(() => expect(api.calls('log.warn')).toHaveLength(1));
    online = true;
    await new Promise((r) => setTimeout(r, 0));
    plugin.hooks.onReaderNotices([], { email });
    await vi.waitFor(() => expect(api.calls('ui.setReaderNotices')).toHaveLength(1));
  });

  it('leaves messages without XML or PDF attachments alone', async () => {
    const { getAttachment } = await start();
    expect(plugin.hooks.onReaderNotices([], { email: { ...email, attachments: [{ blobId: 'i', name: 'photo.jpg', type: 'image/jpeg' }] } })).toEqual([]);
    expect(getAttachment).not.toHaveBeenCalled();
  });

  it('opens the readable invoice and forwards it from the notice, then says it was forwarded', async () => {
    const { api } = await start();
    plugin.hooks.onReaderNotices([], { email });
    await vi.waitFor(() => expect(api.calls('ui.setReaderNotices')).toHaveLength(1));
    plugin.hooks.onAction({ surface: 'reader-notices', actionId: 'show', context: { emailId: 'm1', noticeId: 'invoice' } });
    await vi.waitFor(() => expect(api.calls('ui.openDialog')).toHaveLength(1));
    expect(api.calls('ui.openDialog')[0].args[0].extraProps.invoice.number).toBe('RE-2026-117');

    plugin.hooks.onAction({ surface: 'reader-notices', actionId: 'forward', context: { emailId: 'm1', noticeId: 'invoice' } });
    await vi.waitFor(() => expect(api.calls('email.forward')).toHaveLength(1));
    await vi.waitFor(() => expect(pushed(api)[1][0].text).toMatch(/^Forwarded to books@example\.com on /m));
    expect(pushed(api)[1][0].actions[1]).toEqual({ id: 'forward', label: 'Forward again' });
  });

  it('marks an overdue invoice in the warning tone', async () => {
    const { api } = await start();
    plugin.hooks.onReaderNotices([], { email });
    await vi.waitFor(() => expect(api.calls('ui.setReaderNotices')).toHaveLength(1));
    const [notice] = pushed(api)[1];
    // The fixture's due date lies in the past.
    expect(notice.tone).toBe('warning');
    expect(notice.text).toMatch(/^Due \d+ days ago\./);
  });

  it('counts overdue days only while something is owed', () => {
    const today = new Date('2026-12-16T10:00:00');
    expect(overdueDays({ dueDate: '2026-11-28', totals: { due: 10 } }, today)).toBe(18);
    expect(overdueDays({ dueDate: '2026-12-20', totals: { due: 10 } }, today)).toBe(0);
    expect(overdueDays({ dueDate: '2026-11-28', totals: { due: 0 } }, today)).toBe(0);
    expect(overdueDays({ dueDate: '2026-11-28', isCreditNote: true, totals: { due: 10 } }, today)).toBe(0);
  });

  it('says in words when an attachment can’t be read, without the raw error', async () => {
    const { api } = await start({ handlers: { 'email.getAttachment': async () => { throw new Error('HTTP 500 blob gone'); } } });
    await plugin.hooks.onAction({ surface: 'attachment-menu', actionId: 'show-invoice', context: { emailId: 'm1', blobId: 'p1', name: 'R.pdf', type: 'application/pdf' } });
    await vi.waitFor(() => expect(api.calls('toast.error')).toHaveLength(1));
    expect(api.calls('toast.error')[0].args[0]).toBe("The invoice couldn't be read. Open the attachment itself to see it.");
  });
});
