import { describe, expect, it } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { addTask, dueInput, tasksAllowed, tasksRule, tasksUsable } from '../src/lib/areas/tasks.js';
import { normalizeWidget } from '../src/lib/widgets.js';

// The tasks area: whether the user's task list can be used, what a to-do
// becomes when the user adds it, and what the model hears about it.

describe('whether the task list can be used', () => {
  it('needs the user\'s Tasks setting and a calendar to put a task in', async () => {
    const calendars = [{ id: 'c1', name: 'Tasks', isTasksOnly: true }];
    expect(await tasksUsable(fakeApi({ handlers: { 'calendar.listCalendars': async () => calendars, 'app.getSettings': async () => ({ enableCalendarTasks: true }) } }))).toBe(true);
    // The user turned Tasks off.
    expect(await tasksUsable(fakeApi({ handlers: { 'calendar.listCalendars': async () => calendars, 'app.getSettings': async () => ({ enableCalendarTasks: false }) } }))).toBe(false);
    // Only the birthday calendar: nowhere to put a task.
    expect(await tasksUsable(fakeApi({ handlers: { 'calendar.listCalendars': async () => [{ id: '__birthday-calendar__', name: 'Birthdays' }] } }))).toBe(false);
    // A server without calendars.
    expect(await tasksUsable(fakeApi({ handlers: { 'calendar.listCalendars': async () => { throw new Error('no calendars'); } } }))).toBe(false);
    expect(await tasksUsable(null)).toBe(false);
  });

  it('asks the webmail once per api, and again after a failure', async () => {
    let fail = true;
    const api = fakeApi({ handlers: { 'calendar.listCalendars': async () => { if (fail) throw new Error('offline'); return [{ id: 'c1', name: 'Tasks' }]; } } });
    expect(await tasksUsable(api)).toBe(false);
    fail = false;
    expect(await tasksUsable(api)).toBe(true);
    expect(await tasksUsable(api)).toBe(true);
    expect(api.calls('calendar.listCalendars')).toHaveLength(2);
  });

  it('follows the admin\'s switch, on unless switched off', () => {
    expect(tasksAllowed({})).toBe(true);
    expect(tasksAllowed({ allowTasks: false })).toBe(false);
    expect(tasksAllowed({ allowTasks: 'false' })).toBe(false);
  });
});

describe('a to-do the user adds', () => {
  it('keeps its due date, as a day or a wall-clock time', () => {
    expect(dueInput('2026-12-08')).toBe('2026-12-08');
    expect(dueInput('2026-12-08T17:00')).toBe('2026-12-08T17:00');
    expect(dueInput('2026-12-08 17:00:30')).toBe('2026-12-08T17:00');
    // An instant becomes the time in the user's zone.
    expect(dueInput('2026-12-08T23:30:00Z', 'Europe/Berlin')).toBe('2026-12-09T00:30');
    expect(dueInput('2026-12-08T10:00:00+05:00', 'Europe/Berlin')).toBe('2026-12-08T06:00');
    expect(dueInput('next week')).toBe('');
    expect(dueInput('')).toBe('');
  });

  it('becomes a task with its title and due date', async () => {
    const api = fakeApi({ handlers: { 'tasks.create': async (input) => ({ id: 'T1', ...input }) } });
    expect((await addTask(api, { title: '  Backup\n machen ', due: '2026-12-08' })).id).toBe('T1');
    await addTask(api, { title: 'No date', due: '' });
    expect(api.calls('tasks.create').map((c) => c.args[0])).toEqual([{ title: 'Backup machen', due: '2026-12-08' }, { title: 'No date' }]);
    await expect(addTask(api, { title: '   ' })).rejects.toThrow('title is empty');
  });

  it('fails when another plugin stopped the task', async () => {
    const api = fakeApi({ handlers: { 'tasks.create': async () => null } });
    await expect(addTask(api, { title: 'x' })).rejects.toMatchObject({ stopped: true });
  });
});

describe('what the model hears', () => {
  it('offers a checklist card with the Add button and never says it has no tool, while it can\'t act', () => {
    const rule = tasksRule({ canAct: false });
    expect(rule).toContain('Add to tasks button');
    expect(rule).toContain('one checklist card');
    expect(rule).toContain('Never say that you cannot add tasks or that you have no tool for it');
    expect(rule).toContain('do not tell the user to add it themselves');
  });

  it('adds with the action tool when it can act', () => {
    const rule = tasksRule({ canAct: true });
    expect(rule).toContain('add it with the action tool instead of a card');
    expect(rule).not.toContain('Never say');
  });
});

describe('the card of the user\'s own tasks', () => {
  it('keeps ids, titles and due dates, and drops entries without an id', () => {
    expect(normalizeWidget({ type: 'tasks', items: [{ id: 'k1', title: 'Pay invoice', due: '2026-11-01' }, { title: 'no id' }, { id: 'k2' }] }))
      .toEqual({ type: 'tasks', items: [{ id: 'k1', title: 'Pay invoice', due: '2026-11-01' }, { id: 'k2', title: '', due: '' }] });
    expect(normalizeWidget({ type: 'tasks', items: [] })).toBeNull();
  });
});
