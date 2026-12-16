// The quick actions: which ones fit what the assistant works on, their
// names, and the menu that offers them next to Send. The menu is the kit's:
// the host draws its list outside the frame (so the panel's edge never cuts
// it) and as a sheet on a phone.

import { Menu } from '@plugin-host/ui';
import { COMPOSER_ACTIONS, EMPTY_DRAFT_ACTIONS, NO_MESSAGE_ACTIONS, PASSAGE_ACTIONS, READER_ACTIONS } from './model.js';

export const ACTION_ICONS = {
  improve: 'wand', shorter: 'arrows-minimize', formal: 'tie', casual: 'mood-smile', grammar: 'spell-check', translate: 'language',
  summary: 'align-left', actions: 'checklist', replies: 'message-reply', explain: 'bulb', reply: 'mail-forward',
  today: 'calendar', find: 'search', example_1: 'pencil', example_2: 'pencil', example_3: 'pencil',
};

/** The quick actions for the current context. With nothing to work on, ways to start. */
export function actionsFor(mode, source, { lookups = true } = {}) {
  if (mode === 'composer') return source.scope === 'empty' ? EMPTY_DRAFT_ACTIONS : COMPOSER_ACTIONS;
  if (source.scope === 'none') return lookups ? NO_MESSAGE_ACTIONS : NO_MESSAGE_ACTIONS.filter((a) => a !== 'today');
  return source.scope === 'passage' ? PASSAGE_ACTIONS : READER_ACTIONS;
}

/** Entries that start a request instead of working on text: what they put into the chat. */
export function startAction(t, action) {
  if (action === 'today') return { send: t('panel.quick.today') };
  if (action === 'find') return { fill: `${t('panel.find_prefix')} ` };
  if (/^example_\d$/.test(action)) return { fill: t(`panel.${action}`) };
  return null;
}

/** A quick action's name in the menu. */
export function actionLabel(t, mode, action) {
  if (action === 'translate') return t('assistant.action.translate');
  if (action === 'today' || action === 'find') return t(`panel.quick.${action}`);
  if (/^example_\d$/.test(action)) return t(`panel.${action}`);
  if (mode === 'composer') return t(`assistant.action.${action}`);
  return t(action === 'explain' || action === 'reply' ? `panel.quick.${action}` : `reader.${action}`);
}

/**
 * The quick actions as the kit's menu button. `extra`: entries of the 2.2
 * areas (saved prompts, Catch me up, ...) after a line, each { id, label,
 * icon, run }.
 */
export function ActionsMenu({ api, actions, extra = [], actionLabel: labelOf, disabled, onPick }) {
  const t = api.i18n.t;
  const items = [
    ...actions.map((action) => ({ id: `a:${action}`, label: labelOf(action), icon: ACTION_ICONS[action] ?? 'sparkles', onSelect: () => onPick(action) })),
    ...(extra.length > 0 && actions.length > 0 ? [{ kind: 'separator' }] : []),
    ...extra.map((item) => ({ id: `q:${item.id}`, label: item.label, icon: item.icon ?? 'sparkles', onSelect: () => item.run() })),
  ];
  return (
    <span data-assistant-actions="" style={{ display: 'inline-flex', flexShrink: 0 }}>
      <Menu items={items} label={t('panel.actions')} icon="sparkles" align="end" disabled={disabled} />
    </span>
  );
}
