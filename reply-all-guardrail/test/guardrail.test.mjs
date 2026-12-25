import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import * as plugin from '../src/index.js';
import { headerValue, parseAddresses } from '../src/index.js';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'reply-all-guardrail', 'manifest.json'), 'utf8'));
const person = (name, email) => ({ name, email });

const original = {
  headers: { 'Message-ID': '<m1@example.org>' },
  from: [person('Bob', 'bob@example.org')],
  to: [person('Alice', 'alice@example.org'), person('Carol', 'carol@example.org')],
  cc: [person('Dan', 'dan@example.org'), person('Eve', 'eve@example.org'), person('Fay', 'fay@example.org')],
};

async function setup({ settings = { threshold: 5 }, confirm = async () => true, locale = 'en', config } = {}) {
  const api = fakeApi({
    settings,
    locale,
    translations: manifest.locales,
    handlers: {
      'ui.confirm': confirm,
      'user.getIdentities': async () => [{ email: 'Alice@Example.org' }],
    },
  });
  if (config) api.changeConfig(config);
  await plugin.activate(api);
  return api;
}

describe('reply all', () => {
  it('lists the recipients in the host confirm, without the user, and says how many people', async () => {
    const api = await setup();
    expect(await plugin.hooks.onBeforeReplyAll({ originalEmail: original })).toBeUndefined();
    const [opts] = api.calls('ui.confirm')[0].args;
    expect(opts.title).toBe('Reply to all 5 people?');
    expect(opts.items).toEqual(['Bob <bob@example.org>', 'Carol <carol@example.org>', 'Dan <dan@example.org>', 'Eve <eve@example.org>', 'Fay <fay@example.org>']);
    // The body doesn't repeat the title or the list, and Reply all is no red "danger" button.
    expect(opts.message).not.toMatch(/\[|5/);
    expect(opts.danger).toBeUndefined();
    expect(opts.confirmLabel).toBe('Reply all');
  });

  it('cancels quietly, without a toast', async () => {
    const api = await setup({ confirm: async () => false });
    expect(await plugin.hooks.onBeforeReplyAll({ originalEmail: original })).toBe(false);
    expect(api.calls().filter((c) => c.method.startsWith('toast.'))).toEqual([]);
  });

  it('counts the user when they want to be counted', async () => {
    const api = await setup({ settings: { threshold: 6, excludeSelf: false } });
    await plugin.hooks.onBeforeReplyAll({ originalEmail: original });
    expect(api.calls('ui.confirm')[0].args[0].title).toBe('Reply to all 6 people?');
  });

  it('does not ask again at send time for the reply-all the user confirmed', async () => {
    const api = await setup();
    await plugin.hooks.onBeforeReplyAll({ originalEmail: original });
    const reply = {
      inReplyTo: '<m1@example.org>', fromEmail: 'alice@example.org',
      to: ['Bob <bob@example.org>'], cc: ['carol@example.org', 'dan@example.org', 'eve@example.org', 'fay@example.org'],
    };
    expect(await plugin.hooks.onBeforeEmailSend(reply)).toBeUndefined();
    expect(api.calls('ui.confirm')).toHaveLength(1);
  });

  it('lists the Reply-To address in place of the sender, and does not ask again when sending', async () => {
    const api = await setup();
    const toList = { ...original, headers: { ...original.headers, 'Reply-To': 'All staff <all-staff@example.org>' } };
    await plugin.hooks.onBeforeReplyAll({ originalEmail: toList });
    expect(api.calls('ui.confirm')[0].args[0].items).toEqual(['All staff <all-staff@example.org>', 'Carol <carol@example.org>', 'Dan <dan@example.org>', 'Eve <eve@example.org>', 'Fay <fay@example.org>']);
    await plugin.hooks.onBeforeEmailSend({
      inReplyTo: '<m1@example.org>', fromEmail: 'alice@example.org',
      to: ['all-staff@example.org'], cc: ['carol@example.org', 'dan@example.org', 'eve@example.org', 'fay@example.org'],
    });
    expect(api.calls('ui.confirm')).toHaveLength(1);
  });

  it('leaves out the user\'s own Reply-To on a message they sent', async () => {
    const api = await setup({ settings: { threshold: 1 } });
    await plugin.hooks.onBeforeReplyAll({ originalEmail: { headers: { 'Reply-To': 'alice+team@example.org' }, from: [person('Alice', 'alice@example.org')], to: [person('Bob', 'bob@example.org')], cc: [] } });
    expect(api.calls('ui.confirm')[0].args[0].items).toEqual(['Bob <bob@example.org>']);
  });

  it('reads names with commas, groups, comments and folded lines in an address header', () => {
    expect(parseAddresses('"Doe, Jane \\"JD\\"" <jane@example.org>,\r\n bob@example.org (Bob, at work), Team: a@example.org, <b@example.org>;')).toEqual([
      { name: 'Doe, Jane "JD"', email: 'jane@example.org' },
      { name: '', email: 'bob@example.org' },
      { name: '', email: 'a@example.org' },
      { name: '', email: 'b@example.org' },
    ]);
    expect(parseAddresses('=?utf-8?Q?J=C3=B6rg?= <joerg@example.org>')).toEqual([{ name: '', email: 'joerg@example.org' }]);
    expect(parseAddresses('')).toEqual([]);
  });

  it('reads the Message-ID from the read view\'s header map', () => {
    expect(headerValue({ headers: { 'message-id': ['<a@b>'] } }, 'Message-ID')).toBe('<a@b>');
    expect(headerValue({ headers: { 'Message-ID': '<c@d>' } }, 'Message-ID')).toBe('<c@d>');
    expect(headerValue({ headers: [{ name: 'Message-ID', value: '<e@f>' }] }, 'Message-ID')).toBe('<e@f>');
  });
});

describe('send', () => {
  const email = { fromEmail: 'alice@example.org', to: ['a@x.org', 'b@x.org', 'c@x.org'], cc: ['d@x.org'], bcc: ['e@x.org', 'alice@example.org'] };

  it('asks before a message to many people, in the user\'s language', async () => {
    const api = await setup({ locale: 'de' });
    expect(await plugin.hooks.onBeforeEmailSend(email)).toBeUndefined();
    const [opts] = api.calls('ui.confirm')[0].args;
    expect(opts.title).toBe('An 5 Personen senden?');
    expect(opts.items).toEqual(['a@x.org', 'b@x.org', 'c@x.org', 'd@x.org', 'e@x.org']);
    expect(opts.confirmLabel).toBe('Senden');
  });

  it('follows the organisation threshold, also when the admin changes it', async () => {
    const api = await setup({ settings: { threshold: 10 }, config: { forceThreshold: 3 } });
    await plugin.hooks.onBeforeEmailSend(email);
    expect(api.calls('ui.confirm')).toHaveLength(1);
    api.changeConfig({ forceThreshold: 0 });
    await plugin.hooks.onBeforeEmailSend(email);
    expect(api.calls('ui.confirm')).toHaveLength(1);
  });

  it('stays out of the way when send-time questions are off', async () => {
    const api = await setup({ settings: { threshold: 1, warnOnSend: false } });
    expect(await plugin.hooks.onBeforeEmailSend(email)).toBeUndefined();
    expect(api.calls('ui.confirm')).toHaveLength(0);
  });
});

describe('manifest', () => {
  it('translates every setting and reads the organisation setting without the admin permission', () => {
    for (const field of [...Object.values(manifest.settingsSchema), ...Object.values(manifest.configSchema)]) {
      for (const [locale, table] of Object.entries(manifest.locales)) {
        for (const key of [field.label, field.description, field.unit].filter(Boolean)) expect(table[key], `${locale} ${key}`).toBeTruthy();
      }
    }
    expect(manifest.permissions).not.toContain('admin:config');
    expect(manifest.minAppVersion).toBe('1.24.0');
  });
});
