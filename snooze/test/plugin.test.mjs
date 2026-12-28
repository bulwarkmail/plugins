// The whole plugin as the host runs it: bundled with esbuild into one CommonJS
// file and evaluated with a `require` that knows React, the UI kit and the api.
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as React from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import * as uiKit from '../../test-utils/ui-kit.mjs';
import manifest from '../manifest.json' with { type: 'json' };
import { mailApi } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXTERNAL = ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', '@plugin-host', '@plugin-host/ui'];
const utc = (...args) => Date.UTC(...args);

let code;
beforeAll(async () => {
  const result = await build({
    entryPoints: [path.join(ROOT, 'src/index.js')],
    bundle: true,
    format: 'cjs',
    platform: 'browser',
    target: 'es2020',
    charset: 'utf8',
    jsx: 'automatic',
    external: EXTERNAL,
    write: false,
    logLevel: 'silent',
  });
  code = result.outputFiles[0].text;
});

/** Evaluates the bundle the way the host does. */
function load(api) {
  const module = { exports: {} };
  const modules = { react: React, '@plugin-host': api, '@plugin-host/ui': uiKit };
  const require = (name) => {
    if (!(name in modules)) throw new Error(`the sandbox has no module ${name}`);
    return modules[name];
  };
  new Function('module', 'exports', 'require', code)(module, module.exports, require);
  return module.exports;
}

// What each call needs (the method table of WRITING_PLUGINS.md), for the calls this plugin makes.
const METHOD_PERMISSION = {
  'mailboxes.list': 'email:read',
  'email.get': 'email:read',
  'email.list': 'email:read',
  'email.updateKeywords': 'email:write',
  'email.move': 'email:write',
  'config.get': null,
  'config.onChange': null,
  'ui.setActions': null,
  'ui.openDialog': null,
  'ui.refreshRowBadges': null,
  'toast.success': null,
  'toast.warning': null,
  'toast.error': null,
};
const SURFACE_PERMISSION = {
  'message-row-actions': 'ui:message-list',
  'message-bulk-actions': 'ui:message-list',
  'reader-actions': 'ui:toolbar',
};
const HOOK_PERMISSION = { onEmailListItemRender: 'email:read' };

const dueAt = utc(2026, 11, 21, 7, 0);

function setup({ admin = {}, emails = { m1: { keywords: ['$seen'] } }, dialog = { at: dueAt }, ...options } = {}) {
  const api = mailApi({
    emails,
    translations: manifest.locales,
    handlers: {
      'config.get': async () => admin,
      'ui.openDialog': async () => dialog,
    },
    ...options,
  });
  const plugin = load(api);
  return { api, plugin };
}

const toast = (api, kind) => api.calls(`toast.${kind}`).map((c) => c.args[0]);

describe('what the plugin asks of the host', () => {
  it('stays within its manifest: every call has its permission, and no permission is unused', async () => {
    const { api, plugin } = setup({ emails: { m1: { keywords: ['snooze-20261220t0900'], mailboxIds: ['snz'] }, m2: {} } });
    await plugin.activate(api);
    await plugin.hooks.onAction({ surface: 'message-row-actions', actionId: 'snooze', context: { emailId: 'm2' } });
    await plugin.hooks.onAction({ surface: 'reader-actions', actionId: 'change', context: { emailId: 'm1' } });
    await plugin.hooks.onAction({ surface: 'reader-actions', actionId: 'bring-back', context: { emailId: 'm1' } });
    plugin.hooks.onEmailListItemRender([], { email: { keywords: ['snooze-20261221t0700'] } });

    const needed = new Set(['ui:observe']);
    for (const { method, args } of api.calls()) {
      expect(Object.keys(METHOD_PERMISSION), `${method} is not in the permission table of this test`).toContain(method);
      const permission = METHOD_PERMISSION[method];
      if (permission) needed.add(permission);
      if (method === 'ui.setActions') needed.add(SURFACE_PERMISSION[args[0]]);
    }
    needed.add(HOOK_PERMISSION.onEmailListItemRender);
    expect([...needed].sort()).toEqual([...manifest.permissions].sort());
  });

  it('exports only slots and hooks that exist', () => {
    const { plugin } = setup();
    expect(Object.keys(plugin.slots)).toEqual(['plugin-dialog']);
    expect(Object.keys(plugin.hooks).sort()).toEqual(['onAction', 'onEmailListItemRender']);
    expect(typeof plugin.activate).toBe('function');
  });
});

describe('activate', () => {
  it('declares the actions of the three surfaces', async () => {
    const { api, plugin } = setup();
    await plugin.activate(api);
    const bySurface = Object.fromEntries(api.calls('ui.setActions').map((c) => [c.args[0], c.args[1]]));
    expect(Object.keys(bySurface).sort()).toEqual(['message-bulk-actions', 'message-row-actions', 'reader-actions']);

    const row = bySurface['message-row-actions'];
    expect(row.map((a) => a.id)).toEqual(['snooze', 'change', 'bring-back']);
    expect(row[0]).toMatchObject({ label: 'Snooze…', notKeyword: 'snooze-*', accounts: ['personal'] });
    expect(row[1]).toMatchObject({ label: 'Change snooze…', hasKeyword: 'snooze-*' });
    expect(row[2]).toMatchObject({ label: 'Bring back now', hasKeyword: 'snooze-*' });
    expect(bySurface['reader-actions']).toEqual(row);

    const bulk = bySurface['message-bulk-actions'];
    expect(bulk.map((a) => a.id)).toEqual(['snooze', 'bring-back']);
    expect(bulk.every((a) => !('hasKeyword' in a) && !('notKeyword' in a))).toBe(true);
  });

  it('declares actions the host accepts: ids, labels, at most 8', async () => {
    const { api, plugin } = setup();
    await plugin.activate(api);
    for (const [, actions] of api.calls('ui.setActions').map((c) => c.args)) {
      expect(actions.length).toBeLessThanOrEqual(8);
      for (const a of actions) {
        expect(a.id).toMatch(/^[A-Za-z0-9._-]{1,40}$/);
        expect(a.label.length).toBeGreaterThan(0);
        expect(a.label.length).toBeLessThanOrEqual(60);
      }
    }
  });

  it('filters on the keyword prefix of the admin', async () => {
    const { api, plugin } = setup({ admin: { folder: 'Wiedervorlage', keywordPrefix: 'WV-' } });
    await plugin.activate(api);
    expect(api.calls('ui.setActions')[0].args[1][0].notKeyword).toBe('wv-*');
  });

  it('uses the defaults when the admin has set nothing, or the settings cannot be read', async () => {
    const empty = setup({ admin: {} });
    await empty.plugin.activate(empty.api);
    expect(empty.api.calls('ui.setActions')[0].args[1][0].notKeyword).toBe('snooze-*');

    const broken = setup({ handlers: { 'config.get': async () => { throw new Error('no permission'); } } });
    await broken.plugin.activate(broken.api);
    expect(broken.api.calls('ui.setActions')[0].args[1][0].notKeyword).toBe('snooze-*');
  });

  it('writes the labels again when the language changes', async () => {
    const { api, plugin } = setup();
    await plugin.activate(api);
    api.setLocale('de');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const row = api.calls('ui.setActions').filter((c) => c.args[0] === 'message-row-actions').at(-1).args[1];
    expect(row[0].label).toBe('Zurückstellen…');
    expect(row[2].label).toBe('Jetzt zurückholen');
  });
});

describe('snoozing', () => {
  it('asks when, then snoozes and says until when', async () => {
    const { api, plugin } = setup({ admin: {}, timeZone: 'Europe/Berlin' });
    await plugin.activate(api);
    await plugin.hooks.onAction({ surface: 'message-row-actions', actionId: 'snooze', context: { emailId: 'm1' } });

    const asked = api.calls('ui.openDialog')[0].args[0];
    expect(asked).toMatchObject({ title: 'Snooze', slot: 'plugin-dialog' });
    expect(asked.extraProps).toMatchObject({ count: 1, change: false, current: null, zone: 'Europe/Berlin', morningHour: 8, eveningHour: 18 });
    expect(typeof asked.extraProps.now).toBe('number');

    expect(api.mail.get('m1').keywords).toEqual(['$seen', 'snooze-20261221t0700']);
    expect(api.mail.get('m1').mailboxIds).toEqual(['snz']);
    expect(toast(api, 'success')).toEqual(['Snoozed until Monday, December 21, 2026 at 8:00 AM']);
    expect(api.calls('ui.refreshRowBadges')).toHaveLength(1);
  });

  it('does nothing when the dialog is closed', async () => {
    const { api, plugin } = setup({ dialog: null });
    await plugin.activate(api);
    await plugin.hooks.onAction({ surface: 'message-row-actions', actionId: 'snooze', context: { emailId: 'm1' } });
    expect(api.calls('email.updateKeywords')).toHaveLength(0);
    expect(api.calls('email.move')).toHaveLength(0);
    expect(api.calls('toast.success')).toHaveLength(0);
  });

  it('snoozes a whole selection with one dialog', async () => {
    const { api, plugin } = setup({ emails: { m1: {}, m2: {}, m3: {} } });
    await plugin.activate(api);
    await plugin.hooks.onAction({ surface: 'message-bulk-actions', actionId: 'snooze', context: { emailIds: ['m1', 'm2', 'm3'] } });
    expect(api.calls('ui.openDialog')).toHaveLength(1);
    expect(api.calls('ui.openDialog')[0].args[0].extraProps.count).toBe(3);
    for (const id of ['m1', 'm2', 'm3']) expect(api.mail.get(id).mailboxIds).toEqual(['snz']);
  });

  it('uses the folder and the prefix of the admin', async () => {
    const { api, plugin } = setup({
      admin: { folder: 'Wiedervorlage', keywordPrefix: 'wv-' },
      mailboxes: [{ id: 'inbox', name: 'Inbox', role: 'inbox', parentId: null }, { id: 'wv', name: 'Wiedervorlage', role: null, parentId: null }],
    });
    await plugin.activate(api);
    await plugin.hooks.onAction({ surface: 'reader-actions', actionId: 'snooze', context: { emailId: 'm1' } });
    expect(api.mail.get('m1').mailboxIds).toEqual(['wv']);
    expect(api.mail.get('m1').keywords).toEqual(['$seen', 'wv-20261221t0700']);
  });

  it('tells the user which folder is missing', async () => {
    const { api, plugin } = setup({
      admin: { folder: 'Wiedervorlage' },
      mailboxes: [{ id: 'inbox', name: 'Inbox', role: 'inbox', parentId: null }],
    });
    await plugin.activate(api);
    await plugin.hooks.onAction({ surface: 'reader-actions', actionId: 'snooze', context: { emailId: 'm1' } });
    expect(toast(api, 'error')).toEqual(['The folder “Wiedervorlage” does not exist. Ask your administrator to create it.']);
    expect(api.calls('email.updateKeywords')).toHaveLength(0);
  });

  describe('when the settings of the admin can not be read', () => {
    const mailboxes = [{ id: 'inbox', name: 'Inbox', role: 'inbox', parentId: null }, { id: 'snz', name: 'Snooze', role: null, parentId: null }];
    const snooze = (plugin) => plugin.hooks.onAction({ surface: 'reader-actions', actionId: 'snooze', context: { emailId: 'm1' } });
    /** `answers`: what each read gives; an Error fails it, the last one stays. */
    function withAnswers(answers) {
      const left = [...answers];
      return setup({ mailboxes, handlers: {
        'config.get': async () => {
          const answer = left.length > 1 ? left.shift() : left[0];
          if (answer instanceof Error) throw answer;
          return answer;
        },
        'ui.openDialog': async () => ({ at: dueAt }),
      } });
    }
    const down = new Error('no network');

    it('reads them again at the click', async () => {
      const { api, plugin } = withAnswers([down, { keywordPrefix: 'wv-' }]);
      await plugin.activate(api);
      await snooze(plugin);
      expect(api.mail.get('m1').keywords).toEqual(['$seen', 'wv-20261221t0700']);
      expect(api.calls('ui.setActions').at(-1).args[1][0].label).toBe('Snooze…');
      expect(api.calls('ui.setActions').filter((c) => c.args[0] === 'reader-actions').at(-1).args[1][0].notKeyword).toBe('wv-*');
    });

    it('uses the last ones read, and changes nothing without any', async () => {
      for (const later of [down, {}]) {
        const { api, plugin } = withAnswers([{ keywordPrefix: 'wv-' }, later]);
        await plugin.activate(api);
        await snooze(plugin);
        expect(api.mail.get('m1').keywords).toEqual(['$seen', 'wv-20261221t0700']);
      }
      const { api, plugin } = withAnswers([down]);
      await plugin.activate(api);
      await snooze(plugin);
      expect(toast(api, 'error')).toEqual([manifest.locales.en['toast.noSettings']]);
      expect(api.calls('email.updateKeywords')).toHaveLength(0);
    });
  });

  it('follows the admin settings while it runs', async () => {
    const { api, plugin } = setup();
    await plugin.activate(api);
    api.changeConfig({ keywordPrefix: 'wv-' });
    expect(plugin.hooks.onEmailListItemRender([], { email: { keywords: ['wv-20261221t0700'] } })).toHaveLength(1);
  });

  it('says how many worked when some did not', async () => {
    const { api, plugin } = setup({ emails: { m1: {}, m3: {} } });
    await plugin.activate(api);
    await plugin.hooks.onAction({ surface: 'message-bulk-actions', actionId: 'snooze', context: { emailIds: ['m1', 'gone', 'm3'] } });
    expect(toast(api, 'warning')).toEqual(['2 of 3 done, 1 failed']);
  });

  it('says so when nothing worked', async () => {
    const { api, plugin } = setup({ emails: {} });
    await plugin.activate(api);
    await plugin.hooks.onAction({ surface: 'message-row-actions', actionId: 'snooze', context: { emailId: 'gone' } });
    expect(toast(api, 'error')).toEqual(['Snooze did not work']);
  });

  it('passes the account of the message on', async () => {
    const { api, plugin } = setup();
    await plugin.activate(api);
    await plugin.hooks.onAction({ surface: 'message-row-actions', actionId: 'snooze', context: { emailId: 'm1', accountId: 'acc-1' } });
    expect(api.calls('email.move')[0].args[2]).toBe('acc-1');
  });

  it('uses the time zone of the setting, else the one of the user in Bulwark', async () => {
    const own = setup({ settings: { timeZone: 'Asia/Tokyo' }, timeZone: 'America/New_York' });
    await own.plugin.activate(own.api);
    await own.plugin.hooks.onAction({ actionId: 'snooze', context: { emailId: 'm1' } });
    expect(own.api.calls('ui.openDialog')[0].args[0].extraProps.zone).toBe('Asia/Tokyo');

    const host = setup({ timeZone: 'America/New_York' });
    await host.plugin.activate(host.api);
    await host.plugin.hooks.onAction({ actionId: 'snooze', context: { emailId: 'm1' } });
    expect(host.api.calls('ui.openDialog')[0].args[0].extraProps.zone).toBe('America/New_York');
  });

  it('tells the dialog when the zone of the setting is not a zone, and uses the zone of the user in Bulwark', async () => {
    const bad = setup({ settings: { timeZone: 'Mars/Olympus' }, timeZone: 'America/New_York' });
    await bad.plugin.activate(bad.api);
    await bad.plugin.hooks.onAction({ actionId: 'snooze', context: { emailId: 'm1' } });
    expect(bad.api.calls('ui.openDialog')[0].args[0].extraProps).toMatchObject({ zone: 'America/New_York', badZone: 'Mars/Olympus' });

    for (const settings of [{ timeZone: 'Asia/Tokyo' }, { timeZone: '' }, {}]) {
      const fine = setup({ settings, timeZone: 'America/New_York' });
      await fine.plugin.activate(fine.api);
      await fine.plugin.hooks.onAction({ actionId: 'snooze', context: { emailId: 'm1' } });
      expect(fine.api.calls('ui.openDialog')[0].args[0].extraProps.badZone, JSON.stringify(settings)).toBe('');
    }
  });

  it('hands the hours of the settings to the dialog', async () => {
    const { api, plugin } = setup({ settings: { morningHour: 7, eveningHour: 19 } });
    await plugin.activate(api);
    await plugin.hooks.onAction({ actionId: 'snooze', context: { emailId: 'm1' } });
    expect(api.calls('ui.openDialog')[0].args[0].extraProps).toMatchObject({ morningHour: 7, eveningHour: 19 });
  });
});

describe('changing a snooze', () => {
  it('starts the dialog at the time it is snoozed to, and leaves the message where it is', async () => {
    const { api, plugin } = setup({ emails: { m1: { keywords: ['snooze-20261220t0900'], mailboxIds: ['snz'] } } });
    await plugin.activate(api);
    await plugin.hooks.onAction({ surface: 'reader-actions', actionId: 'change', context: { emailId: 'm1' } });
    const asked = api.calls('ui.openDialog')[0].args[0];
    expect(asked.title).toBe('Change snooze');
    expect(asked.extraProps).toMatchObject({ change: true, current: utc(2026, 11, 20, 9, 0) });
    expect(api.mail.get('m1').keywords).toEqual(['snooze-20261221t0700']);
    expect(api.calls('email.move')).toHaveLength(0);
  });
});

describe('bringing back', () => {
  it('moves the message to the Inbox now, without a dialog', async () => {
    const { api, plugin } = setup({ emails: { m1: { keywords: ['$seen', 'snooze-20261221t0700'], mailboxIds: ['snz'] } } });
    await plugin.activate(api);
    await plugin.hooks.onAction({ surface: 'reader-actions', actionId: 'bring-back', context: { emailId: 'm1' } });
    expect(api.calls('ui.openDialog')).toHaveLength(0);
    expect(api.mail.get('m1')).toMatchObject({ keywords: [], mailboxIds: ['inbox'] });
    expect(toast(api, 'success')).toEqual(['Back in your inbox']);
  });
});

describe('other clicks', () => {
  it('ignores an action that is not its own, and a click without a message', async () => {
    const { api, plugin } = setup();
    await plugin.activate(api);
    await plugin.hooks.onAction({ actionId: 'something-else', context: { emailId: 'm1' } });
    await plugin.hooks.onAction({ actionId: 'snooze', context: {} });
    expect(api.calls('ui.openDialog')).toHaveLength(0);
  });
});

describe('the badge', () => {
  const berlin = (options) => setup({ timeZone: 'Europe/Berlin', ...options });

  it('shows when a snoozed message comes back, and keeps the other badges', async () => {
    const { api, plugin } = berlin();
    await plugin.activate(api);
    const other = { key: 'x', label: 'X' };
    const badges = plugin.hooks.onEmailListItemRender([other], { email: { keywords: ['$seen', 'snooze-20261221t0700'] } });
    expect(badges).toHaveLength(2);
    expect(badges[0]).toBe(other);
    expect(badges[1]).toMatchObject({ key: 'snooze', icon: 'alarm-snooze' });
    expect(badges[1].label).toMatch(/Mon, Dec 21, 8:00/);
    expect(badges[1].title).toBe('Snoozed until Monday, December 21, 2026 at 8:00 AM');
    expect(badges[1].label.length).toBeLessThanOrEqual(32);
  });

  it('shows nothing on a message that is not snoozed', async () => {
    const { api, plugin } = berlin();
    await plugin.activate(api);
    expect(plugin.hooks.onEmailListItemRender([], { email: { keywords: ['$seen'] } })).toBeUndefined();
    expect(plugin.hooks.onEmailListItemRender([], { email: {} })).toBeUndefined();
  });

  it('follows the prefix of the admin', async () => {
    const custom = berlin({ admin: { keywordPrefix: 'wv-' } });
    await custom.plugin.activate(custom.api);
    expect(custom.plugin.hooks.onEmailListItemRender([], { email: { keywords: ['wv-20261221t0700'] } })).toHaveLength(1);
    expect(custom.plugin.hooks.onEmailListItemRender([], { email: { keywords: ['snooze-20261221t0700'] } })).toBeUndefined();
  });

  it('writes the time by the clock the user chose, also after a change', async () => {
    const { api, plugin } = berlin({ timeFormat: '24h' });
    await plugin.activate(api);
    const badge = () => plugin.hooks.onEmailListItemRender([], { email: { keywords: ['snooze-20261221t1700'] } })[0];
    expect(badge().label).toMatch(/18:00$/);
    api.setLocale('en', { timeFormat: '12h' });
    expect(badge().label).toMatch(/6:00\sPM$/);
    expect(api.calls('ui.refreshRowBadges')).toHaveLength(1);
  });

  it('writes the time in the language of the user', async () => {
    const { api, plugin } = setup({ locale: 'de', dateLocale: 'de', timeZone: 'Europe/Berlin' });
    await plugin.activate(api);
    const [badge] = plugin.hooks.onEmailListItemRender([], { email: { keywords: ['snooze-20261221t0700'] } });
    expect(badge.label).toMatch(/Mo\./);
    expect(badge.title).toBe('Zurückgestellt bis Montag, 21. Dezember 2026 um 08:00');
  });
});
