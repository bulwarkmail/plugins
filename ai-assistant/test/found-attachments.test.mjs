import { describe, expect, it } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { allStrings } from '../src/lib/i18n.js';
import { toolsFor, runTool } from '../src/lib/tools.js';
import { CONTEXT_BUDGET, budgetOf } from '../src/lib/areas/context.js';

// read_attachment on a message the assistant found itself (search_mail,
// read_message), not only on the open one (#59): read_message lists the
// attachments, read_attachment takes the message's id, in the user's own
// mail and in team and shared mailboxes.

const FEATURES = { attachmentText: true, attachmentImages: true, threads: true, listSelection: true };
const ON = { on: true, attachments: true, text: true, images: true, thread: true, selection: true, mentions: true };

// A bank receipt in a team mailbox: a tracking pixel first, then the PDF.
const RECEIPT = {
  id: '1',
  accountId: 'g',
  subject: 'EFT DEKONTU',
  from: [{ name: 'Bank', email: 'noreply@bank.example' }],
  receivedAt: '2026-12-01T09:00:00Z',
  text: 'Your receipt is attached.',
  attachments: [
    { blobId: 'px', name: 'pixel.gif', type: 'image/gif', size: 43, inline: true },
    { blobId: 'pdf', name: 'dekont.pdf', type: 'application/pdf', size: 52000, inline: false },
  ],
};
const OPEN_ATTACHMENTS = [{ index: 1, blobId: 'own-pdf', name: 'agenda.pdf', type: 'application/pdf', size: 40000, inline: false }];

function makeApi(handlers = {}) {
  return fakeApi({
    translations: allStrings(),
    hostFeatures: FEATURES,
    handlers: {
      'email.get': async (id, accountId) => (id === '1' && accountId === 'g' ? RECEIPT : null),
      'mailboxes.list': async () => [{ id: 'inbox', name: 'Inbox', role: 'inbox' }, { id: 'g:inbox', name: 'Inbox', role: 'inbox' }],
      'email.getAttachmentText': async (_id, blobId) => ({ name: blobId === 'pdf' ? 'dekont.pdf' : 'agenda.pdf', type: 'application/pdf', size: 52000, format: 'pdf', status: 'ok', text: 'Amount: 1,250.00 TRY', truncated: false, pages: 1 }),
      ...handlers,
    },
  });
}
const ctxWith = (context = {}, extra = {}) => ({
  lookups: true, actions: 'manual', mode: 'reader', zone: 'Europe/Berlin',
  context: { flags: ON, email: null, thread: false, selection: null, mentioned: [], ...context },
  ...extra,
});
const names = (ctx) => toolsFor(ctx).map((t) => t.name);

describe('read_attachment without an open message', () => {
  it('is offered with lookups and attachments on, without an open email', () => {
    expect(names(ctxWith())).toContain('read_attachment');
    expect(names(ctxWith({}, { lookups: false }))).not.toContain('read_attachment');
    expect(names(ctxWith({ flags: { ...ON, attachments: false } }))).not.toContain('read_attachment');
    // "More context" off: no flags at all.
    expect(names({ lookups: true })).not.toContain('read_attachment');
  });

  it('takes a message id from search_mail', () => {
    const tool = toolsFor(ctxWith()).find((t) => t.name === 'read_attachment');
    expect(Object.keys(tool.parameters.properties)).toContain('id');
  });
});

describe('read_message lists the attachments', () => {
  it('numbers them as read_attachment takes them, with the id to give', async () => {
    const api = makeApi();
    const text = await runTool(api, 'read_message', { id: 'g:1' }, ctxWith());
    expect(text).toContain('Attachments (read one with read_attachment, id "g:1"):\n2. dekont.pdf (application/pdf, 51 KB)');
    // The tracking pixel is no attachment for the model.
    expect(text).not.toContain('pixel.gif');
    // Before the text, so a long message can't push it out.
    expect(text.indexOf('dekont.pdf')).toBeLessThan(text.indexOf('Your receipt is attached.'));
  });

  it('leaves them out when attachments may not be read', async () => {
    const api = makeApi();
    expect(await runTool(api, 'read_message', { id: 'g:1' }, ctxWith({ flags: { ...ON, attachments: false } }))).not.toContain('dekont.pdf');
    expect(await runTool(api, 'read_message', { id: 'g:1' })).not.toContain('dekont.pdf');
    const locked = makeApi({ 'email.get': async () => ({ ...RECEIPT, blobsReadable: false }) });
    expect(await runTool(locked, 'read_message', { id: 'g:1' }, ctxWith())).not.toContain('dekont.pdf');
  });
});

describe('read_attachment with a message id', () => {
  it('reads a found message\'s attachment in its own account, with the same number read_message gave', async () => {
    const api = makeApi();
    const ctx = ctxWith();
    const out = await runTool(api, 'read_attachment', { id: 'g:1', index: 2 }, ctx);
    expect(out).toContain('<attachment name="dekont.pdf" format="pdf" pages="1">\nAmount: 1,250.00 TRY\n</attachment>');
    expect(api.calls('email.get').map((c) => c.args)).toEqual([['1', 'g']]);
    expect(api.calls('email.getAttachmentText')[0].args).toEqual(['1', 'pdf', { maxChars: 20000, accountId: 'g' }]);
    // The same budget as the open message's attachments.
    expect(budgetOf(ctx).chars).toBe(CONTEXT_BUDGET - 'Amount: 1,250.00 TRY'.length);
  });

  it('finds it by name and says which attachments there are when the name is wrong', async () => {
    const api = makeApi();
    expect(await runTool(api, 'read_attachment', { id: 'g:1', name: 'dekont' }, ctxWith())).toContain('Amount: 1,250.00 TRY');
    await expect(runTool(api, 'read_attachment', { id: 'g:1', name: 'invoice.pdf' }, ctxWith())).rejects.toThrow(/no such attachment[\s\S]*2\. dekont\.pdf/);
  });

  it('says what is wrong with the message', async () => {
    const api = makeApi({ 'email.get': async (id) => (id === 'plain' ? { ...RECEIPT, id, attachments: [] } : id === 'locked' ? { ...RECEIPT, id, blobsReadable: false } : null) });
    await expect(runTool(api, 'read_attachment', { id: 'gone', index: 1 }, ctxWith())).rejects.toThrow(/no message with that id/);
    await expect(runTool(api, 'read_attachment', { id: 'plain', index: 1 }, ctxWith())).rejects.toThrow(/has no attachments/);
    await expect(runTool(api, 'read_attachment', { id: 'locked', index: 1 }, ctxWith())).rejects.toThrow(/can't be read/);
    expect(api.calls('email.getAttachmentText')).toHaveLength(0);
  });

  it('asks for the id when no email is open', async () => {
    const api = makeApi();
    await expect(runTool(api, 'read_attachment', { index: 1 }, ctxWith())).rejects.toThrow(/give id/);
  });

  it('reads only the open email\'s attachments with lookups off', async () => {
    const api = makeApi();
    const ctx = ctxWith({ email: { id: 'M1', subject: 'Plan', attachments: OPEN_ATTACHMENTS } }, { lookups: false });
    await expect(runTool(api, 'read_attachment', { id: 'g:1', index: 2 }, ctx)).rejects.toThrow(/only the open email/);
    expect(api.calls('email.get')).toHaveLength(0);
    expect(await runTool(api, 'read_attachment', { index: 1 }, ctx)).toContain('<attachment name="agenda.pdf"');
  });

  it('takes the open email\'s list for its own id, so an attachment taken out of the chat stays out', async () => {
    const api = makeApi({ 'email.get': async () => ({ ...RECEIPT, id: '1', accountId: 'own', attachments: [...RECEIPT.attachments, { blobId: 'secret', name: 'salary.pdf', type: 'application/pdf', size: 9000 }] }) });
    // The user took salary.pdf out: the panel's list has only dekont.pdf.
    const open = { id: '1', accountId: 'own', subject: 'EFT DEKONTU', attachments: [{ index: 2, blobId: 'pdf', name: 'dekont.pdf', type: 'application/pdf', size: 52000 }] };
    const ctx = ctxWith({ email: open });
    await expect(runTool(api, 'read_attachment', { id: '1', name: 'salary.pdf' }, ctx)).rejects.toThrow(/no such attachment/);
    expect(api.calls('email.get')).toHaveLength(0);
  });

  it('reads nothing of an open email whose attachments the panel left out', async () => {
    // A message of a login this webmail can't read (or every chip taken out): the panel hands an empty list.
    const api = makeApi({ 'email.get': async () => RECEIPT });
    const ctx = ctxWith({ email: { id: '1', accountId: 'other-login', subject: 'EFT DEKONTU', attachments: [] } });
    await expect(runTool(api, 'read_attachment', { id: '1', index: 2 }, ctx)).rejects.toThrow(/no attachments that can be read here/);
    expect(api.calls('email.get')).toHaveLength(0);
    expect(api.calls('email.getAttachmentText')).toHaveLength(0);
  });

  it('reads another account\'s message with the open one\'s id from that account', async () => {
    const api = makeApi();
    const ctx = ctxWith({ email: { id: '1', accountId: 'own', subject: 'Plan', attachments: OPEN_ATTACHMENTS } });
    expect(await runTool(api, 'read_attachment', { id: 'g:1', index: 2 }, ctx)).toContain('Amount: 1,250.00 TRY');
    expect(api.calls('email.get').map((c) => c.args)).toEqual([['1', 'g']]);
  });
});
