// Slot showcase: fills every plugin surface of the webmail with something you
// can see, for the docs screenshots and for checking a layout by hand.
//
// - Every frame slot shows the app's UI kit component an author would use
//   there (src/lib/surfaces.js): info bars in the reader, sidebar rows in the
//   sidebar, a form with footer buttons in the dialog, setting rows in
//   Settings, a toolbar and list on the page. Each names its slot and the
//   props it received.
// - Every action surface gets one or two buttons; a click shows a toast with
//   the surface and the context keys the host passed. The reader's Showcase
//   button is `primary` (first among the plugin's buttons, the last to fold
//   into More) and the top bar's is `static` (drawn from the last start
//   before the plugin is up).
// - Search results from elsewhere above a search's message list and above
//   the Files search (onProvideSearchResults, onProvideFileSearchResults), a
//   notice in the toasts' stack (ui.showNotice) and the side panel's button
//   (ui.setSidePanel).
// - onDisconnect: a plugin with an account (credentials) hears the user's
//   Disconnect in Settings first, with 5 s to revoke its token on the
//   service. The showcase has no account, so the settings section says so in
//   text instead of declaring the hook.
// - Day labels on today and a few days after, and one page of its own.
// - Host-drawn data surfaces (src/lib/data-surfaces.js): reader notices,
//   sidebar rows, detail rows, keyword badges, event form buttons, and
//   slots offered without a reload.
// - Examples of the newer host API (src/lib/api-demos.js): structured
//   confirm, a prompt that checks its answer, translation, header fields,
//   storage and config change events, per-composer action state, the
//   shortcut context, onUninstall and onMailAccountsChange.
//
// The lists follow lib/plugin-slot-catalog.ts in the webmail.

import { SURFACES, describeProps } from './lib/surfaces.js';
import { DEMO_COMMANDS, countClick, demoConfirm, demoHeaders, demoPrompt, demoTranslate, describeContext, listen } from './lib/api-demos.js';
import { DATA_COMMANDS, activateDataSurfaces, dataAction, detailRows, readerNotices } from './lib/data-surfaces.js';

const api = require('@plugin-host');

// A check item in the composer's Options menu; a click flips it in that
// composer only (ui.setActionState), so two open drafts keep their own.
function optionEntries(checked) {
  return [{ id: 'option', label: 'Showcase option', icon: 'flask-2', checked, description: 'A check item with a description' }];
}
const optionByComposer = new Map();

// Action surfaces and the buttons the showcase puts on each.
const ACTIONS = {
  'command-palette': [
    { id: 'open-dialog', label: 'Slot showcase: open the dialog', icon: 'layout-grid' },
    { id: 'notify', label: 'Slot showcase: send a notification', icon: 'bell' },
    { id: 'notice', label: 'Slot showcase: show a notice (plugin-notice)', icon: 'message' },
    { id: 'side-panel', label: 'Slot showcase: open the side panel', icon: 'layout-sidebar-right' },
    ...DEMO_COMMANDS,
  ],
  // static: drawn from the last start before the plugin is up (nothing of the plugin's own changes it).
  // The data toggles sit here: the palette takes at most 8 entries per plugin.
  'top-bar-actions': [{ id: 'top', label: 'Showcase (static)', icon: 'flask-2', static: true }, ...DATA_COMMANDS],
  'message-row-actions': [{ id: 'row', label: 'Showcase row action', icon: 'flask-2' }],
  'message-bulk-actions': [
    { id: 'bulk', label: 'Showcase', icon: 'flask-2' },
    { id: 'bulk-danger', label: 'Showcase (danger)', icon: 'bug', danger: true },
  ],
  // primary: first among the plugin's reader buttons and the last to fold into More.
  'reader-actions': [
    { id: 'reader', label: 'Showcase (primary)', icon: 'flask-2', primary: true },
    { id: 'reader-second', label: 'Showcase second', icon: 'flask' },
  ],
  'reader-selection-menu': [{ id: 'reader-selection', label: 'Showcase selection action', icon: 'flask-2' }],
  'attachment-menu': [{ id: 'attachment', label: 'Showcase attachment action', icon: 'flask-2' }],
  'composer-send-menu': [{ id: 'send', label: 'Showcase send option', icon: 'flask-2' }],
  'composer-attach-menu': [{ id: 'attach', label: 'Showcase attach source', icon: 'flask-2' }],
  'composer-toolbar-actions': [{ id: 'composer', label: 'Showcase', icon: 'flask-2', shortcut: 'Alt+Shift+S' }],
  'composer-header-actions': [{ id: 'composer-header', label: 'Showcase header action', icon: 'flask-2' }],
  'composer-format-actions': [{ id: 'composer-format', label: 'Showcase format action', icon: 'flask-2' }],
  'composer-selection-menu': [{ id: 'composer-selection', label: 'Showcase selection action', icon: 'flask-2' }],
  'composer-options-menu': optionEntries(true),
  'contact-list-actions': [{ id: 'contacts', label: 'Showcase', icon: 'flask-2' }],
  'task-list-actions': [{ id: 'tasks', label: 'Showcase', icon: 'flask-2' }],
  'file-actions': [{ id: 'files', label: 'Showcase file action', icon: 'flask-2' }],
};

const slots = {};
for (const [name, component] of Object.entries(SURFACES)) {
  slots[name] = { component };
}
// The details panel asks once per category; show the section once, at the bottom.
slots['email-details-section'].shouldShow = (ctx) => ctx?.category == null;
// Every slot's shouldShow gets deviceType ("mobile" | "tablet" | "desktop").
slots['navigation-rail-bottom'].shouldShow = (ctx) => ctx?.deviceType !== 'mobile';

function isoDay(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export async function activate() {
  listen(api);
  for (const [surface, actions] of Object.entries(ACTIONS)) {
    try {
      await api.ui.setActions(surface, actions);
    } catch (err) {
      api.log.warn(`setActions(${surface}) failed: ${err.message}`);
    }
  }
  await api.ui.setDayLabels([
    { date: isoDay(0), text: 'Showcase today', title: 'Day label from the slot showcase', dot: true },
    { date: isoDay(1), text: 'Label + dot', dot: true },
    { date: isoDay(3), text: 'Label only' },
    { date: isoDay(5), dot: true, title: 'Dot only' },
  ]);
  await api.ui.setPages([
    { id: 'showcase', title: 'Showcase', icon: 'layout-grid' },
    { id: 'kit', title: 'Kit gallery', icon: 'color-swatch' },
  ]);
  await activateDataSurfaces(api);
  try {
    await api.ui.setSectionTitle('Showcase section');
    // The side panel's button in the rail (and its entry in the phone header's menu).
    await api.ui.setSidePanel({ title: 'Showcase panel', icon: 'flask-2' });
  } catch (err) {
    api.log.warn(`setSectionTitle/setSidePanel failed: ${err.message}`);
  }
}

/** One labelled entry, so an author sees where a plugin's results land. */
function searchEntry(key, query) {
  return { key, title: `Showcase result for "${query}"`, snippet: 'From <mark>onProvideSearchResults</mark>: a click reaches onAction with this key', source: 'Slot showcase' };
}

export const hooks = {
  async onAction({ surface, actionId, context }) {
    const data = await dataAction(api, { surface, actionId, context }, Object.keys(slots));
    if (data.handled) return data.answer;
    if (actionId === 'open-dialog') {
      const result = await api.ui.openDialog({ title: 'Slot showcase', slot: 'plugin-dialog', extraProps: { opened: 'from the command palette' } });
      api.toast.info(`plugin-dialog resolved: ${JSON.stringify(result)}`);
      return;
    }
    if (actionId === 'notify') {
      await api.notifications.show({ title: 'Slot showcase', body: 'A notification from api.notifications.show', tag: 'showcase' });
      return;
    }
    if (actionId === 'notice') {
      await api.ui.showNotice({ title: 'Slot showcase', extraProps: { opened: 'from the command palette' } });
      return;
    }
    if (actionId === 'side-panel') {
      await api.ui.openPanel('side-panel');
      return;
    }
    if (actionId === 'demo-confirm') return demoConfirm(api);
    if (actionId === 'demo-prompt') return demoPrompt(api);
    if (actionId === 'demo-translate') return demoTranslate(api, context);
    if (actionId === 'demo-headers') return demoHeaders(api, context);
    if (actionId === 'row') await countClick(api);
    if (actionId === 'option') {
      const composerId = context?.composerId;
      const checked = !(optionByComposer.get(composerId) ?? true);
      optionByComposer.set(composerId, checked);
      if (composerId && typeof api.ui.setActionState === 'function') {
        await api.ui.setActionState('composer-options-menu', 'option', { composerId, checked, label: checked ? 'Showcase option' : 'Showcase option (off here)' });
      } else {
        await api.ui.setActions('composer-options-menu', optionEntries(checked));
      }
    }
    const keys = describeProps(context);
    api.toast.info(`${surface} (${actionId}): ${keys.length ? keys.join(', ') : 'no context'}`);
  },
  // Notices for each message the reader shows, drawn by the host.
  onReaderNotices(_notices, { email, deviceType }) {
    return readerNotices(email, deviceType);
  },
  // Rows in the message details, drawn like the panel's own.
  onEmailDetailRows(_groups, { email }) {
    return detailRows(email);
  },
  // Results from elsewhere, above a search's message list.
  onProvideSearchResults(results, { query } = {}) {
    return [...(results ?? []), searchEntry('search-result', String(query ?? ''))];
  },
  // Results from elsewhere, above the Files search's folder list.
  onProvideFileSearchResults(results, { query } = {}) {
    return [...(results ?? []), { ...searchEntry('file-search-result', String(query ?? '')), snippet: 'From <mark>onProvideFileSearchResults</mark>', location: 'Showcase' }];
  },
  onNotificationClick({ tag }) {
    api.toast.info(`Notification clicked: ${tag}`);
  },
  // The mail accounts changed: another login, or a team mailbox confirmed.
  onMailAccountsChange(accounts) {
    api.toast.info(`Mail accounts: ${accounts.map((a) => `${a.name} (${a.kind})`).join(', ')}`);
  },
  // Before the user uninstalls it, or the admin removes it while the app is
  // open: 5 s to clean up what the plugin put elsewhere. Here: its storage.
  async onUninstall({ reason }) {
    api.log.info(`uninstalled by the ${reason}`);
    await api.storage.remove('clicks');
  },
};

// A shortcut's handler learns what it is about (the open message, the
// composer with the focus, the view).
export const shortcuts = {
  context: {
    keys: 'Alt+Shift+K',
    label: 'Show what a shortcut is about',
    handler: (context) => api.toast.info(`Shortcut context: ${describeContext(context)}`),
  },
};

export { slots };
