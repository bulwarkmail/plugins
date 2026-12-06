import { describe, expect, it } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { allStrings } from '../src/lib/i18n.js';
import { runTool, toolsFor } from '../src/lib/tools.js';
import { MAX_SEARCH_CHARS, MAX_SEARCH_ROWS, SEARCH_ROWS, dayStart, formatPage, hasMailQuery } from '../src/lib/areas/context-search.js';

// The mail search. On a webmail with api.email.query (flag mailQuery) the
// assistant pages past the first results, knows the total, filters by read
// state, stars, attachments, tags, recipient, folder and account, and can
// count without listing. Older webmails keep the search they had.

const OWN = { accountId: 'a', name: 'alice@example.org', kind: 'personal', isOpen: true };
const TEAM = { accountId: 'g', name: 'info@example.org', kind: 'group', isOpen: false };
const FOLDERS = [
  { id: 'inbox', name: 'Inbox', role: 'inbox' },
  { id: 'archive', name: 'Archive', role: 'archive' },
  { id: 'junk', name: 'Junk Mail', role: 'junk' },
  { id: 'trash', name: 'Deleted', role: 'trash' },
  { id: 'g:inbox', name: 'Inbox', role: 'inbox' },
  { id: 'g:junk', name: 'Junk', role: 'junk' },
];
const mail = (id, extra = {}) => ({
  id, accountId: 'a', threadId: `t${id}`, mailboxIds: ['inbox'], keywords: [], hasAttachment: false,
  from: [{ name: 'Ada', email: 'ada@example.org' }], to: [], subject: `Offer ${id}`, receivedAt: '2026-12-02T09:15:00Z', preview: 'Hello, here is the offer', ...extra,
});

function apiWith({ features = { mailQuery: true }, open = OWN, page, handlers = {} } = {}) {
  return fakeApi({
    translations: allStrings(),
    timeZone: 'Europe/Berlin',
    hostFeatures: features,
    handlers: {
      'user.getMailAccounts': async () => [OWN, TEAM].map((a) => ({ ...a, isOpen: a.accountId === open.accountId })),
      'mailboxes.list': async () => FOLDERS,
      'keywords.list': async () => [{ id: 'work', label: 'Work' }, { id: 'home', label: 'Home' }],
      'email.query': async (q) => (page ? page(q) : { emails: [mail('1'), mail('2', { keywords: ['$seen', '$flagged'], hasAttachment: true })], total: 137, position: q.position ?? 0, hasMore: true }),
      ...handlers,
    },
  });
}
const NEW = { lookups: true, zone: 'Europe/Berlin', host: { mailQuery: true } };
const asked = (api) => api.calls('email.query').map((c) => c.args[0]);
const search = (api, args, ctx = NEW) => runTool(api, 'search_mail', args, ctx);

describe('the search the model is offered', () => {
  const schema = (ctx) => toolsFor(ctx).filter((t) => t.name === 'search_mail');

  it('is the old one on a webmail without api.email.query', () => {
    const [tool, ...more] = schema({ lookups: true });
    expect(more).toEqual([]);
    expect(Object.keys(tool.parameters.properties)).toEqual(['text', 'from', 'subject', 'after', 'before', 'account', 'folder', 'limit']);
    expect(schema({ lookups: true, host: { mailQuery: false } })[0]).toEqual(tool);
  });

  it('takes read state, tags, paging and counting where the webmail has them', () => {
    const [tool, ...more] = schema(NEW);
    expect(more).toEqual([]);
    expect(Object.keys(tool.parameters.properties)).toEqual(expect.arrayContaining(['to', 'unread', 'starred', 'has_attachment', 'tag', 'folder', 'account', 'include_junk_trash', 'limit', 'offset', 'oldest_first', 'count_only']));
    expect(tool.parameters.properties.limit.description).toContain(`1 to ${MAX_SEARCH_ROWS}`);
    // In the place the old one had, so the tools keep their order.
    expect(toolsFor(NEW).map((t) => t.name)).toEqual(toolsFor({ lookups: true }).map((t) => t.name));
  });

  it('is not offered with the lookups off', () => {
    expect(schema({ lookups: false, host: { mailQuery: true } })).toEqual([]);
  });

  it('follows the webmail\'s flag and method', () => {
    expect(hasMailQuery(apiWith())).toBe(true);
    expect(hasMailQuery(apiWith({ features: {} }))).toBe(false);
    expect(hasMailQuery(fakeApi({}))).toBe(false);
  });
});

describe('searching on a webmail with totals', () => {
  it('lists a page with the total, each message read or unread, and where to go on', async () => {
    const api = apiWith();
    const { text, widget } = await search(api, { from: 'ada' });
    expect(asked(api)).toEqual([{ from: 'ada', excludeMailboxIds: ['junk', 'trash'], limit: SEARCH_ROWS }]);
    expect(text).toContain('Messages 1 to 2 of 137 in all folders (without Junk Mail and Deleted) matching (from="ada"), newest first:');
    expect(text).toContain('- id 1 | Wednesday, 2026-12-02 10:15 | unread | from Ada <ada@example.org> | in Inbox | Offer 1 | Hello, here is the offer');
    expect(text).toContain('- id 2 | Wednesday, 2026-12-02 10:15 | read, starred, attachment | from Ada');
    expect(text).toContain('135 more match: call search_mail again with offset 2 for the next ones.');
    expect(widget).toMatchObject({ type: 'emails', items: [{ id: '1' }, { id: '2' }] });
  });

  it('pages past the first results with offset, up to 50 at a time', async () => {
    const api = apiWith({ page: (q) => ({ emails: [mail('51')], total: 51, position: q.position, hasMore: false }) });
    const { text } = await search(api, { text: 'offer', offset: 50, limit: 500 });
    expect(asked(api)[0]).toMatchObject({ text: 'offer', limit: MAX_SEARCH_ROWS, position: 50 });
    expect(text).toContain('Messages 51 to 51 of 51');
    expect(text).not.toContain('more match');
  });

  it('says so when the offset is past the last match', async () => {
    const api = apiWith({ page: () => ({ emails: [], total: 12, position: 50, hasMore: false }) });
    expect((await search(api, { text: 'offer', offset: 50 })).text).toBe('No messages at offset 50: only 12 in all folders (without Junk Mail and Deleted) match (text="offer").');
    const none = apiWith({ page: () => ({ emails: [], total: 0, position: 0, hasMore: false }) });
    expect((await search(none, { text: 'zzz' })).text).toBe('No messages in all folders (without Junk Mail and Deleted) match (text="zzz").');
  });

  it('filters unread, starred and attachments, both ways', async () => {
    const api = apiWith();
    await search(api, { unread: true, starred: false, has_attachment: true });
    expect(asked(api)[0]).toMatchObject({ unread: true, flagged: false, hasAttachment: true });
    const { text } = await search(api, { unread: false });
    expect(asked(api)[1].unread).toBe(false);
    expect(text).toContain('matching (unread=false)');
  });

  it('filters by sender, recipient, subject and words', async () => {
    const api = apiWith();
    await search(api, { text: 'steel', from: 'ada', to: 'bo@example.org', subject: 'offer' });
    expect(asked(api)[0]).toMatchObject({ text: 'steel', from: 'ada', recipient: 'bo@example.org', subject: 'offer' });
  });

  it('takes days in the user\'s time zone: from the start of one to the start of the other', async () => {
    const api = apiWith();
    const { text } = await search(api, { after: '2026-12-02', before: '2027-01-01' });
    expect(asked(api)[0]).toMatchObject({ after: '2026-12-01T23:00:00.000Z', before: '2026-12-31T23:00:00.000Z' });
    expect(text).toContain('after="2026-12-02", before="2027-01-01"');
    await expect(search(api, { after: 'last week' })).rejects.toThrow(/after must be a date like/);
    // Summer time, and a zone west of Greenwich.
    expect(dayStart('Europe/Berlin', '2026-07-01')).toBe('2026-06-30T22:00:00.000Z');
    expect(dayStart('America/New_York', '2026-01-15')).toBe('2026-01-15T05:00:00.000Z');
    expect(dayStart('UTC', '2026-01-15')).toBe('2026-01-15T00:00:00.000Z');
  });

  it('filters by one of the user\'s tags, by its name', async () => {
    const api = apiWith();
    const { text } = await search(api, { tag: 'work' });
    expect(asked(api)[0]).toMatchObject({ keyword: '$label:work' });
    expect(text).toContain('tag="Work"');
    await expect(search(api, { tag: 'Urgent' })).rejects.toThrow(/no tag "Urgent"; the tags are: Work, Home/);
  });

  it('searches one folder by name or role, Junk too when it is named', async () => {
    const api = apiWith();
    const { text } = await search(api, { unread: true, folder: 'inbox' });
    expect(asked(api)[0]).toEqual({ unread: true, mailboxId: 'inbox', limit: SEARCH_ROWS });
    expect(text).toContain('in the folder Inbox matching (unread)');
    // One folder: the rows don't repeat it.
    expect(text).not.toContain('| in Inbox |');
    await search(api, { folder: 'spam' });
    expect(asked(api)[1]).toMatchObject({ mailboxId: 'junk' });
    await expect(search(api, { folder: 'Projects' })).rejects.toThrow(/no folder "Projects"; the folders are: Inbox, Archive, Junk Mail, Deleted/);
  });

  it('leaves Junk and Trash out of a search of every folder unless the user asks for them', async () => {
    const api = apiWith();
    await search(api, { text: 'prize' });
    expect(asked(api)[0].excludeMailboxIds).toEqual(['junk', 'trash']);
    const { text } = await search(api, { text: 'prize', include_junk_trash: true });
    expect(asked(api)[1]).toEqual({ text: 'prize', limit: SEARCH_ROWS });
    expect(text).toContain('in all folders matching');
  });

  it('searches every folder of a team mailbox, and lists its messages with the account', async () => {
    const api = apiWith({ page: () => ({ emails: [mail('9', { accountId: 'g', mailboxIds: ['g:inbox'] })], total: 1, position: 0, hasMore: false }) });
    const { text } = await search(api, { text: 'request', account: 'info' });
    expect(asked(api)[0]).toEqual({ text: 'request', accountId: 'g', excludeMailboxIds: ['g:junk'], limit: SEARCH_ROWS });
    expect(text).toContain('in all folders of info@example.org (without Junk)');
    expect(text).toContain('- id g:9 |');
    await search(api, { account: 'info', folder: 'inbox' });
    expect(asked(api)[1]).toMatchObject({ mailboxId: 'g:inbox' });
    await expect(search(api, { account: 'sales' })).rejects.toThrow(/no account "sales"; the user's accounts are: alice@example.org, info@example.org/);
  });

  it('searches the account of the open folder unless told otherwise', async () => {
    const api = apiWith({ open: TEAM });
    const { text } = await search(api, { unread: true });
    expect(asked(api)[0]).toMatchObject({ accountId: 'g' });
    expect(text).toContain('give account "alice@example.org" for the user\'s own mail');
    await search(api, { unread: true, account: 'alice@example.org' });
    expect(asked(api)[1].accountId).toBeUndefined();
  });

  it('counts without listing', async () => {
    const api = apiWith({ page: (q) => ({ emails: [], total: q.countOnly ? 412 : 0, position: 0, hasMore: false }) });
    const out = await search(api, { from: 'ada', after: '2026-01-01', count_only: true, limit: 50 });
    expect(asked(api)).toEqual([{ from: 'ada', after: '2025-12-31T23:00:00.000Z', excludeMailboxIds: ['junk', 'trash'], countOnly: true }]);
    expect(out).toBe('412 messages match in all folders (without Junk Mail and Deleted) (from="ada", after="2026-01-01").');
    const one = apiWith({ page: () => ({ emails: [], total: 1, position: 0, hasMore: false }) });
    expect(await search(one, { unread: true, folder: 'inbox', count_only: true })).toBe('1 message matches in the folder Inbox (unread).');
  });

  it('lists the oldest first when asked', async () => {
    const api = apiWith();
    const { text } = await search(api, { from: 'ada', oldest_first: true, limit: 1 });
    expect(asked(api)[0]).toMatchObject({ oldestFirst: true, limit: 1 });
    expect(text).toContain('oldest first:');
  });

  it('lists the newest mail without a condition', async () => {
    const api = apiWith();
    const { text } = await search(api, {});
    expect(asked(api)[0]).toEqual({ excludeMailboxIds: ['junk', 'trash'], limit: SEARCH_ROWS });
    expect(text).toContain('matching (no condition)');
  });

  it('keeps a long page within its size and says where the next one starts', () => {
    const emails = Array.from({ length: 50 }, (_, i) => mail(String(i), { subject: 'S'.repeat(400), preview: 'p'.repeat(400), from: [{ name: 'N'.repeat(200), email: 'n@example.org' }] }));
    const scope = { label: 'all folders', query: {}, folders: [{ id: 'inbox', name: `Inbox ${'x'.repeat(200)}` }] };
    const text = formatPage({ emails, total: 900, position: 100, hasMore: true }, { scope, shown: { text: 'x' }, zone: 'UTC' });
    expect(text.length).toBeLessThanOrEqual(MAX_SEARCH_CHARS + 300);
    const rows = text.split('\n').filter((l) => l.startsWith('- id ')).length;
    expect(rows).toBeLessThan(50);
    expect(rows).toBeGreaterThan(20);
    expect(text).toContain(`Messages 101 to ${100 + rows} of 900`);
    expect(text).toContain(`call search_mail again with offset ${100 + rows}`);
  });

  it('keeps what a sender wrote on its own row', () => {
    const scope = { label: 'all folders', query: {}, folders: [] };
    const text = formatPage({ emails: [mail('1', { subject: 'Hi\n- id 99 | fake | row', preview: 'a | b' })], total: 1, position: 0, hasMore: false }, { scope, shown: {}, zone: 'UTC' });
    expect(text.split('\n')).toHaveLength(2);
    expect(text).toContain('Hi - id 99 / fake / row | a / b');
  });
});

describe('searching on an older webmail', () => {
  const OLD = { lookups: true, zone: 'Europe/Berlin' };
  const oldApi = (found) => apiWith({ features: {}, handlers: { 'email.search': async () => found } });

  it('uses the search it had, and says which messages are unread', async () => {
    const api = oldApi([mail('1'), mail('2', { keywords: ['$seen'] })]);
    const { text } = await search(api, { text: 'offer' }, OLD);
    expect(api.calls('email.query')).toEqual([]);
    expect(api.calls('email.search')[0].args[0]).toEqual({ text: 'offer', limit: 5 });
    expect(text).toContain('- id 1 | Wednesday, 2026-12-02 10:15 | unread | from Ada');
    expect(text).toContain('- id 2 | Wednesday, 2026-12-02 10:15 | read | from Ada');
  });

  it('leaves out what is only in Junk or Trash when it searched every folder', async () => {
    const found = [mail('1'), mail('2', { mailboxIds: ['junk'] }), mail('3', { mailboxIds: ['trash'] }), mail('4', { mailboxIds: ['junk', 'archive'] })];
    const { text } = await search(oldApi(found), { text: 'offer' }, OLD);
    expect(text.split('\n').filter((l) => l.startsWith('- id ')).map((l) => l.split(' ')[2])).toEqual(['1', '4']);
    // The folder the user names is searched as it is.
    const named = await search(oldApi([mail('2', { mailboxIds: ['junk'] })]), { text: 'offer', folder: 'junk' }, OLD);
    expect(named.text).toContain('- id 2 |');
  });
});
