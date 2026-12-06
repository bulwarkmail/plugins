// Area "tasks": the user's task list (shapes in README.md).
//
// A to-do the assistant suggests (a checklist card, the To-dos of a message)
// has an Add to tasks button: the click is the user's own, so it works
// whatever the action mode is. It needs the webmail's tasks (api.tasks, the
// user's Tasks setting, a calendar to put them in) and the admin's switch
// (allowTasks).
//
// This file must not import ../actions.js or ../tools.js: they import the
// areas, and the cycle would leave this module's export undefined.

import { areaAllowed } from '../config.js';
import { dateIn } from '../clock.js';

const fn = (api, method) => {
  const [ns, name] = method.split('.');
  return typeof api?.[ns]?.[name] === 'function';
};

/** The webmail's birthday calendar: listed with the calendars, holds no tasks. */
const BIRTHDAY_CALENDAR_ID = '__birthday-calendar__';

/** Which of the task calls this webmail offers. */
export function taskCaps(api) {
  return {
    add: fn(api, 'tasks.create'),
    remove: fn(api, 'tasks.delete'),
  };
}

const usableChecks = new WeakMap();

/**
 * Whether this webmail keeps tasks for the user: they left Tasks on in
 * their settings and there is a calendar to put a task in. Asked once per
 * api object; a check that failed is asked again next time.
 */
export function tasksUsable(api) {
  if (!api || typeof api !== 'object' || !taskCaps(api).add) return Promise.resolve(false);
  const known = usableChecks.get(api);
  if (known) return known;
  const check = (async () => {
    const [settings, calendars] = await Promise.all([
      fn(api, 'app.getSettings') ? Promise.resolve().then(() => api.app.getSettings()).catch(() => null) : null,
      fn(api, 'calendar.listCalendars') ? Promise.resolve().then(() => api.calendar.listCalendars()) : undefined,
    ]);
    if (settings?.enableCalendarTasks === false) return false;
    // A webmail that can't list calendars: the click shows whether it works.
    if (calendars === undefined) return true;
    return Array.isArray(calendars) && calendars.some((c) => c && c.id !== BIRTHDAY_CALENDAR_ID);
  })();
  usableChecks.set(api, check);
  check.catch(() => { if (usableChecks.get(api) === check) usableChecks.delete(api); });
  return check.catch(() => false);
}

/** Whether the admin left the tasks area on. */
export const tasksAllowed = (config) => areaAllowed(config ?? {}, 'tasks');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WALL_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2})?$/;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})$/;

/**
 * A due date as the webmail's tasks take it: a day ('2026-05-04') or a
 * wall-clock time ('2026-05-04T17:00'). An instant with a zone becomes the
 * wall-clock time in the user's zone. '' when it is none of these.
 */
export function dueInput(value, zone) {
  const v = String(value ?? '').trim();
  if (DATE_RE.test(v)) return v;
  const wall = WALL_RE.exec(v);
  if (wall) return `${wall[1]}T${wall[2]}`;
  if (!INSTANT_RE.test(v)) return '';
  const at = new Date(v.replace(' ', 'T'));
  if (Number.isNaN(at.getTime())) return '';
  try {
    const time = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
    return `${dateIn(zone, at)}T${time}`;
  } catch {
    return v.slice(0, 10);
  }
}

/** Longest title a task takes. */
export const MAX_TASK_TITLE = 500;

/**
 * Add one task for the user: { title, due? }. Resolves to the new task;
 * rejects when the webmail refused, or when another plugin stopped it
 * (`err.stopped`).
 */
export async function addTask(api, { title, due } = {}, { zone } = {}) {
  const name = String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TASK_TITLE);
  if (!name) throw new Error('title is empty');
  const input = { title: name };
  const when = dueInput(due, zone);
  if (when) input.due = when;
  const task = await api.tasks.create(input);
  if (!task?.id) throw Object.assign(new Error('the task was not created'), { stopped: true });
  return task;
}

/** Take back a task the Add button made. */
export async function removeTask(api, id) {
  await api.tasks.delete(id);
}

/**
 * What the model hears about the user's task list in this chat. Without an
 * action tool for tasks (actions off) it offers the to-do as a checklist
 * card, whose Add to tasks button the user clicks, and says nothing about
 * tools it lacks.
 */
export function tasksRule({ canAct = false } = {}) {
  if (canAct) {
    return 'The to-dos of a checklist card have an Add to tasks button in the panel. When the user asks you to put something on their task list, add it with the action tool instead of a card.';
  }
  return [
    'The user\'s task list: every to-do of a checklist card has an Add to tasks button in the panel, which puts it on the user\'s task list with one click.',
    'When the user asks you to add a task, a to-do or a reminder to their list (for example "put the backup on my to-do list"), answer with one short sentence and one checklist card with the task or tasks: a short text each, and due when a date was named.',
    'Say that the button on the card adds it. Never say that you cannot add tasks or that you have no tool for it, and do not tell the user to add it themselves in the calendar or elsewhere.',
  ].join(' ');
}

export default {
  tools: [],
  actions: [],
};
