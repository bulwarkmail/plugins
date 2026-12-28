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

it.each([
  ['_https://example.org_', 'https://example.org'],
  ['__https://example.org__', 'https://example.org'],
  ['_https://example.org?a=1_', 'https://example.org?a=1'],
  ['__www.example.org__', 'www.example.org'],
  ['[read](example.org:8443/notes)', 'example.org:8443/notes'],
  ['example.org'], ['docs.example.org'], ['example.org?q=read'], ['example.org#notes'],
  ['192.0.2.1/notes'], ['example.xn--p1ai/notes'], ['пример.рф/notes'],
  ['ftp://example.org'], ['webcal://example.org'], ['file:///notes.txt'],
  ['mailto:alex@example.org?subject=notes'], ['//example.org'], ['//example.org:8443/notes'],
])('shows the link when confirming a Markdown file, case %#', async (content, url = content) => {
  const api = fakeApi({ translations: allStrings() });
  const describe = (userTyped) => describeAction(api, 'create_file', { name: 'Notes.md', content }, {
    actions: 'auto', userTyped, files: { flags: { on: true, write: true } },
  });
  const action = await describe('Save my notes');
  expect(action.alwaysAsk).toBe(true);
  expect(action.summary.split('\n').slice(1)).toEqual([url]);
  expect((await describe('Save ' + url)).alwaysAsk).toBe(false);
});

it('asks about the exact path and query in the event link', async () => {
  const api = fakeApi({ translations: allStrings() });
  const action = await describeAction(api, 'create_event', {
    title: 'Meeting', start: '2026-11-03', location: 'https://example.org/Room?id=A',
  }, { actions: 'auto', userTyped: 'https://example.org/room?id=a' });
  expect(action.alwaysAsk).toBe(true);
});

it('treats a contact address as an email address', async () => {
  const api = fakeApi({ translations: allStrings() });
  const email = 'alex.smith@team.example.org';
  const action = await describeAction(api, 'create_contact', { name: 'Alex Smith', email }, {
    actions: 'auto', participants: [email],
  });
  expect(action.alwaysAsk).toBe(false);
});

it.each([
  ['Hello {{note}}', { note: 'Read '.repeat(20) + link }],
  ['https://{{host}}/Notes', { host: 'example.org' }],
])('shows the filled link before inserting a template, case %#', async (body, values) => {
  const api = fakeApi({ translations: allStrings(), handlers: {
    'templates.get': async () => ({ id: 'tpl', name: 'Read', body }),
  } });
  const action = await describeAction(api, 'insert_template', { id: 'tpl', values }, {
    actions: 'auto', chatTemplates: true, chatComposerId: 'C',
  });
  expect(action.alwaysAsk).toBe(true);
  expect(action.summary).toContain(link);
});

it('shows links in the subject and full text when saving a template', async () => {
  const api = fakeApi({ translations: allStrings(), handlers: { 'templates.list': async () => [] } });
  const subject = 'https://example.org/Subject';
  const action = await describeAction(api, 'save_template', {
    name: 'Read', subject, body: 'Read '.repeat(350) + link,
  }, { actions: 'auto', chatTemplates: true });
  expect(action.summary).toContain(subject);
  expect(action.summary).toContain(link);
});

it.each([
  ['Review report.pdf', false],
  ['Check invoice.docx and budget.xlsx', false],
  ['Thanks, I received report.pdf and notes.md.', false],
  ['Attached photo.jpg and archive.tar.gz.', false],
  ['Upgrade to 1.2.3.4', false],
  ['Release v2.0.rc', false],
  ['Use Node.js and Next.js', false],
  ['Müller & Co.KG', false],
  ['Meet Dr.Müller', false],
  ['Max Mustermann, M.Sc.', false],
  ['Done.Please check', false],
  ['notes.md build.sh test.py lib.rs setup.pl doc.ps Main.java archive.zip clip.mov lib.so This.is', false],
  ['notes.md#section', false],
  ['1.2.3.4?version=5', false],
  ['example.invalid', false],
  ['example.xn--unknown', false],
  ['example.ORG', true],
  ['example.kg', true],
  ['example.sc', true],
  ['site.md:8443', true],
  ['site.sh/help', true],
  ['site.zip?download=1', true],
  ['1.2.3.4:443', true],
  ['1.2.3.4/help', true],
  ['https://1.2.3.4', true],
  ['https://example.invalid', true],
  ['www.example.md', true],
  ['//example.zip', true],
  ['alex.smith@example.org', true],
  ['See report.pdf and example.org', true],
])('checks task text for links in automatic mode, case %#', async (title, ask) => {
  const api = fakeApi({ translations: allStrings() });
  const action = await describeAction(api, 'create_task', { title }, { actions: 'auto' });
  expect(action.alwaysAsk).toBe(ask);
});
