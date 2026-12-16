import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { CALENDAR_KEY, createBackground } from '../src/lib/background.js';
import { markerFor } from '../src/lib/calendar-sync.js';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'birthdays', 'manifest.json'), 'utf8'));
const NOW = new Date(2026, 9, 14, 9, 0); // October 14, 2026

const person = (id, name, date, email) => ({
  id, kind: 'individual', addressBookIds: { b: true }, name: { full: name },
  ...(email ? { emails: { e: { address: email } } } : {}),
  anniversaries: { a: { kind: 'birth', date } },
});

async function setup(contacts, { settings = {}, locale = 'en', fail = null, handlers = {} } = {}) {
  const state = { fail };
  const api = fakeApi({
    locale,
    settings,
    translations: manifest.locales,
    handlers: {
      'contacts.list': async () => {
        if (state.fail) throw new Error(state.fail);
        return contacts;
      },
      'notifications.show': async () => 'toast',
      ...handlers,
    },
  });
  const bg = createBackground(api, { now: () => NOW });
  bg.activate();
  await bg.run();
  return { api, bg, state };
}

const section = (api) => api.calls('ui.setSidebarSection').at(-1)?.args[0];
const click = (bg, actionId) => bg.hooks.onAction({ surface: 'sidebar-rows', actionId, context: { place: 'row' } });

describe('sidebar rows', () => {
  it('lists upcoming birthdays soonest first, with Today, Tomorrow or the date at the row end', async () => {
    const { api } = await setup([
      person('1', 'Zoe Later', { month: 10, day: 30 }),
      person('2', 'Ada Today', { year: 1990, month: 10, day: 14 }),
      person('4', 'Tom Tomorrow', { month: 10, day: 15 }),
      person('3', 'Far Away', { month: 3, day: 1 }),
    ]);
    // No address book id: the host lists every address book of the account.
    expect(api.calls('contacts.list')[0].args).toEqual([]);
    const { rows, title } = section(api);
    expect(title).toBe('Upcoming birthdays');
    expect(rows.map((r) => [r.label, r.detail, r.icon])).toEqual([
      ['Ada Today', 'Today', 'cake'], ['Tom Tomorrow', 'Tomorrow', 'cake'], ['Zoe Later', 'Oct 30', 'cake'],
    ]);
    // The full line with the age is the tooltip, without middle dots.
    expect(rows[0].title).toBe('Today, October 14, turns 36\nNo email address saved for Ada Today');
  });

  it('looks as far ahead as the setting says, and redraws when it changes', async () => {
    const { api } = await setup([person('1', 'Zoe', { month: 10, day: 30 })], { settings: { widgetDays: 10 } });
    expect(section(api)).toMatchObject({ rows: [], empty: 'No birthdays coming up.' });
    api.changeSettings({ widgetDays: 30 });
    expect(section(api).rows.map((r) => r.label)).toEqual(['Zoe']);
  });

  it('shows five rows and the rest on request', async () => {
    const many = Array.from({ length: 7 }, (_, i) => person(String(i), `P${i}`, { month: 10, day: 15 + i }));
    const { api, bg } = await setup(many);
    expect(section(api).rows.map((r) => r.label)).toEqual(['P0', 'P1', 'P2', 'P3', 'P4', 'Show all (7)']);
    await click(bg, 'more');
    expect(section(api).rows).toHaveLength(8);
    expect(section(api).rows.at(-1).label).toBe('Show fewer');
    await click(bg, 'more');
    expect(section(api).rows).toHaveLength(6);
  });

  it('speaks the user language, with plural forms for the age', async () => {
    const { api } = await setup([person('1', 'Иван', { year: 2001, month: 10, day: 16 })], { locale: 'ru' });
    const [row] = section(api).rows;
    expect(row.detail).toContain('16 окт');
    expect(row.title).toContain('Послезавтра');
    expect(row.title).toContain('исполняется 25 лет');
  });

  it('opens a greeting from a row with an address and says why a row without one does nothing', async () => {
    const { api, bg } = await setup([
      person('1', 'Ada Mail', { month: 10, day: 14 }, 'ada@example.org'),
      person('2', 'Bo NoMail', { month: 10, day: 15 }),
    ]);
    const [ada, bo] = section(api).rows;
    expect(ada.title).toBe('Today, October 14\nSend Ada Mail a birthday greeting');
    await click(bg, ada.id);
    expect(api.calls('compose.open').map((c) => c.args[0].to)).toEqual([['"Ada Mail" <ada@example.org>']]);
    await click(bg, bo.id);
    expect(api.calls('compose.open')).toHaveLength(1);
    expect(api.calls('toast.info').map((c) => c.args[0])).toEqual(['No email address saved for Bo NoMail']);
  });

  it('says in plain words when contacts cannot be read, and retries from the header', async () => {
    const { api, bg, state } = await setup([person('1', 'Ada', { month: 10, day: 15 })], { fail: 'API call contact.list timed out after 30s' });
    expect(section(api)).toMatchObject({
      rows: [], empty: 'The server took too long to answer. Try again in a moment.',
      actions: [{ id: 'retry', label: 'Try again', icon: 'refresh' }],
    });
    state.fail = null;
    await bg.hooks.onAction({ surface: 'sidebar-rows', actionId: 'retry', context: { place: 'header' } });
    expect(section(api).rows.map((r) => r.label)).toEqual(['Ada']);
  });

  it('keeps the rows it has when a later read fails', async () => {
    const { api, bg, state } = await setup([person('1', 'Ada', { month: 10, day: 15 })]);
    state.fail = 'API call contact.list timed out after 30s';
    await bg.run();
    expect(section(api).rows.map((r) => r.label)).toEqual(['Ada']);
  });
});

describe('uninstall', () => {
  const managed = { id: 'ev1', title: 'Ada’s birthday', description: `x\n\n${markerFor('1')}`, start: '2026-10-15', isAllDay: true };
  const other = { id: 'ev2', title: 'Dentist', description: 'mine', start: '2026-10-15T10:00:00' };

  it('removes the birthday events it put into the calendar', async () => {
    const { api, bg } = await setup([], { handlers: { 'calendar.getEvents': async () => [managed, other], 'calendar.deleteEvent': async () => true } });
    await api.storage.set(CALENDAR_KEY, true);
    await bg.hooks.onUninstall({ reason: 'user' });
    expect(api.calls('calendar.deleteEvent').map((c) => c.args[0])).toEqual(['ev1']);
  });

  it('leaves the calendar alone when it never added events', async () => {
    const { api, bg } = await setup([], { handlers: { 'calendar.getEvents': async () => [managed] } });
    await bg.hooks.onUninstall({ reason: 'user' });
    expect(api.calls('calendar.getEvents')).toHaveLength(0);
    expect(api.calls('calendar.deleteEvent')).toHaveLength(0);
  });
});

describe('settings', () => {
  it('labels every field through the locale tables, with units and the early reminder under the reminders', () => {
    const schema = manifest.settingsSchema;
    for (const [name, field] of Object.entries(schema)) {
      for (const key of [field.label, field.description, field.unit].filter(Boolean)) {
        for (const [locale, table] of Object.entries(manifest.locales)) expect(table[key], `${locale} ${name} ${key}`).toBeTruthy();
      }
      expect(field.label, name).not.toMatch(/…/);
    }
    expect(schema.daysBefore.visibleWhen).toEqual({ notify: true });
    expect(schema.widgetDays.unit).toBe('settings.days');
  });
});
