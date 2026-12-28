import { expect, it } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { describeAction } from '../src/lib/actions.js';
import { actionCaps } from '../src/lib/areas/actions.js';
import { taskCaps } from '../src/lib/areas/tasks.js';
import { allStrings } from '../src/lib/i18n.js';

const link = 'https://example.org/Notes';
const email = 'alex@example.org';

it.each([
  ['create_task', { title: 'Read', description: link }],
  ['add_tasks', { tasks: [{ title: 'Call' }, { title: 'Read', notes: link }] }],
  ['update_task', { id: 'T', title: link }],
  ['update_event', { id: 'E', location: link }],
  ['create_contact', { name: 'Alex', email, company: link }],
  ['draft_reply', { text: link }],
  ['draft_email', { to: [email], subject: 'Read', body: link }],
  ['create_file', { name: 'Notes.md', content: link }],
  ['create_folder', { name: 'www.example.org' }, 'www.example.org'],
  ['insert_template', { id: 'tpl' }],
])('%s shows the link and asks unless the user typed it', async (name, args, url = link) => {
  const api = fakeApi({
    translations: allStrings(),
    handlers: {
      'tasks.get': async () => ({ id: 'T', title: 'Read' }),
      'calendar.getEvent': async () => ({ id: 'E', title: 'Call', start: '2026-11-03T10:00:00', participants: [] }),
      'user.getIdentities': async () => [{ email: 'me@example.org' }],
      'email.get': async () => ({ id: 'M', from: [{ email }], replyTo: [] }),
      'templates.get': async () => ({ id: 'tpl', name: 'Read', body: link }),
    },
  });
  const describe = (userTyped) => describeAction(api, name, args, {
    actions: 'auto', lookups: true, userTyped, participants: [email], openEmailId: 'M',
    doCaps: actionCaps(api), todo: { usable: true, caps: taskCaps(api) },
    files: { flags: { on: true, write: true } }, chatTemplates: true, chatComposerId: 'C',
  });
  const action = await describe('Save it');
  expect(action.alwaysAsk).toBe(true);
  expect(action.summary).toContain(url);
  expect((await describe('Save ' + url)).alwaysAsk).toBe(false);
});
