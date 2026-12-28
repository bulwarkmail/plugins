// A list that opens above the chat input while the user types a trigger:
// `/` at the start (commands, saved prompts) or `@` (a message, contact or
// file to add). The 2.2 areas give the menus (chat.areas.menus): their
// trigger, a label, `items(query)` and `onPick(item, { rest })`. Arrow keys
// move, Enter or Tab pick, Escape closes; a menu with `complete(item)` (the
// text the entry stands for) completes on Tab instead. The text field keeps
// the focus; a live line says which entry is active and how many there are.
// The list is the kit's List, in the panel's flow above the input (the kit
// has no floating suggestion list for a text field).

import { useCallback, useEffect, useState } from 'react';
import { List, ListRow } from '@plugin-host/ui';

const MAX_ITEMS = 8;
const EMPTY = { items: [], index: 0 };

/** Which menu the text before the caret opens, and with what query. */
export function activeMenu(menus, before) {
  for (const menu of menus) {
    if (menu.trigger === '/' && menu.atStart !== false) {
      const m = /^\/(\S{0,40})$/.exec(before);
      if (m) return { menu, query: m[1], start: 0 };
    } else {
      const escaped = menu.trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = new RegExp(`(^|\\s)${escaped}([^\\s${escaped}]{0,40})$`).exec(before);
      if (m) return { menu, query: m[2], start: m.index + m[1].length };
    }
  }
  return null;
}

/** The text without the trigger and query from `start` to `end`: the rest as it is, but for a second space where they were. */
export function withoutTrigger(input, { start, end }) {
  const before = input.slice(0, start);
  const after = input.slice(end);
  return before + (/\s$/.test(before) && after.startsWith(' ') ? after.slice(1) : after);
}

/**
 * The menu's state for the input. Returns { open, list, onKeyDown, ariaProps }:
 * onKeyDown handles the keys while it is open (true when it took the key).
 */
export function useInputMenu({ menus, input, setInput, inputRef, idBase = 'assistant-menu', t = null }) {
  const [state, setState] = useState(null); // { menu, query, start, end }
  const [{ items, index }, setList] = useState(EMPTY);
  const [closedFor, setClosedFor] = useState(null);
  // The entries for the current query arrived (so "no matches" can be said).
  const [settled, setSettled] = useState(false);

  // Look at the text before the caret whenever the input changes.
  useEffect(() => {
    const el = inputRef.current;
    const caret = el && typeof el.selectionStart === 'number' ? el.selectionStart : input.length;
    const before = input.slice(0, caret);
    const found = menus.length ? activeMenu(menus, before) : null;
    if (!found || closedFor === before) { setState(null); return; }
    setState({ ...found, end: caret });
  }, [input, menus, inputRef, closedFor]);

  // Ask the menu for its entries (newest answer wins).
  useEffect(() => {
    setSettled(false);
    if (!state) { setList(EMPTY); return undefined; }
    const { menu, query } = state;
    let cancelled = false;
    const timer = setTimeout(() => {
      void Promise.resolve(menu.items(query)).then(
        (found) => {
          if (cancelled) return;
          const items = (found ?? []).slice(0, MAX_ITEMS);
          setList((prev) => {
            // A panel render can ask for the same entries while the user moves through them.
            const same = prev.trigger === menu.trigger && prev.query === query
              && prev.items.length === items.length && items.every((item, i) => item.id === prev.items[i].id);
            return { trigger: menu.trigger, query, items, index: same ? prev.index : 0 };
          });
          setSettled(true);
        },
        () => { if (!cancelled) { setList(EMPTY); setSettled(true); } },
      );
    }, menu.trigger === '/' ? 0 : 150);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [state]);

  const open = !!state && items.length > 0;

  const pick = useCallback((item) => {
    if (!state) return;
    const rest = withoutTrigger(input, state);
    setInput(rest);
    setState(null);
    setList(EMPTY);
    state.menu.onPick(item, { rest });
    inputRef.current?.focus();
  }, [state, input, setInput, inputRef]);

  const onKeyDown = useCallback((e) => {
    if (!open) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setList((prev) => ({ ...prev, index: (prev.index + step + prev.items.length) % prev.items.length }));
      return true;
    }
    if (e.key === 'Tab' && !e.shiftKey && typeof state.menu.complete === 'function') {
      e.preventDefault();
      const text = state.menu.complete(items[index]);
      setInput(input.slice(0, state.start) + text + input.slice(state.end));
      const caret = state.start + text.length;
      requestAnimationFrame(() => inputRef.current?.setSelectionRange?.(caret, caret));
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      pick(items[index]);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setClosedFor(input.slice(0, state.end));
      return true;
    }
    return false;
  }, [open, items, index, pick, input, state, setInput, inputRef]);

  const listId = `${idBase}-list`;
  // The text field stays a text field; it points at the list while it shows.
  const ariaProps = { 'aria-controls': open ? listId : undefined };

  const list = open ? (
    <div id={listId} data-input-menu={state.menu.trigger} style={{ paddingBottom: 4 }}>
      <List label={state.menu.label}>
        {items.map((item, i) => (
          <ListRow key={item.id} icon={item.icon} title={item.label} subtitle={item.detail || undefined} selected={i === index} onClick={() => pick(item)} />
        ))}
      </List>
    </div>
  ) : null;

  // Screen readers hear the active entry and how many there are, or that there are none.
  const announce = !t || !state ? '' : open ? `${items[index]?.label ?? ''}, ${t('panel.menu.count', { count: items.length })}` : settled ? t('panel.menu.none') : '';
  const status = <span role="status" aria-live="polite" data-input-menu-status style={{ position: 'absolute', width: 1, height: 1, margin: -1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0 }}>{announce}</span>;

  return { open, list: <>{list}{status}</>, onKeyDown, ariaProps };
}
