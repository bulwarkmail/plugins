// To-dos in the chat that reach the user's task list: the list the
// assistant suggests (a checklist card, the To-dos of a message), each item
// with Add to tasks. The click is the user's own, so it works whatever the
// action mode is (lib/areas/tasks.js).

import { useRef, useState } from 'react';
import { Button, Icon, LinkButton, Row, Stack, Text } from '@plugin-host/ui';
import { addTask, removeTask } from '../lib/areas/tasks.js';

const card = { border: '1px solid var(--color-border)', borderRadius: 8, padding: '8px 10px' };
const hidden = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' };

function dueText(locale, due) {
  if (!due) return '';
  try {
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(due);
    const at = new Date(dateOnly ? `${due}T12:00:00Z` : due);
    if (Number.isNaN(at.getTime())) return due;
    return new Intl.DateTimeFormat(locale, dateOnly
      ? { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }
      : { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(at);
  } catch {
    return due;
  }
}

/**
 * To-dos the assistant suggests. `items`: [{ text, due }]. `todo`: how they
 * reach the task list, or nothing where they can't:
 *   { on, state, onState, zone }
 * `on`: the webmail keeps tasks and the admin left them on. `state` says
 * which items were added ({ [index]: { id } }) and `onState(next)` keeps it
 * with the answer, so an added item still shows as added when the chat is
 * opened again; without `onState` it is kept while the card is on screen.
 * `children`: what goes next to Add all (Copy list).
 */
export function TodoList({ api, title, items, todo, children, name = 'checklist' }) {
  const t = api.i18n.t;
  const locale = api.i18n.getLocale?.() ?? 'en';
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

  const add = async (i) => {
    if (!on || working.current.has(i) || stateRef.current[i]?.id) return;
    mark(i, true);
    try {
      const task = await addTask(api, { title: items[i].text, due: items[i].due }, { zone: todo.zone });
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
          const added = !!state[i]?.id;
          const pending = busy.includes(i);
          return (
            <div key={i} data-todo={added ? 'added' : 'open'} style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <div style={{ flex: '1 1 auto', minWidth: 0 }}>
                <Text>{added ? '' : '☐ '}{item.text}{item.due ? ` · ${dueText(locale, item.due)}` : ''}</Text>
                {added && (
                  <Row gap={1} wrap={false}>
                    <Icon name="check" size="sm" className="text-success" />
                    <Text size="xs" tone="muted">{t('todo.added')}</Text>
                    <LinkButton icon="arrow-back-up" disabled={pending} aria-label={t('todo.undo_label', { title: item.text })} onClick={() => void undo(i)}>{t('action.undo')}</LinkButton>
                  </Row>
                )}
              </div>
              {on && !added && (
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

/** Tasks the user already has (Catch me up's open tasks): what they are and when they are due. */
export function TaskList({ api, widget }) {
  const locale = api.i18n.getLocale?.() ?? 'en';
  return (
    <div style={card} data-widget="tasks">
      <Stack gap={1}>
        {widget.items.map((item) => (
          <Text key={item.id}>☐ {item.title || '…'}{item.due ? ` · ${dueText(locale, item.due)}` : ''}</Text>
        ))}
      </Stack>
    </div>
  );
}
