// A small mailbox behind the handlers of the fake api: enough of Bulwark's
// email and mailbox calls to run the plugin's operations for real.
import { fakeApi } from '../../test-utils/fake-api.mjs';

const MAILBOXES = [
  { id: 'inbox', name: 'Inbox', role: 'inbox', parentId: null },
  { id: 'snz', name: 'Snooze', role: null, parentId: null },
  { id: 'arch', name: 'Archive', role: 'archive', parentId: null },
  { id: 'sub', name: 'Snooze', role: null, parentId: 'arch' },
];

/**
 * @param {object} [options]
 * @param {Record<string, {keywords?: string[], mailboxIds?: string[]}>} [options.emails]
 * @param {object[]} [options.mailboxes]
 * @param {(method: string, args: unknown[]) => void} [options.fail] throw from here to make a call fail
 * @param {string[]} [options.denied] methods the manifest would not allow, as 'email.move'
 */
export function mailApi({ emails = {}, mailboxes = MAILBOXES, fail = () => {}, denied = [], ...rest } = {}) {
  const state = new Map(Object.entries(emails).map(([id, e]) => [id, {
    id,
    keywords: [...(e.keywords ?? [])],
    mailboxIds: [...(e.mailboxIds ?? ['inbox'])],
  }]));
  const guarded = (method, fn) => async (...args) => {
    if (denied.includes(method)) throw new Error(`Plugin "snooze" lacks permission for ${method}`);
    fail(method, args);
    return fn(...args);
  };
  const handlers = {
    'mailboxes.list': guarded('mailboxes.list', async () => mailboxes.map((m) => ({ ...m }))),
    'email.get': guarded('email.get', async (id) => {
      const e = state.get(id);
      return e ? structuredClone(e) : null;
    }),
    'email.list': guarded('email.list', async ({ mailboxId, limit, position }) => (
      [...state.values()].filter((e) => e.mailboxIds.includes(mailboxId)).slice(position, position + limit).map((e) => structuredClone(e)))),
    'email.updateKeywords': guarded('email.updateKeywords', async (id, change) => {
      const e = state.get(id);
      if (!e) throw new Error(`no message ${id}`);
      for (const [keyword, on] of Object.entries(change)) {
        e.keywords = e.keywords.filter((k) => k.toLowerCase() !== keyword.toLowerCase());
        if (on) e.keywords.push(keyword);
      }
      return true;
    }),
    'email.move': guarded('email.move', async (ids, mailboxId) => {
      if (ids.length > 100) throw new Error('at most 100 ids');
      for (const id of ids) {
        const e = state.get(id);
        if (!e) throw new Error(`no message ${id}`);
        e.mailboxIds = [mailboxId];
      }
    }),
    'ui.setActions': async () => true,
    'ui.refreshRowBadges': async () => {},
    ...rest.handlers,
  };
  const api = fakeApi({ ...rest, handlers });
  api.mail = state;
  return api;
}

export const cfg = { folder: 'Snooze', prefix: 'snooze-' };
export const utc = (...args) => Date.UTC(...args);
