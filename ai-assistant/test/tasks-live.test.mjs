// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { anthropicSse, streamResponse } from './helpers.mjs';
import { allStrings } from '../src/lib/i18n.js';
import { AssistantPanel } from '../src/ui/Panel.jsx';
import { tasksRule } from '../src/lib/areas/tasks.js';
import { consentKey } from '../src/lib/assistant.js';

// The user's real tasks in an answer: the checkbox is live, the title opens
// the task, and what shows is the task as it is now, also when the answer
// comes back from the chat's history.

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const CONFIG = { anthropicBaseUrl: 'http://localhost:18099/anthropic/v1' };
const CALENDARS = [{ id: 'c1', name: 'Tasks', isTasksOnly: true }];
const widget = (value) => `<widget>${JSON.stringify(value)}</widget>`;
// As the answer was written: k2 had another title then, and k9 still existed.
const CARD = widget({ type: 'tasks', items: [{ id: 'k1', title: 'Pay invoice', due: '2026-12-08' }, { id: 'k2', title: 'Ring Bob' }, { id: 'k9', title: 'Deleted one' }] });
const history = (content, extra = {}) => [
  { id: 'u1', role: 'user', at: 1, content: 'Was steht an?', label: 'Was steht an?', typed: true, emailId: null },
  { id: 'a1', role: 'assistant', at: 1, status: 'done', task: 'chat', show: 'chat', steps: [], replyTo: null, content, ...extra },
];

function makeApi({ turns, answers = [], prefs, handlers = {}, hostFeatures = {} } = {}) {
  // The tasks as the webmail has them now.
  const tasks = [
    { id: 'k1', title: 'Pay invoice', isComplete: false, progress: 'needs-action', dueDate: '2026-12-08', calendarId: 'c1' },
    { id: 'k2', title: 'Call Bob', isComplete: true, progress: 'completed', dueDate: null, calendarId: 'c1' },
  ];
  let i = 0;
  let n = 0;
  const api = fakeApi({
    translations: allStrings(),
    hostFeatures,
    handlers: {
      'admin.getAllConfig': async () => CONFIG,
      'proxy.fetch': async () => streamResponse(i < answers.length ? answers[i++] : anthropicSse(['Done.'])),
      'calendar.listCalendars': async () => CALENDARS,
      'app.getSettings': async () => ({ enableCalendarTasks: true }),
      'tasks.list': async () => tasks.map((x) => ({ ...x })),
      'tasks.get': async (id) => { const found = tasks.find((x) => x.id === id); return found ? { ...found } : null; },
      'tasks.setComplete': async (id, done) => { const found = tasks.find((x) => x.id === id); found.isComplete = done; found.progress = done ? 'completed' : 'needs-action'; },
      'tasks.create': async (input) => { const task = { id: `T${++n}`, isComplete: false, progress: 'needs-action', dueDate: input.due ?? null, calendarId: 'c1', ...input }; tasks.push(task); return { ...task }; },
      'tasks.delete': async (id) => { const at = tasks.findIndex((x) => x.id === id); if (at >= 0) tasks.splice(at, 1); },
      'ui.openTask': async () => true,
      ...handlers,
    },
  });
  api.tasksNow = tasks;
  void api.storage.set(consentKey({ provider: 'anthropic', origin: 'http://localhost:18099' }), true);
  if (prefs) void api.storage.set('prefs', prefs);
  if (turns) void api.storage.set('chat:reader', { turns, at: Date.now() });
  return api;
}
async function mount(api, props = { email: null, selection: null }) {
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
const row = (id) => waitFor(() => {
  const el = document.querySelector(`[data-task="${id}"]`);
  if (!el || el.dataset.taskState === 'unknown') throw new Error(`task ${id} is not read yet`);
  return el;
});
const box = (name) => screen.getByRole('checkbox', { name });

describe('a card of the user\'s tasks from the chat\'s history', () => {
  it('shows each task as it is now, without asking the model', async () => {
    const api = makeApi({ turns: history(`Zwei Aufgaben.\n${CARD}`) });
    await mount(api);
    expect((await row('k1')).dataset.taskState).toBe('open');
    expect(box('Pay invoice').getAttribute('aria-checked')).toBe('false');
    // Completed and renamed elsewhere since the answer was written.
    expect((await row('k2')).dataset.taskState).toBe('done');
    expect(box('Call Bob').getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByText('Ring Bob')).toBeNull();
    // Deleted elsewhere: named as gone, nothing to tick.
    const gone = await row('k9');
    expect(gone.dataset.taskState).toBe('gone');
    expect(gone.textContent).toContain('Deleted one');
    expect(gone.textContent).toContain('No longer in your tasks');
    expect(within(gone).queryByRole('checkbox')).toBeNull();
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    expect(api.calls('proxy.fetch')).toEqual([]);
    // One read of the list serves the card.
    expect(api.calls('tasks.list')).toHaveLength(1);
  });

  it('shows what the answer said, without checkboxes, when the tasks can\'t be read', async () => {
    const api = makeApi({ turns: history(CARD), handlers: { 'tasks.list': async () => { throw new Error('offline'); } } });
    await mount(api);
    await waitFor(() => expect(api.calls('tasks.list').length).toBeGreaterThan(0));
    await act(async () => {});
    const card = document.querySelector('[data-widget="tasks"]');
    expect(card.textContent).toContain('Pay invoice');
    expect(card.textContent).toContain('Ring Bob');
    expect(within(card).queryByRole('checkbox')).toBeNull();
    expect(card.textContent).not.toContain('No longer in your tasks');
  });
});

describe('the checkbox', () => {
  it('completes the task when ticked and reopens it when unticked', async () => {
    const api = makeApi({ turns: history(CARD) });
    await mount(api);
    await row('k1');
    await click(box('Pay invoice'));
    await waitFor(() => expect(box('Pay invoice').getAttribute('aria-checked')).toBe('true'));
    await click(box('Call Bob'));
    await waitFor(() => expect(box('Call Bob').getAttribute('aria-checked')).toBe('false'));
    expect(api.calls('tasks.setComplete').map((c) => c.args)).toEqual([['k1', true], ['k2', false]]);
    expect(api.tasksNow.map((x) => [x.id, x.isComplete])).toEqual([['k1', true], ['k2', false]]);
  });

  it('says so and goes back when the webmail refuses', async () => {
    const api = makeApi({ turns: history(CARD), handlers: { 'tasks.setComplete': async () => { throw new Error('tasks.setComplete: refused'); } } });
    await mount(api);
    await row('k1');
    await click(box('Pay invoice'));
    await waitFor(() => expect(api.calls('toast.error').map((c) => c.args[0])).toEqual(['Couldn\'t change the task']));
    expect(box('Pay invoice').getAttribute('aria-checked')).toBe('false');
    expect((await row('k1')).dataset.taskState).toBe('open');
  });

  it('shows the next date of a repeating task that is open again after the tick', async () => {
    let done = false;
    const api = makeApi({
      turns: history(CARD),
      handlers: {
        'tasks.setComplete': async () => { done = true; },
        // The series stays open; its due moved to the next occurrence.
        'tasks.get': async (id) => (id === 'k1' ? { id: 'k1', title: 'Pay invoice', isComplete: false, progress: 'needs-action', dueDate: done ? '2026-12-15' : '2026-12-08' } : null),
      },
    });
    await mount(api);
    const task = await row('k1');
    expect(task.textContent).toContain('Dec 8');
    await click(box('Pay invoice'));
    await waitFor(() => expect(task.textContent).toContain('Dec 15'));
    expect(box('Pay invoice').getAttribute('aria-checked')).toBe('false');
  });
});

describe('the title', () => {
  it('opens the task in Bulwark\'s task view', async () => {
    const api = makeApi({ turns: history(CARD), hostFeatures: { openTaskAnywhere: true } });
    await mount(api);
    await row('k1');
    await click(screen.getByRole('button', { name: 'Open the task “Pay invoice”' }));
    expect(api.calls('ui.openTask').map((c) => c.args)).toEqual([['k1']]);
    expect(api.calls('ui.openCalendar')).toEqual([]);
    expect(api.calls('toast.error')).toEqual([]);
  });

  it('opens the task view on a webmail that opens a task only from the calendar', async () => {
    const api = makeApi({ turns: history(CARD), handlers: { 'ui.openTask': async () => false, 'ui.openCalendar': async () => true } });
    await mount(api);
    await row('k1');
    await click(screen.getByRole('button', { name: 'Open the task “Pay invoice”' }));
    expect(api.calls('ui.openCalendar').map((c) => c.args)).toEqual([[{ view: 'tasks' }]]);
    expect(api.calls('toast.error')).toEqual([]);
  });

  it('says so when the task can\'t be opened', async () => {
    const api = makeApi({ turns: history(CARD), hostFeatures: { openTaskAnywhere: true }, handlers: { 'ui.openTask': async () => false } });
    await mount(api);
    await row('k1');
    await click(screen.getByRole('button', { name: 'Open the task “Pay invoice”' }));
    expect(api.calls('toast.error').map((c) => c.args[0])).toEqual(['Couldn\'t open the task']);
    // The webmail was asked to open it there itself: the tab is not moved a second time.
    expect(api.calls('ui.openCalendar')).toEqual([]);
  });

  it('is not a link for a task that is gone', async () => {
    const api = makeApi({ turns: history(CARD) });
    await mount(api);
    await row('k9');
    expect(screen.queryByRole('button', { name: 'Open the task “Deleted one”' })).toBeNull();
  });
});

describe('a to-do added with the button', () => {
  const todo = `Hier:\n${widget({ type: 'checklist', items: [{ text: 'Backup machen', due: '2026-12-08' }] })}`;

  it('is a task from then on: its checkbox ticks it off', async () => {
    const api = makeApi({ answers: [anthropicSse([todo])] });
    const input = await mount(api);
    await ask(input, 'Mach das Backup auf die todo');
    await click(screen.getByRole('button', { name: 'Add “Backup machen” to tasks' }));
    await row('T1');
    await click(box('Backup machen'));
    await waitFor(() => expect(box('Backup machen').getAttribute('aria-checked')).toBe('true'));
    expect(api.calls('tasks.setComplete').map((c) => c.args)).toEqual([['T1', true]]);
    // Still marked as added, with Undo.
    expect(screen.getByText('Added to tasks')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo: remove “Backup machen” from tasks' })).toBeTruthy();
  });

  it('can be added again once the task was deleted elsewhere', async () => {
    const stored = history(todo, { todo: { 1: { 0: { id: 'k9' } } } });
    const api = makeApi({ turns: stored });
    await mount(api);
    expect(await screen.findByRole('button', { name: 'Add “Backup machen” to tasks' })).toBeTruthy();
    expect(screen.queryByText('Added to tasks')).toBeNull();
    // One that still exists stays added.
    cleanup();
    await mount(makeApi({ turns: history(todo, { todo: { 1: { 0: { id: 'k1' } } } }) }));
    await row('k1');
    expect(screen.getByText('Added to tasks')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add “Backup machen” to tasks' })).toBeNull();
  });
});

describe('tasks an action added', () => {
  const ev = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const call = ev('message_start', { type: 'message_start' })
    + ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tu1', name: 'add_tasks' } })
    + ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ tasks: [{ title: 'Backup machen' }, { title: 'Restore testen' }] }) } })
    + ev('content_block_stop', { type: 'content_block_stop', index: 0 })
    + ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' } })
    + ev('message_stop', { type: 'message_stop' });

  it('show under the card with their checkboxes, and go with Undo', async () => {
    const api = makeApi({ answers: [call], prefs: { actions: 'auto' } });
    const input = await mount(api);
    await ask(input, 'Setz Backup und Restore auf die Liste');
    await row('T1');
    await row('T2');
    await click(box('Restore testen'));
    await waitFor(() => expect(api.calls('tasks.setComplete').map((c) => c.args)).toEqual([['T2', true]]));
    await click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(document.querySelector('[data-task]')).toBeNull());
    expect(api.tasksNow.map((x) => x.id)).toEqual(['k1', 'k2']);
  });
});

describe('what the model hears about the card', () => {
  it('writes a card of task ids instead of repeating the tasks as text', () => {
    const rule = tasksRule({ canRead: true });
    expect(rule).toContain('{"type":"tasks","items":[{"id":"the id from list_tasks"}]}');
    expect(rule).toContain('do not repeat the tasks of the card as text');
    expect(tasksRule({ canRead: false })).not.toContain('"type":"tasks"');
  });
});
