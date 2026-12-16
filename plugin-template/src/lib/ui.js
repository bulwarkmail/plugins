// The items and the one frame of the plugin: the "Add item" dialog.
//
// The dialog is drawn with the app's UI kit (`@plugin-host/ui`): the app's
// own fields and buttons, themed like the rest of Bulwark. The frame has CSS
// for kit components only: no own styles, colours or icons. On a phone the
// host shows the dialog as a sheet.
//
// Components are built by factories that take React and the api, so the
// unit tests in test/ can hand in a fake api (test-utils/fake-api.mjs).

import { DialogButtons, Field, Input, Stack } from '@plugin-host/ui';

export const ITEMS_KEY = 'items';

export async function readItems(api) {
  const stored = await api.storage.get(ITEMS_KEY);
  return Array.isArray(stored) ? stored : [];
}

export async function addItem(api, name) {
  const items = await readItems(api);
  const next = [...items, { id: `item-${Date.now()}-${items.length}`, name }];
  await api.storage.set(ITEMS_KEY, next);
  return next;
}

export async function removeItem(api, id) {
  const next = (await readItems(api)).filter((i) => i.id !== id);
  await api.storage.set(ITEMS_KEY, next);
  return next;
}

/** Opens the dialog below; resolves with the name, or null when cancelled. */
export async function askForItem(api) {
  const name = await api.ui.openDialog({ title: api.i18n.t('dialog.title'), slot: 'plugin-dialog' });
  return typeof name === 'string' && name.trim() ? name.trim() : null;
}

/**
 * The plugin-dialog slot. The host draws the title, the close button and
 * the footer; the body starts with the fields, and the buttons go to the
 * host's footer through DialogButtons (Cancel first, then the main action).
 * props.onResult(value) closes the dialog.
 */
export function makeDialog(React, api) {
  const { createElement: h, useState } = React;
  const t = (key, vars) => api.i18n.t(key, vars);

  return function AddDialog(props) {
    const [name, setName] = useState('');
    const ready = name.trim().length > 0;
    const close = (value) => props.onResult?.(value);
    return h(Stack, { gap: 4 },
      h(Field, { label: t('dialog.name') },
        h(Input, {
          value: name,
          autoFocus: true,
          placeholder: t('dialog.placeholder'),
          onChange: (e) => setName(e.target.value),
          onKeyDown: (e) => { if (e.key === 'Enter' && ready) close(name.trim()); },
        })),
      h(DialogButtons, {
        buttons: [
          { id: 'cancel', label: t('dialog.cancel'), variant: 'secondary' },
          { id: 'add', label: t('dialog.add'), variant: 'primary', disabled: !ready },
        ],
        onClick: (id) => close(id === 'add' ? name.trim() : null),
      }));
  };
}
