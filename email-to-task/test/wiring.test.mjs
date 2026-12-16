import { describe, expect, it } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { createWiring } from '../src/lib/wiring.js';

function setup(handlers = {}) {
  const api = fakeApi({
    translations: { en: { 'action.create': 'Create task', 'action.create_bulk': 'Create tasks', 'badge.label': 'Task', 'badge.has_task': 'A task was made from this message' } },
    handlers: { 'ui.openDialog': async () => ({ created: ['M1'] }), ...handlers },
  });
  return { api, wiring: createWiring(api) };
}

describe('buttons', () => {
  it('puts "Create task" on message rows and the reader, "Create tasks" on the selection toolbar', async () => {
    const { api, wiring } = setup();
    await wiring.activate(api);
    const set = Object.fromEntries(api.calls('ui.setActions').map((c) => [c.args[0], c.args[1]]));
    expect(Object.keys(set).sort()).toEqual(['message-bulk-actions', 'message-row-actions', 'reader-actions']);
    expect(set['message-row-actions']).toEqual([{ id: 'create-task', label: 'Create task', icon: 'checklist', order: 60 }]);
    expect(set['message-bulk-actions'][0]).toMatchObject({ id: 'create-tasks', label: 'Create tasks' });
  });

  it('relabels the buttons when the language changes', async () => {
    const { api, wiring } = setup();
    await wiring.activate(api);
    api.i18n.addTranslations('de', { 'action.create': 'Aufgabe erstellen' });
    api.setLocale('de');
    await new Promise((r) => setTimeout(r, 0));
    const last = api.calls('ui.setActions').filter((c) => c.args[0] === 'reader-actions').pop();
    expect(last.args[1][0].label).toBe('Aufgabe erstellen');
  });
});

describe('clicks', () => {
  it('opens the dialog for the clicked message', async () => {
    const { api, wiring } = setup();
    await wiring.activate(api);
    wiring.hooks.onAction({ surface: 'reader-actions', actionId: 'create-task', context: { emailId: 'M1' } });
    await new Promise((r) => setTimeout(r, 0));
    const [call] = api.calls('ui.openDialog');
    expect(call.args[0]).toMatchObject({ slot: 'plugin-dialog', extraProps: { emailIds: ['M1'] } });
  });

  // A team or shared mailbox's message: the dialog reads and marks it in that account.
  it("hands the message's account to the dialog", async () => {
    const { api, wiring } = setup();
    wiring.hooks.onAction({ surface: 'message-row-actions', actionId: 'create-task', context: { emailId: 'M1', accountId: 'team' } });
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls('ui.openDialog')[0].args[0].extraProps).toEqual({ emailIds: ['M1'], accountId: 'team' });
  });

  it('opens it for all selected messages from the selection toolbar', async () => {
    const { api, wiring } = setup();
    wiring.hooks.onAction({ surface: 'message-bulk-actions', actionId: 'create-tasks', context: { emailIds: ['M1', 'M2'] } });
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls('ui.openDialog')[0].args[0].extraProps).toEqual({ emailIds: ['M1', 'M2'] });
  });

  it('ignores other surfaces and actions, and returns before the user answers', () => {
    const { api, wiring } = setup({ 'ui.openDialog': () => new Promise(() => {}) });
    expect(wiring.hooks.onAction({ surface: 'attachment-menu', actionId: 'create-task', context: { emailId: 'M1' } })).toBeUndefined();
    wiring.hooks.onAction({ surface: 'message-row-actions', actionId: 'other', context: { emailId: 'M1' } });
    expect(api.calls('ui.openDialog')).toHaveLength(0);
    // A pending dialog does not keep the hook waiting.
    expect(wiring.hooks.onAction({ surface: 'message-row-actions', actionId: 'create-task', context: { emailId: 'M1' } })).toBeUndefined();
  });

  it('opens only one dialog at a time', async () => {
    const { api, wiring } = setup({ 'ui.openDialog': () => new Promise(() => {}) });
    wiring.hooks.onAction({ surface: 'message-row-actions', actionId: 'create-task', context: { emailId: 'M1' } });
    wiring.hooks.onAction({ surface: 'message-row-actions', actionId: 'create-task', context: { emailId: 'M2' } });
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls('ui.openDialog')).toHaveLength(1);
  });
});

describe('keyboard shortcut', () => {
  // The host says which message is open; the plugin no longer follows
  // every open and close to know it.
  it('uses the message the shortcut context names, in its account', async () => {
    const { api, wiring } = setup();
    expect(wiring.hooks.onEmailOpen).toBeUndefined();
    wiring.fromShortcut({ view: 'mail', emailId: 'M9', accountId: 'team' });
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls('ui.openDialog')[0].args[0].extraProps).toEqual({ emailIds: ['M9'], accountId: 'team' });
  });

  it('says what to do when no message is open', async () => {
    const { api, wiring } = setup();
    wiring.fromShortcut({ view: 'mail' });
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls('ui.openDialog')).toHaveLength(0);
    expect(api.calls('toast.info')).toHaveLength(1);
  });
});

describe('Task badge', () => {
  // Kept in this browser before, so another device showed no badge although
  // the message had $task. Now the host draws it from the keyword.
  it('is declared for the $task keyword, with a tone, not a per-row hook in this browser', async () => {
    const { api, wiring } = setup();
    await wiring.activate(api);
    expect(api.calls('ui.setKeywordBadges').at(-1).args[0]).toEqual([
      { keyword: '$task', label: 'Task', icon: 'checklist', tone: 'info', title: 'A task was made from this message' },
    ]);
    expect(wiring.hooks.onEmailListItemRender).toBeUndefined();
  });
});
