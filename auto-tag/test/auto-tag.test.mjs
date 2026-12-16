import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import * as plugin from '../src/index.js';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'auto-tag', 'manifest.json'), 'utf8'));

async function setup({ settings = {}, headers = {}, locale = 'en' } = {}) {
  const api = fakeApi({
    settings,
    locale,
    translations: manifest.locales,
    handlers: { 'email.getHeaders': async () => headers },
  });
  await plugin.activate(api);
  return api;
}

const mail = (extra) => ({ id: 'm1', accountId: 'a', from: [{ name: 'Shop', email: 'news@shop.example' }], subject: 'Our winter sale', ...extra });
const tagged = (api) => api.calls('email.setKeyword').map((c) => c.args.slice(0, 2));

describe('auto tag', () => {
  it('adds its tags to the app, named in the user\'s language', async () => {
    const api = await setup({ locale: 'de' });
    expect(api.calls('keywords.add')[0].args[0]).toEqual([
      { id: 'github', label: 'GitHub' }, { id: 'invoice', label: 'Rechnung' }, { id: 'newsletter', label: 'Newsletter' },
    ]);
  });

  it('tags a newsletter by its List-Unsubscribe header, read with getHeaders', async () => {
    const api = await setup({ headers: { 'List-Unsubscribe': ['<https://shop.example/u>'] } });
    await plugin.hooks.onNewEmailReceived(mail());
    expect(api.calls('email.getHeaders')[0].args).toEqual(['m1', ['List-Unsubscribe'], 'a']);
    expect(tagged(api)).toEqual([['m1', '$label:newsletter']]);
  });

  it('reads no headers when a quick rule already decided', async () => {
    const api = await setup();
    await plugin.hooks.onNewEmailReceived(mail({ subject: 'Your invoice 2026-10' }));
    expect(api.calls('email.getHeaders')).toHaveLength(0);
    expect(tagged(api)).toEqual([['m1', '$label:invoice']]);
  });

  it('no longer takes every no-reply sender for a newsletter', async () => {
    const api = await setup();
    await plugin.hooks.onNewEmailReceived(mail({ from: [{ email: 'no-reply@bank.example' }], subject: 'Your statement is ready' }));
    expect(tagged(api)).toEqual([]);
  });

  it('tags GitHub notifications and leaves out rules the user turned off', async () => {
    const api = await setup({ settings: { tagNewsletter: false } });
    await plugin.hooks.onNewEmailReceived(mail({ from: [{ email: 'notifications@github.com' }] }));
    await plugin.hooks.onNewEmailReceived(mail({ id: 'm2', subject: 'Weekly digest' }));
    expect(tagged(api)).toEqual([['m1', '$label:github']]);
    expect(api.calls('email.getHeaders')).toHaveLength(0);
  });

  it('removes the tags it added when it is uninstalled', async () => {
    const api = await setup();
    await plugin.hooks.onUninstall({ reason: 'user' });
    expect(api.calls('keywords.remove')[0].args[0]).toEqual(['github', 'invoice', 'newsletter']);
  });

  it('translates its settings and needs the release with getHeaders', () => {
    for (const field of Object.values(manifest.settingsSchema)) {
      for (const [locale, table] of Object.entries(manifest.locales)) {
        expect(table[field.label], `${locale} ${field.label}`).toBeTruthy();
        expect(table[field.description], `${locale} ${field.description}`).toBeTruthy();
      }
    }
    expect(manifest.minAppVersion).toBe('1.24.0');
  });
});
