// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { anthropicSse, streamResponse } from './helpers.mjs';
import { allStrings } from '../src/lib/i18n.js';
import { AssistantPanel } from '../src/ui/Panel.jsx';

// To-dos in the panel and the user's task list. The case that started it:
// with actions off the user asks "Mach das Backup auf die todo", and the
// answer was "I can't add tasks, I have no tool for that" over a card that
// could only be copied.

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const CONFIG = { anthropicBaseUrl: 'http://localhost:18099/anthropic/v1' };
const CALENDARS = [{ id: 'c1', name: 'Tasks', isTasksOnly: true, isDefault: false }];
const card = (items, title) => `<widget>${JSON.stringify({ type: 'checklist', ...(title ? { title } : {}), items })}</widget>`;

function makeApi({ answers = [], prefs, config = CONFIG, handlers = {}, stored } = {}) {
  let i = 0;
  let n = 0;
  const api = fakeApi({
    translations: allStrings(),
    hostFeatures: {},
    handlers: {
      'admin.getAllConfig': async () => config,
      'proxy.fetch': async () => streamResponse(anthropicSse([i < answers.length ? answers[i++] : 'Done.'])),
      'calendar.listCalendars': async () => CALENDARS,
      'app.getSettings': async () => ({ enableCalendarTasks: true }),
      'tasks.create': async (input) => ({ id: `T${++n}`, ...input }),
      ...handlers,
    },
  });
  void api.storage.set('consent:v3:anthropic:http://localhost:18099', true);
  if (prefs) void api.storage.set('prefs', prefs);
  if (stored) void api.storage.set('chat:reader', { turns: stored, at: Date.now() });
  return api;
}
const sent = (api, n = -1) => JSON.parse(api.calls('proxy.fetch').at(n).args[2].body);
async function mount(api) {
  await act(async () => { render(React.createElement(AssistantPanel, { api, email: null, selection: null, focusRequest: 0 })); });
  return screen.findByRole('textbox', { name: 'Message to the assistant' });
}
async function ask(box, text) {
  await act(async () => { fireEvent.change(box, { target: { value: text } }); });
  await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
  await waitFor(() => expect(document.querySelector('[data-turn="assistant"][data-status="running"]')).toBeNull());
}
const click = (el) => act(async () => { fireEvent.click(el); });
const creates = (api) => api.calls('tasks.create').map((c) => c.args[0]);

describe('"Mach das Backup auf die todo" with actions off', () => {
  it('tells the model to offer the card with its Add button, and not to talk about tools', async () => {
    const api = makeApi({ answers: [`Das kommt auf Ihre Liste:\n${card([{ text: 'Backup machen' }])}`] });
    const box = await mount(api);
    await ask(box, 'Mach das Backup auf die todo');
    const body = sent(api);
    // Actions are off: no tool adds a task.
    expect(body.tools.map((x) => x.name)).not.toContain('create_task');
    expect(body.tools.map((x) => x.name)).not.toContain('add_tasks');
    expect(body.system).toContain('Every to-do of a checklist card has an Add to tasks button');
    expect(body.system).toContain('answer with one short sentence and one checklist card');
    expect(body.system).toContain('Never say that you cannot add tasks or that you have no tool for it');
  });

  it('adds the item with one click, shows it as added with Undo, and can\'t add it twice', async () => {
    const api = makeApi({ answers: [`Das kommt auf Ihre Liste:\n${card([{ text: 'Backup machen' }])}`] });
    const box = await mount(api);
    await ask(box, 'Mach das Backup auf die todo');
    const list = document.querySelector('[data-widget="checklist"]');
    const add = within(list).getByRole('button', { name: 'Add “Backup machen” to tasks' });
    expect(add.textContent).toBe('Add to tasks');
    // Two clicks before the first one finished: one task.
    await act(async () => { fireEvent.click(add); fireEvent.click(add); });
    await waitFor(() => expect(within(list).getByText('Added to tasks')).toBeTruthy());
    expect(creates(api)).toEqual([{ title: 'Backup machen' }]);
    expect(within(list).queryByRole('button', { name: /Add/ })).toBeNull();
    expect(list.querySelector('[data-todo="added"]')).toBeTruthy();
    expect(within(list).getByRole('status').textContent).toBe('Added to tasks: Backup machen');

    // Undo takes the task away again and offers the button again.
    await click(within(list).getByRole('button', { name: 'Undo: remove “Backup machen” from tasks' }));
    expect(api.calls('tasks.delete').map((c) => c.args)).toEqual([['T1']]);
    expect(within(list).getByRole('button', { name: 'Add “Backup machen” to tasks' })).toBeTruthy();
    expect(within(list).queryByText('Added to tasks')).toBeNull();
  });

  it('keeps the due dates the model gave, and Add all adds only what is still open', async () => {
    const items = [{ text: 'Backup machen', due: '2026-12-08' }, { text: 'Restore testen', due: '2026-12-09T17:00' }, { text: 'Protokoll ablegen' }];
    const api = makeApi({ answers: [`Drei Punkte:\n${card(items, 'Backup')}`] });
    const box = await mount(api);
    await ask(box, 'Mach todos daraus');
    const list = document.querySelector('[data-widget="checklist"]');
    await click(within(list).getByRole('button', { name: 'Add “Restore testen” to tasks' }));
    await waitFor(() => expect(creates(api)).toHaveLength(1));
    await click(within(list).getByRole('button', { name: 'Add all' }));
    await waitFor(() => expect(list.querySelectorAll('[data-todo="added"]')).toHaveLength(3));
    expect(creates(api)).toEqual([
      { title: 'Restore testen', due: '2026-12-09T17:00' },
      { title: 'Backup machen', due: '2026-12-08' },
      { title: 'Protokoll ablegen' },
    ]);
    expect(within(list).queryByRole('button', { name: 'Add all' })).toBeNull();
    // The list can still be copied.
    expect(within(list).getByRole('button', { name: 'Copy list' })).toBeTruthy();
  });

  it('still shows an added item as added when the chat is opened again', async () => {
    const api = makeApi({ answers: [`Hier:\n${card([{ text: 'Backup machen' }])}`] });
    const box = await mount(api);
    await ask(box, 'Mach das Backup auf die todo');
    await click(screen.getByRole('button', { name: 'Add “Backup machen” to tasks' }));
    await waitFor(() => expect(screen.getByText('Added to tasks')).toBeTruthy());
    // The transcript is saved a moment after it changed.
    await waitFor(async () => expect(JSON.stringify(await api.storage.get('chat:reader'))).toContain('"todo"'), { timeout: 3000 });
    cleanup();
    await mount(api);
    const list = document.querySelector('[data-widget="checklist"]');
    expect(within(list).getByText('Added to tasks')).toBeTruthy();
    expect(within(list).queryByRole('button', { name: /^Add/ })).toBeNull();
    expect(creates(api)).toHaveLength(1);
  });

  it('says so when the webmail refuses, and leaves the item to add', async () => {
    const api = makeApi({ answers: [`Hier:\n${card([{ text: 'Backup machen' }])}`], handlers: { 'tasks.create': async () => { throw new Error('tasks.create: there is no calendar to put it in'); } } });
    const box = await mount(api);
    await ask(box, 'Mach das Backup auf die todo');
    await click(screen.getByRole('button', { name: 'Add “Backup machen” to tasks' }));
    expect(api.calls('toast.error').map((c) => c.args[0])).toEqual(['Couldn\'t add the task']);
    expect(screen.getByRole('button', { name: 'Add “Backup machen” to tasks' })).toBeTruthy();
  });
});

describe('where tasks can\'t be used', () => {
  const answer = `Hier:\n${card([{ text: 'Backup machen' }])}`;
  for (const [name, options] of [
    ['the admin switched tasks off', { config: { ...CONFIG, allowTasks: false } }],
    ['the user turned Tasks off in the webmail', { handlers: { 'app.getSettings': async () => ({ enableCalendarTasks: false }) } }],
    ['the server keeps no calendars', { handlers: { 'calendar.listCalendars': async () => [] } }],
  ]) {
    it(`hides the button and the rule when ${name}`, async () => {
      const api = makeApi({ answers: [answer], ...options });
      const box = await mount(api);
      await ask(box, 'Mach das Backup auf die todo');
      const list = document.querySelector('[data-widget="checklist"]');
      expect(list.textContent).toContain('Backup machen');
      expect(within(list).queryByRole('button', { name: /^Add/ })).toBeNull();
      expect(within(list).getByRole('button', { name: 'Copy list' })).toBeTruthy();
      expect(sent(api).system).not.toContain('Add to tasks button');
    });
  }
});

describe('with actions on', () => {
  it('keeps the button, and tells the model to use its tool', async () => {
    const api = makeApi({ answers: [`Hier:\n${card([{ text: 'Backup machen' }])}`], prefs: { actions: 'manual' } });
    const box = await mount(api);
    await ask(box, 'Was wäre zu tun?');
    const body = sent(api);
    // One tool adds tasks, the tasks area's.
    expect(body.tools.map((x) => x.name)).toContain('add_tasks');
    expect(body.tools.map((x) => x.name)).not.toContain('create_task');
    expect(body.system).toContain('add it with the action tool instead of a card');
    expect(body.system).not.toContain('Never say that you cannot add tasks');
    expect(screen.getByRole('button', { name: 'Add “Backup machen” to tasks' })).toBeTruthy();
  });
});

describe('the To-dos of a message', () => {
  it('have the Add button too, with their due dates', async () => {
    const stored = [
      { id: 'u1', role: 'user', at: 1, content: 'To-dos and dates', label: 'To-dos and dates', emailId: null },
      { id: 'a1', role: 'assistant', at: 1, status: 'done', task: 'actions', show: 'actions', steps: [], replyTo: null, content: '{"tasks":[{"text":"Send the report","due":"2026-12-10"}],"dates":[]}' },
    ];
    const api = makeApi({ stored });
    await mount(api);
    const list = await waitFor(() => { const el = document.querySelector('[data-widget="todos"]'); if (!el) throw new Error('no list'); return el; });
    await click(within(list).getByRole('button', { name: 'Add “Send the report” to tasks' }));
    await waitFor(() => expect(within(list).getByText('Added to tasks')).toBeTruthy());
    expect(creates(api)).toEqual([{ title: 'Send the report', due: '2026-12-10' }]);
    // The hint to paste the list elsewhere is not needed here.
    expect(screen.queryByText(/Paste it into your tasks/)).toBeNull();
  });
});

describe('Answer again', () => {
  it('is not offered once a to-do of the answer was added', async () => {
    const api = makeApi({ answers: [`Hier:\n${card([{ text: 'Backup machen' }])}`] });
    const box = await mount(api);
    await ask(box, 'Mach das Backup auf die todo');
    expect(document.querySelector('[data-regenerate]')).toBeTruthy();
    await click(screen.getByRole('button', { name: 'Add “Backup machen” to tasks' }));
    await waitFor(() => expect(screen.getByText('Added to tasks')).toBeTruthy());
    expect(document.querySelector('[data-regenerate]')).toBeNull();
    expect(document.querySelector('[data-edit-turn]')).toBeNull();
  });
});
