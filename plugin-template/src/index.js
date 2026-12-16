/**
 * Bulwark Mail plugin template.
 *
 * A plugin exports up to three things:
 *
 *   activate(api)  runs once in the plugin's hidden background frame.
 *   hooks          handlers the host calls in the background frame
 *                  (each needs its permission in manifest.json).
 *   slots          React components the host shows in frames of their own,
 *                  for content that needs real layout. They get the same
 *                  `api` through require('@plugin-host').
 *
 * Prefer what the host draws for you over a frame of your own: it shows with
 * the surrounding UI from the first paint, follows theme, language and
 * phones, and costs no frame. This template uses three of those:
 *
 *   - a sidebar section as rows (api.ui.setSidebarSection),
 *   - a command palette entry (api.ui.setActions),
 *   - a confirm dialog (api.ui.confirm), a sheet on phones.
 *
 * Its one frame is the "Add item" dialog (slot plugin-dialog), drawn with the
 * app's UI kit (@plugin-host/ui). See src/lib/ui.js.
 */

const React = require('react');
const api = require('@plugin-host');

import { askForItem, makeDialog, readItems, removeItem, addItem, ITEMS_KEY } from './lib/ui.js';

export const slots = {
  // The body of the dialog api.ui.openDialog opens.
  'plugin-dialog': { component: makeDialog(React, api) },
};

const t = (key, vars) => api.i18n.t(key, vars);

/** The sidebar section: the host draws the header, rows and empty line. */
async function showSection() {
  const items = await readItems(api);
  const custom = String(api.plugin.settings.sectionTitle || '').trim();
  await api.ui.setSidebarSection({
    title: (custom || t('section.title')).slice(0, 40),
    rows: items.map((item) => ({ id: item.id, icon: 'bookmark', label: item.name, title: t('row.removeHint') })),
    actions: [{ id: 'add', label: t('action.add'), icon: 'plus' }],
    empty: t('section.empty'),
  });
}

async function add() {
  const name = await askForItem(api);
  if (name) await addItem(api, name);
}

async function remove(id) {
  const item = (await readItems(api)).find((i) => i.id === id);
  if (!item) return;
  const ok = await api.ui.confirm({
    title: t('remove.title', { name: item.name }),
    confirmLabel: t('remove.confirm'),
    danger: true,
  });
  if (ok) await removeItem(api, id);
}

export const hooks = {
  // Clicks on the section's header button and rows (surface "sidebar-rows")
  // and on the command palette entry (surface "command-palette").
  async onAction({ surface, actionId }) {
    if (actionId === 'add') await add();
    else if (surface === 'sidebar-rows') await remove(actionId);
  },

  // Runs before the user removes the plugin; it has 5 seconds. The host
  // deletes the plugin's storage and settings itself: remove here only what
  // the plugin put elsewhere (calendar events, keywords, tokens on other
  // servers). This template keeps nothing elsewhere.
  onUninstall({ reason }) {
    api.log.info(`removed by the ${reason}`);
  },
};

async function publish() {
  await showSection();
  // A command palette (Ctrl+K) entry, needs ui:commands.
  await api.ui.setActions('command-palette', [{ id: 'add', label: t('action.add'), icon: 'plus' }]);
}

export async function activate() {
  await publish();
  // Redraw on every change, wherever it came from: another tab, the
  // settings page, the language switch. No polling.
  api.storage.onChange(ITEMS_KEY, () => { void showSection(); });
  api.plugin.onSettingsChange(() => { void showSection(); });
  api.i18n.onLocaleChange(() => { void publish(); });
}
