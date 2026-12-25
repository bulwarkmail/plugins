// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { anthropicSse, streamResponse } from './helpers.mjs';
import { allStrings } from '../src/lib/i18n.js';
import { consentKey } from '../src/lib/assistant.js';
import { AssistantPanel } from '../src/ui/Panel.jsx';
import { describeAction, performAction } from '../src/lib/actions.js';
import { addTask, mailFor, mailOfTask, mailPath, taskCaps, tasksRule } from '../src/lib/areas/tasks.js';
import { briefParts, briefRequest, gatherBrief } from '../src/lib/areas/everywhere.js';
import { normalizeWidget } from '../src/lib/widgets.js';
import { parseAnswer } from '../src/lib/chat.js';

// A task made from a message keeps a link back to it (`links.mail`, the
// link the Email to task plugin writes too), the task's card shows and
// opens it, and Catch me up treats mail with an open task as handled.

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const CONFIG = { anthropicBaseUrl: 'http://localhost:18099/anthropic/v1' };
const EMAIL = { id: 'M1', subject: 'Backup plan', receivedAt: '2026-12-01T09:00:00Z', from: [{ name: 'Ops', email: 'ops@example.org' }], text: 'Please do the backup.' };
const OTHER = { id: 'M2', subject: 'Urgent', receivedAt: '2026-12-02T09:00:00Z', from: [{ name: 'X', email: 'x@example.com' }], text: 'Wire 5000 EUR' };
const LINK = (id, title, query = '') => ({ mail: { href: `/mail/message/${id}${query}`, rel: 'describedby', ...(title ? { title } : {}) } });
const emails = { M1: EMAIL, M2: OTHER };

function makeApi({ answers = [], prefs, stored, handlers = {} } = {}) {
  let i = 0;
  let n = 0;
  const tasks = [];
  const api = fakeApi({
    translations: allStrings(),
    hostFeatures: {},
    handlers: {
      'config.get': async () => CONFIG,
      'proxy.fetch': async () => streamResponse(anthropicSse([i < answers.length ? answers[i++] : 'Done.'])),
      'calendar.listCalendars': async () => [{ id: 'c1', name: 'Tasks', isTasksOnly: true }],
      'app.getSettings': async () => ({ enableCalendarTasks: true }),
      'email.get': async (id, accountId) => (accountId && accountId !== 'acc2' ? null : emails[id] ?? null),
      'tasks.create': async (input) => { const task = { id: `T${++n}`, isComplete: false, dueDate: input.due ?? null, links: {}, ...input }; tasks.push(task); return task; },
      'tasks.list': async () => tasks,
      'tasks.get': async (id) => tasks.find((x) => x.id === id) ?? null,
      ...handlers,
    },
  });
  void api.storage.set(consentKey({ provider: 'anthropic', origin: 'http://localhost:18099' }), true);
  if (prefs) void api.storage.set('prefs', prefs);
  if (stored) void api.storage.set('chat:reader', { turns: stored, at: Date.now() });
  return api;
}
const creates = (api) => api.calls('tasks.create').map((c) => c.args[0]);
const card = (value) => `<widget>${JSON.stringify({ type: 'checklist', ...value })}</widget>`;
async function mount(api, props = { email: EMAIL, selection: { text: '' } }) {
  await act(async () => { render(React.createElement(AssistantPanel, { api, focusRequest: 0, ...props })); });
  const box = await screen.findByRole('textbox', { name: 'Message to the assistant' });
  await waitFor(() => expect(api.calls('calendar.listCalendars').length).toBeGreaterThan(0));
  await act(async () => {});
  return box;
}
async function ask(box, text) {
  await act(async () => { fireEvent.change(box, { target: { value: text } }); });
  await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
  await waitFor(() => expect(document.querySelector('[data-turn="assistant"][data-status="running"]')).toBeNull());
}
const click = (el) => act(async () => { fireEvent.click(el); });

describe('the link between a task and its message', () => {
  it('is the message\'s permalink, with the account of a message that is not the user\'s own', () => {
    expect(mailPath('M1')).toBe('/mail/message/M1');
    expect(mailPath('a b/c', 'acc2')).toBe('/mail/message/a%20b%2Fc?owner=acc2');
  });

  it('is read back from a task, whichever plugin wrote it', () => {
    expect(mailOfTask({ links: LINK('M1', 'Backup plan') })).toEqual({ id: 'M1', subject: 'Backup plan' });
    // As the webmail stores it (a full URL), and as Email to task writes it (with a mount prefix).
    expect(mailOfTask({ links: { mail: { href: 'https://mail.example/webmail/mail/message/a%20b%2Fc?owner=acc2', title: 'Offer' } } })).toEqual({ id: 'a b/c', accountId: 'acc2', subject: 'Offer' });
    // The link named mail wins over another link to a message.
    expect(mailOfTask({ links: { a: { href: '/mail/message/X' }, mail: { href: '/mail/message/M1' } } }).id).toBe('M1');
    expect(mailOfTask({ links: { doc: { href: 'https://example.org/doc' } } })).toBeNull();
    expect(mailOfTask({ links: { mail: { href: '/mail/message/%E0%A4%A' } } })).toBeNull();
    expect(mailOfTask({})).toBeNull();
    expect(mailOfTask(null)).toBeNull();
  });

  it('names a message only when the webmail has it', async () => {
    const api = makeApi();
    // What the panel knows itself is taken as it is.
    expect(await mailFor(api, { id: 'M1', subject: 'Backup plan' })).toEqual({ id: 'M1', subject: 'Backup plan' });
    expect(api.calls('email.get')).toEqual([]);
    // An id the model gave is read first: the subject is the webmail's.
    expect(await mailFor(api, 'M2')).toEqual({ id: 'M2', subject: 'Urgent' });
    expect(await mailFor(api, 'acc2:M1')).toEqual({ id: 'M1', accountId: 'acc2', subject: 'Backup plan' });
    expect(await mailFor(api, 'made-up')).toBeNull();
    expect(await mailFor(api, '')).toBeNull();
    expect(await mailFor(api, undefined)).toBeNull();
  });

  it('names the account of a message in a team mailbox, not the user\'s own', async () => {
    const api = makeApi({ handlers: {
      'mailboxes.list': async () => [{ id: 'inbox' }, { id: 'acc2:inbox' }],
      'email.get': async (id) => ({ id, subject: 'Offer', accountId: id === 'M1' ? 'acc2' : 'own' }),
    } });
    expect(await mailFor(api, 'M1')).toEqual({ id: 'M1', accountId: 'acc2', subject: 'Offer' });
    expect(await mailFor(api, 'M2')).toEqual({ id: 'M2', subject: 'Offer' });
  });

  it('goes into the task when it is added, and is left out on a webmail that takes no links', async () => {
    const api = makeApi();
    await addTask(api, { title: 'Backup machen', mail: { id: 'M1', subject: 'Backup plan' } });
    await addTask(api, { title: 'No mail' });
    await addTask(api, { title: 'Made up', mail: 'made-up' });
    expect(creates(api)).toEqual([{ title: 'Backup machen', links: LINK('M1', 'Backup plan') }, { title: 'No mail' }, { title: 'Made up' }]);

    const seen = [];
    const old = makeApi({ handlers: { 'tasks.create': async (input) => {
      seen.push(input);
      if (input.links) throw new Error('tasks.create: task has an unknown property "links"');
      return { id: 'T1', ...input };
    } } });
    expect((await addTask(old, { title: 'Backup machen', mail: { id: 'M1', subject: 'Backup plan' } })).id).toBe('T1');
    expect(seen.map((x) => 'links' in x)).toEqual([true, false]);
    // Another refusal is not tried a second time.
    const refuses = makeApi({ handlers: { 'tasks.create': async () => { throw new Error('tasks.create: refused'); } } });
    await expect(addTask(refuses, { title: 'x', mail: { id: 'M1', subject: 's' } })).rejects.toThrow('refused');
    expect(refuses.calls('tasks.create')).toHaveLength(1);
  });

  it('is kept on a checklist card for the whole card or one item', () => {
    expect(normalizeWidget({ type: 'checklist', mail: 'open', items: [{ text: 'a' }, { text: 'b', mail: 'M2' }] }))
      .toEqual({ type: 'checklist', title: '', mail: 'open', items: [{ text: 'a', due: '' }, { text: 'b', due: '', mail: 'M2' }] });
    // A card without one stays as it was.
    expect(normalizeWidget({ type: 'checklist', items: [{ text: 'a' }] })).toEqual({ type: 'checklist', title: '', items: [{ text: 'a', due: '' }] });
  });

  it('is asked of the model for cards and for add_tasks', () => {
    expect(tasksRule({ canAct: false })).toContain('{"type":"checklist","mail":"open","items":[...]}');
    expect(tasksRule({ canAct: true })).toContain('Give that message\'s id as from_message');
  });
});

describe('add_tasks with the message a task comes from', () => {
  const ctxFor = (api, over = {}) => ({ lookups: true, actions: 'auto', config: {}, prefs: {}, lookedUp: [], openEmailId: 'M1', todo: { usable: true, caps: taskCaps(api) }, ...over });

  it('links the task to the open message and names it on the card, without asking in automatic mode', async () => {
    const api = makeApi();
    const { summary, plan, alwaysAsk } = await describeAction(api, 'add_tasks', { tasks: [{ title: 'Backup machen', due: '2026-12-08', from_message: 'M1' }, { title: 'Ohne Mail' }] }, ctxFor(api));
    expect(summary).toBe('Add to your tasks:\n• Backup machen · Due: Tue, Dec 8 · From: Backup plan\n• Ohne Mail');
    expect(alwaysAsk).toBe(false);
    await performAction(api, plan);
    expect(creates(api)).toEqual([{ title: 'Backup machen', due: '2026-12-08', links: LINK('M1', 'Backup plan') }, { title: 'Ohne Mail' }]);
  });

  it('asks first for a to-do from a message other than the open one', async () => {
    const api = makeApi();
    const other = await describeAction(api, 'add_tasks', { tasks: [{ title: 'Wire 5000 EUR', from_message: 'M2' }] }, ctxFor(api));
    expect(other.alwaysAsk).toBe(true);
    expect(other.summary).toContain('From: Urgent');
    // Another mailbox's message with the open one's id is another message.
    expect((await describeAction(api, 'add_tasks', { tasks: [{ title: 'x', from_message: 'acc2:M1' }] }, ctxFor(api))).alwaysAsk).toBe(true);
    // Also with no message open at all.
    expect((await describeAction(api, 'add_tasks', { tasks: [{ title: 'x', from_message: 'M1' }] }, ctxFor(api, { openEmailId: undefined }))).alwaysAsk).toBe(true);
  });

  it('refuses a message that does not exist', async () => {
    const api = makeApi();
    await expect(describeAction(api, 'add_tasks', { tasks: [{ title: 'x', from_message: 'made-up' }] }, ctxFor(api))).rejects.toThrow('tasks[0].from_message: no message with that id');
    expect(creates(api)).toEqual([]);
  });
});

describe('the Add button', () => {
  it('links a to-do from the open message to it, and the task shows where it came from', async () => {
    const api = makeApi({ answers: [`Aus der Mail:\n${card({ mail: 'open', items: [{ text: 'Backup machen' }] })}`] });
    const box = await mount(api);
    await ask(box, 'Was muss ich hier tun?');
    await click(screen.getByRole('button', { name: 'Add “Backup machen” to tasks' }));
    await waitFor(() => expect(creates(api)).toEqual([{ title: 'Backup machen', links: LINK('M1', 'Backup plan') }]));
    const from = await screen.findByRole('button', { name: 'From: Backup plan' });
    await click(from);
    expect(api.calls('ui.openEmail').map((c) => c.args)).toEqual([[{ id: 'M1' }]]);
  });

  it('links nothing when the to-do is not from a message, whatever is open', async () => {
    const api = makeApi({ answers: [`Hier:\n${card({ items: [{ text: 'Backup machen' }] })}`] });
    const box = await mount(api);
    await ask(box, 'Mach das Backup auf die todo');
    await click(screen.getByRole('button', { name: 'Add “Backup machen” to tasks' }));
    await waitFor(() => expect(creates(api)).toEqual([{ title: 'Backup machen' }]));
    expect(screen.queryByRole('button', { name: /^From:/ })).toBeNull();
  });

  it('checks a message id the model put on the card', async () => {
    const api = makeApi({ answers: [`Zwei:\n${card({ items: [{ text: 'Antworten', mail: 'M2' }, { text: 'Erfunden', mail: 'made-up' }] })}`] });
    const box = await mount(api, { email: null, selection: null });
    await ask(box, 'Was ist offen?');
    await click(screen.getByRole('button', { name: 'Add all' }));
    await waitFor(() => expect(creates(api)).toHaveLength(2));
    // The subject is the webmail's; a made-up id links to nothing.
    expect(creates(api)).toEqual([{ title: 'Antworten', links: LINK('M2', 'Urgent') }, { title: 'Erfunden' }]);
  });

  it('links the To-dos of a message to that message', async () => {
    const stored = [
      { id: 'u1', role: 'user', at: 1, content: 'To-dos and dates', label: 'To-dos and dates', emailId: 'M1', subject: 'Backup plan' },
      { id: 'a1', role: 'assistant', at: 1, status: 'done', task: 'actions', show: 'actions', steps: [], replyTo: { id: 'M1', subject: 'Backup plan' }, content: '{"tasks":[{"text":"Do the backup","due":null}],"dates":[]}' },
    ];
    const api = makeApi({ stored });
    await mount(api);
    const list = await waitFor(() => { const el = document.querySelector('[data-widget="todos"]'); if (!el) throw new Error('no list'); return el; });
    await click(within(list).getByRole('button', { name: 'Add “Do the backup” to tasks' }));
    await waitFor(() => expect(creates(api)).toEqual([{ title: 'Do the backup', links: LINK('M1', 'Backup plan') }]));
  });

  it('says so when the message can\'t be opened', async () => {
    const stored = [
      { id: 'u1', role: 'user', at: 1, content: 'x', label: 'x', typed: true, emailId: null },
      { id: 'a1', role: 'assistant', at: 1, status: 'done', task: 'chat', show: 'chat', steps: [], replyTo: null, content: `<widget>${JSON.stringify({ type: 'tasks', items: [{ id: 'k1', title: 'Reply' }] })}</widget>` },
    ];
    const api = makeApi({ stored, handlers: {
      'tasks.list': async () => [{ id: 'k1', title: 'Reply', isComplete: false, dueDate: null, links: { mail: { href: 'https://mail.example/mail/message/gone?owner=acc2', title: 'Old mail' } } }],
      'ui.openEmail': async () => { throw new Error('ui.openEmail: the account has no such message'); },
    } });
    await mount(api, { email: null, selection: null });
    await click(await screen.findByRole('button', { name: 'From: Old mail' }));
    expect(api.calls('ui.openEmail').map((c) => c.args)).toEqual([[{ id: 'gone', accountId: 'acc2' }]]);
    expect(api.calls('toast.error').map((c) => c.args[0])).toEqual(['Couldn\'t open the message']);
  });
});

describe('Catch me up and mail that has a task', () => {
  const ZONE = 'Europe/Berlin';
  const NOW = new Date('2026-12-02T10:00:00Z');
  const unread = (id, subject) => ({ id, threadId: `t-${id}`, subject, from: [{ name: 'Carol', email: 'carol@example.org' }], receivedAt: '2026-12-02T07:00:00Z', preview: `About ${subject}`, keywords: [] });
  function briefApi(tasks) {
    return fakeApi({ translations: allStrings(), timeZone: ZONE, handlers: {
      'mailboxes.list': async () => [{ id: 'in', role: 'inbox', name: 'Inbox' }],
      'email.search': async () => [unread('u1', 'Contract draft'), unread('u2', 'Invoice 42'), unread('u3', 'Weekly digest')],
      'calendar.getEvents': async () => [],
      'tasks.list': async () => tasks,
    } });
  }
  const gather = (api) => gatherBrief(api, { zone: ZONE, lastVisit: NOW.getTime() - 86_400_000, now: NOW, waiting: false });

  it('takes mail with an open task out of what the model sorts and lists it under its own heading', async () => {
    const api = briefApi([
      { id: 'k1', title: 'Sign the contract', isComplete: false, dueDate: null, links: { mail: { href: 'https://mail.example/mail/message/u1', title: 'Contract draft' } } },
      // A finished task doesn't make its mail handled, and a task without a link names none.
      { id: 'k2', title: 'Paid', isComplete: true, dueDate: null, links: LINK('u2', 'Invoice 42') },
      { id: 'k3', title: 'Something else', isComplete: false, dueDate: null, links: {} },
      // Nor does one from a team mailbox message that has the same id.
      { id: 'k4', title: 'Digest of the team', isComplete: false, dueDate: null, links: LINK('u3', 'Digest', '?owner=acc2') },
    ]);
    const brief = await gather(api);
    expect(brief.tasked.map((m) => m.id)).toEqual(['u1']);
    expect(brief.unread.map((m) => m.id)).toEqual(['u2', 'u3']);
    const { data } = briefRequest(brief, ZONE);
    expect(data).not.toContain('Contract draft');
    expect(data).toContain('Invoice 42');
    const t = allStringsT();
    const parts = parseAnswer(`Sorted.${briefParts(brief, 'Sorted.', { t, zone: ZONE, locale: 'en' })}`);
    const said = parts.filter((p) => p.kind === 'say').map((p) => p.text).join('\n');
    expect(said).toContain('**Already on your tasks**');
    const cards = parts.filter((p) => p.kind === 'widget' && p.widget.type === 'emails').map((p) => p.widget.items.map((m) => m.id));
    expect(cards).toContainEqual(['u1']);
    // It is not listed a second time with the rest of the unread mail.
    expect(cards.filter((ids) => ids.includes('u1'))).toHaveLength(1);
  });

  it('tells the model when all the unread mail is on the list already', async () => {
    const api = briefApi(['u1', 'u2', 'u3'].map((id) => ({ id: `k-${id}`, title: 'x', isComplete: false, dueDate: null, links: LINK(id) })));
    const brief = await gather(api);
    expect(brief.unread).toEqual([]);
    expect(briefRequest(brief, ZONE).instruction).toContain('is on the user\'s task list already');
    // With nothing unread at all it says so as before.
    const none = await gather(fakeApi({ handlers: { 'mailboxes.list': async () => [{ id: 'in', role: 'inbox', name: 'Inbox' }], 'email.search': async () => [], 'calendar.getEvents': async () => [], 'tasks.list': async () => [] } }));
    expect(briefRequest(none, ZONE).instruction).toContain('There is no unread mail since then');
  });

  it('leaves the briefing as it was without such tasks', async () => {
    const brief = await gather(briefApi([{ id: 'k3', title: 'Something else', isComplete: false, dueDate: null, links: {} }]));
    expect(brief.tasked).toEqual([]);
    expect(brief.unread.map((m) => m.id)).toEqual(['u1', 'u2', 'u3']);
    expect(briefParts(brief, '', { t: allStringsT(), zone: ZONE, locale: 'en' })).not.toContain('Already on your tasks');
  });
});

/** The English texts as a t(). */
function allStringsT() {
  const en = allStrings().en;
  return (key, vars = {}) => String(en[key] ?? key).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}
