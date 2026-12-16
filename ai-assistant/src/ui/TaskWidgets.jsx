// Tasks in the chat.
//
// TodoList: to-dos the assistant suggests (a checklist card, the To-dos of
// a message), each with Add to tasks. The click is the user's own, so it
// works whatever the action mode is (lib/areas/tasks.js).
//
// TaskList: tasks the user has (Catch me up's open tasks, what list_tasks
// found, tasks an action just added). The card names them by id and reads
// their state from the webmail whenever it is drawn, also from the chat's
// history: a task completed elsewhere shows as done, a deleted one as gone.
// The checkbox is live (ticking completes the task, unticking reopens it)
// and the title opens the task in Bulwark's task view.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Icon, LinkButton, Row, Stack, Text } from '@plugin-host/ui';
import { addTask, dueOfTask, dueWords, mailOfTask, removeTask } from '../lib/areas/tasks.js';
import { has } from '../lib/caps.js';

// A widget is a group of rows in the chat's flow: no box of its own.
const card = { minWidth: 0 };
const hidden = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' };
const rowStyle = { display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 };

function dueText(api, due) {
  if (!due) return '';
  // An instant with a zone is shown in the browser's time; a day or a wall-clock time as it is.
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(due) && due.length > 10) {
    try {
      const at = new Date(due);
      if (!Number.isNaN(at.getTime())) {
        return new Intl.DateTimeFormat(api.i18n.getLocale?.() ?? 'en', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(at);
      }
    } catch { /* shown as it is */ }
    return due;
  }
  return dueWords(api, due);
}

// ─── The user's tasks, as they are now ────────────────────────

/** How long one read of the task list serves the cards drawn together. */
const LIST_TTL_MS = 3000;
const lists = new WeakMap();

/** Every task of the user, read once for the cards on screen. Rejects when tasks can't be read. */
function allTasks(api) {
  const known = lists.get(api);
  if (known && Date.now() - known.at < LIST_TTL_MS) return known.promise;
  const promise = Promise.resolve().then(() => api.tasks.list({ includeCompleted: true })).then((list) => {
    if (!Array.isArray(list)) throw new Error('tasks can\'t be read');
    return list;
  });
  lists.set(api, { at: Date.now(), promise });
  promise.catch(() => { if (lists.get(api)?.promise === promise) lists.delete(api); });
  return promise;
}

/** The next card reads the list again (after a change made here). */
export function forgetTasks(api) {
  lists.delete(api);
}

/**
 * The tasks `ids` name, as the webmail has them now:
 * { tasks: { id: task | null }, failed, set(id, task) }. A task is
 * undefined until it is read, null when it is gone. `failed`: the tasks
 * could not be read, so nothing is known about the ones still undefined.
 */
export function useLiveTasks(api, ids) {
  const [tasks, setTasks] = useState({});
  const [failed, setFailed] = useState(false);
  const key = ids.join('\n');
  const set = useCallback((id, task) => setTasks((prev) => ({ ...prev, [id]: task })), []);
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    void (async () => {
      try {
        const all = await allTasks(api);
        const found = {};
        for (const id of key.split('\n')) {
          const task = all.find((x) => x.id === id);
          // Not in the list (it was read a moment ago, or holds only the first 1000): ask for that one.
          found[id] = task ?? await Promise.resolve().then(() => api.tasks.get(id)).then((one) => (one === undefined ? undefined : one), () => undefined);
        }
        if (!live) return;
        setTasks((prev) => {
          const next = { ...prev };
          for (const [id, task] of Object.entries(found)) if (task !== undefined) next[id] = task;
          return next;
        });
        setFailed(false);
      } catch (err) {
        api.log?.warn?.('could not read the tasks', err?.message ?? err);
        if (live) setFailed(true);
      }
    })();
    return () => { live = false; };
  }, [api, key]);
  return { tasks, failed, set };
}

/**
 * One task of the user: its checkbox, its title (which opens it) and when
 * it is due. `task`: as the webmail has it; undefined while that is not
 * known (then `fallback` { title, due } is shown without a checkbox), null
 * when it is gone. `onChange(task)`: its new state after a tick.
 */
export function TaskRow({ api, id, task, fallback = {}, onChange, children }) {
  const t = api.i18n.t;
  const [busy, setBusy] = useState(false);
  const title = (task?.title ?? fallback.title) || '…';
  const due = task ? dueOfTask(task) : (task === null ? '' : fallback.due);
  const canTick = !!task && typeof api.tasks?.setComplete === 'function';
  const canOpen = !!task && typeof api.ui?.openTask === 'function';

  const tick = async (done) => {
    if (busy || !task) return;
    setBusy(true);
    // The box shows the click at once; a failure puts it back.
    onChange?.({ ...task, isComplete: done });
    try {
      await api.tasks.setComplete(id, done);
      forgetTasks(api);
      // What the webmail has now: a repeating task ticked off is open again with its next date.
      const fresh = await Promise.resolve().then(() => api.tasks.get(id)).catch(() => undefined);
      if (fresh !== undefined) onChange?.(fresh);
    } catch (err) {
      api.log?.warn?.('could not change the task', err?.message ?? err);
      onChange?.(task);
      api.toast?.error?.(t('todo.toggle_failed'));
    } finally {
      setBusy(false);
    }
  };

  const open = async () => {
    try {
      let ok = await api.ui.openTask(id);
      // A webmail that opens a task only from the calendar: show the task view at least.
      if (!ok && !has(api, 'openTaskAnywhere') && typeof api.ui?.openCalendar === 'function') ok = await api.ui.openCalendar({ view: 'tasks' });
      if (!ok) api.toast?.error?.(t('todo.open_failed'));
    } catch (err) {
      api.log?.warn?.('could not open the task', err?.message ?? err);
      api.toast?.error?.(t('todo.open_failed'));
    }
  };

  // The message the task came from (its link), to open it.
  const mail = task ? mailOfTask(task) : null;
  const openMail = async () => {
    try {
      await api.ui.openEmail({ id: mail.id, ...(mail.accountId ? { accountId: mail.accountId } : {}) });
    } catch (err) {
      api.log?.warn?.('could not open the message', err?.message ?? err);
      api.toast?.error?.(t('todo.mail_failed'));
    }
  };

  const done = task?.isComplete === true;
  const titleStyle = { textDecoration: done || task === null ? 'line-through' : 'none', overflowWrap: 'anywhere' };
  return (
    <div data-task={id} data-task-state={task === null ? 'gone' : task ? (done ? 'done' : 'open') : 'unknown'} style={rowStyle}>
      {canTick && <Checkbox checked={done} disabled={busy} ariaLabel={title} onChange={(next) => void tick(next)} />}
      <div style={{ flex: '1 1 auto', minWidth: 0 }}>
        {canOpen
          ? <LinkButton title={t('todo.open_label', { title })} aria-label={t('todo.open_label', { title })} onClick={() => void open()}><span style={titleStyle}>{title}</span></LinkButton>
          : <Text tone={task === null ? 'muted' : 'default'}><span style={titleStyle}>{canTick || task === null ? '' : '☐ '}{title}</span></Text>}
        {due && <Text size="xs" tone="muted">{dueText(api, due)}</Text>}
        {task === null && <Text size="xs" tone="muted">{t('todo.gone')}</Text>}
        {mail && (typeof api.ui?.openEmail === 'function'
          ? <div data-task-mail={mail.id}><LinkButton icon="mail" onClick={() => void openMail()}>{t('todo.from', { subject: mail.subject || '…' })}</LinkButton></div>
          : <Text size="xs" tone="muted">{t('todo.from', { subject: mail.subject || '…' })}</Text>)}
        {children}
      </div>
    </div>
  );
}

/** Tasks the user has: `widget.items` [{ id, title, due }], each read from the webmail and live. */
export function TaskList({ api, widget }) {
  const live = useLiveTasks(api, widget.items.map((item) => item.id));
  return (
    <div style={card} data-widget="tasks">
      <Stack gap={2}>
        {widget.items.map((item) => (
          <TaskRow key={item.id} api={api} id={item.id} task={live.tasks[item.id]} fallback={item} onChange={(task) => live.set(item.id, task)} />
        ))}
      </Stack>
    </div>
  );
}

// ─── To-dos the assistant suggests ────────────────────────────

/**
 * To-dos the assistant suggests. `items`: [{ text, due }]. `todo`: how they
 * reach the task list, or nothing where they can't:
 *   { on, state, onState, zone }
 * `on`: the webmail keeps tasks and the admin left them on. `state` says
 * which items were added ({ [index]: { id } }) and `onState(next)` keeps it
 * with the answer, so an added item still shows as added when the chat is
 * opened again; without `onState` it is kept while the card is on screen.
 * An added item is a task of the user: it shows with its live checkbox.
 * `children`: what goes next to Add all (Copy list).
 */
export function TodoList({ api, title, items, todo, children, name = 'checklist' }) {
  const t = api.i18n.t;
  const on = todo?.on === true;
  const [local, setLocal] = useState({});
  const state = (todo?.onState ? todo.state : local) ?? {};
  // The newest state and the adds under way, without waiting for a render: a
  // second click, or Add all after Add, can't add an item twice.
  const stateRef = useRef(state);
  stateRef.current = state;
  const working = useRef(new Set());
  const [busy, setBusy] = useState([]);
  const [said, setSaid] = useState('');
  const save = (next) => {
    stateRef.current = next;
    if (todo?.onState) todo.onState(next);
    else setLocal(next);
  };
  const mark = (i, is) => {
    if (is) working.current.add(i);
    else working.current.delete(i);
    setBusy([...working.current]);
  };
  const addedIds = items.map((_, i) => state[i]?.id).filter(Boolean);
  const live = useLiveTasks(api, addedIds);

  // A task added here and deleted elsewhere is a to-do to add again.
  const goneKey = Object.entries(state).filter(([, entry]) => entry?.id && live.tasks[entry.id] === null).map(([i]) => i).join(',');
  useEffect(() => {
    if (!goneKey) return;
    const next = { ...stateRef.current };
    for (const i of goneKey.split(',')) delete next[i];
    save(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goneKey]);

  const add = async (i) => {
    if (!on || working.current.has(i) || stateRef.current[i]?.id) return;
    mark(i, true);
    try {
      const task = await addTask(api, { title: items[i].text, due: items[i].due, mail: items[i].mail }, { zone: todo.zone });
      forgetTasks(api);
      live.set(task.id, task);
      save({ ...stateRef.current, [i]: { id: task.id } });
      setSaid(`${t('todo.added')}: ${items[i].text}`);
    } catch (err) {
      api.log?.warn?.('could not add the task', err?.message ?? err);
      api.toast?.error?.(t('todo.add_failed'));
    } finally {
      mark(i, false);
    }
  };
  const addAll = async () => {
    for (let i = 0; i < items.length; i += 1) await add(i);
  };
  const undo = async (i) => {
    const id = stateRef.current[i]?.id;
    if (!id || working.current.has(i)) return;
    mark(i, true);
    try {
      await removeTask(api, id);
      forgetTasks(api);
      const { [i]: _gone, ...rest } = stateRef.current;
      save(rest);
      setSaid(`${t('action.undone')}: ${items[i].text}`);
    } catch (err) {
      api.log?.warn?.('could not remove the task', err?.message ?? err);
      api.toast?.error?.(t('action.undo_failed'));
    } finally {
      mark(i, false);
    }
  };

  const open = items.map((_, i) => i).filter((i) => !state[i]?.id);
  return (
    <div style={card} data-widget={name}>
      <Stack gap={1}>
        {title && <Text weight="medium">{title}</Text>}
        {items.map((item, i) => {
          const id = state[i]?.id;
          const pending = busy.includes(i);
          if (id) {
            return (
              <div key={i} data-todo="added">
                <TaskRow api={api} id={id} task={live.tasks[id]} fallback={{ title: item.text, due: item.due }} onChange={(task) => live.set(id, task)}>
                  <Row gap={1} wrap={false}>
                    <Icon name="check" size="sm" className="text-success" />
                    <Text size="xs" tone="muted">{t('todo.added')}</Text>
                    <LinkButton icon="arrow-back-up" disabled={pending} aria-label={t('todo.undo_label', { title: item.text })} onClick={() => void undo(i)}>{t('action.undo')}</LinkButton>
                  </Row>
                </TaskRow>
              </div>
            );
          }
          return (
            <div key={i} data-todo="open" style={rowStyle}>
              <div style={{ flex: '1 1 auto', minWidth: 0 }}>
                <Text>☐ {item.text}{item.due ? ` · ${dueText(api, item.due)}` : ''}</Text>
              </div>
              {on && (
                <Button size="sm" variant={items.length === 1 ? 'secondary' : 'ghost'} icon="plus" busy={pending} disabled={pending} aria-label={t('todo.add_label', { title: item.text })} onClick={() => void add(i)}>
                  {t(items.length === 1 ? 'todo.add' : 'todo.add_short')}
                </Button>
              )}
            </div>
          );
        })}
        <Row gap={2}>
          {on && items.length > 1 && open.length > 0 && (
            <Button size="sm" variant="secondary" icon="plus" disabled={busy.length > 0} data-todo-add-all onClick={() => void addAll()}>{t('todo.add_all')}</Button>
          )}
          {children}
        </Row>
        {/* A screen reader hears what was added or taken back. */}
        <div role="status" aria-live="polite" style={hidden}>{said}</div>
      </Stack>
    </div>
  );
}
