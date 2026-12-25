// The reader notice, the send confirm and the strings, against the built
// bundle and the fake api.
import { beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeApi } from '../../test-utils/fake-api.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const raw = readFileSync(path.join(here, '../manifest.json'), 'utf8');
const manifest = JSON.parse(raw);
const en = manifest.locales.en;
let code;

beforeAll(async () => {
  const out = await build({
    entryPoints: [path.join(here, '../src/index.js')],
    bundle: true, format: 'cjs', platform: 'browser', target: 'es2020', write: false, logLevel: 'silent',
  });
  code = out.outputFiles[0].text;
});

function load() {
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, () => { throw new Error('no imports'); });
  return mod.exports;
}

async function started({ settings = {}, config = { safeDomains: ['example.org'] }, locale = 'en', confirm = false } = {}) {
  let configListener = null;
  const api = fakeApi({
    id: 'external-mail-warning',
    locale,
    translations: manifest.locales,
    settings,
    handlers: {
      'user.getIdentities': async () => [{ email: 'alice@example.org' }],
      'config.get': async () => config,
      'config.onChange': (fn) => { configListener = fn; return () => {}; },
      'ui.confirm': async () => confirm,
    },
  });
  const plugin = load();
  await plugin.activate(api);
  return { api, plugin, changeConfig: (next) => configListener(next) };
}

const from = (email, auth) => ({ email: { id: 'm', from: [{ name: 'Max Weber', email }], ...(auth ? { auth } : {}) } });

describe('the reader notice', () => {
  it('marks mail from outside the safe domains, without repeating the sender', async () => {
    const { plugin } = await started();
    const [notice] = await plugin.hooks.onReaderNotices([], from('max@partner.example.com'));
    expect(notice).toEqual({ id: 'external', tone: 'warning', icon: 'alert-triangle', title: 'Sent from outside your organisation' });
    expect(JSON.stringify(notice)).not.toContain('Max Weber');
  });

  it('leaves safe domains, their subdomains and the user’s own mail alone', async () => {
    const { plugin } = await started({ settings: { safeDomainsCsv: ['partner.example.com'] } });
    expect(await plugin.hooks.onReaderNotices([], from('max@partner.example.com'))).toEqual([]);
    expect(await plugin.hooks.onReaderNotices([], from('ops@eu.example.org'))).toEqual([]);
    expect(await plugin.hooks.onReaderNotices([], from('alice@example.org'))).toEqual([]);
  });

  it('still reads the old comma-separated text of the user’s list', async () => {
    const { plugin } = await started({ settings: { safeDomainsCsv: 'partner.example.com, other.test' } });
    expect(await plugin.hooks.onReaderNotices([], from('max@other.test'))).toEqual([]);
  });

  it('warns about failed sender checks, also for a safe domain', async () => {
    const { plugin } = await started();
    const [notice] = await plugin.hooks.onReaderNotices([], from('service@example.org', { spf: { result: 'fail' }, dmarc: { result: 'fail' } }));
    expect(notice).toMatchObject({
      id: 'unverified', tone: 'danger',
      title: "The sender couldn't be verified",
      text: 'SPF and DMARC failed, so the message may not come from the address it shows.',
    });
  });

  it('warns about failed sender checks for the user’s own address too', async () => {
    const { plugin } = await started();
    expect(await plugin.hooks.onReaderNotices([], from('alice@example.org', { spf: { result: 'fail' } }))).toMatchObject([{ id: 'unverified' }]);
    const two = { email: { id: 'm', from: [{ email: 'alice@example.org' }, { email: 'max@partner.example.com' }] } };
    expect(await plugin.hooks.onReaderNotices([], two)).toMatchObject([{ id: 'external' }]);
  });

  it('follows the administrator’s list when it changes', async () => {
    const { plugin, changeConfig } = await started({ config: { safeDomains: [] } });
    expect(await plugin.hooks.onReaderNotices([], from('max@partner.example.com'))).toHaveLength(1);
    changeConfig({ safeDomains: ['partner.example.com'] });
    expect(await plugin.hooks.onReaderNotices([], from('max@partner.example.com'))).toEqual([]);
  });

  it('marks nobody when no safe domain is known at all', async () => {
    const { plugin } = await started({ config: { safeDomains: [] }, settings: { treatIdentityDomainAsSafe: false } });
    expect(await plugin.hooks.onReaderNotices([], from('max@partner.example.com'))).toEqual([]);
  });

  it('shows nothing while the user turned the notice off', async () => {
    const { plugin } = await started({ settings: { warnOnIncoming: false } });
    expect(await plugin.hooks.onReaderNotices([], from('max@partner.example.com'))).toEqual([]);
  });

  it('is in the user’s language', async () => {
    const { plugin } = await started({ locale: 'de' });
    expect((await plugin.hooks.onReaderNotices([], from('max@partner.example.com')))[0].title).toBe('Von außerhalb Ihrer Organisation gesendet');
  });
});

describe('the send confirm', () => {
  it('lists the outside recipients as items and stops the send on Cancel without a toast', async () => {
    const { api, plugin } = await started();
    const result = await plugin.hooks.onBeforeEmailSend({ to: ['Dana <dana@partner.example.com>', 'bob@example.org'], cc: ['eve@evil.test'], bcc: [], fromEmail: 'alice@example.org' });
    expect(result).toBe(false);
    const [options] = api.calls('ui.confirm')[0].args;
    expect(options).toMatchObject({ title: 'Send outside your organisation?', message: 'These 2 recipients are outside your organisation:', items: ['dana@partner.example.com', 'eve@evil.test'], confirmLabel: 'Send anyway', danger: true });
    expect(api.calls('toast.info')).toHaveLength(0);
  });

  it('lets the send through when the user confirms', async () => {
    const { plugin } = await started({ confirm: true });
    expect(await plugin.hooks.onBeforeEmailSend({ to: ['dana@partner.example.com'], fromEmail: 'alice@example.org' })).toBeUndefined();
  });
});

describe('strings', () => {
  const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  it.each(Object.keys(manifest.locales))('%s has every key with the same placeholders, translated', (locale) => {
    const table = manifest.locales[locale];
    expect(Object.keys(table).sort()).toEqual(Object.keys(en).sort());
    for (const [key, text] of Object.entries(table)) {
      expect(placeholders(text), `${locale} ${key}`).toEqual(placeholders(en[key]));
      if (locale !== 'en') expect(text, `${locale} ${key}`).not.toBe(en[key]);
    }
  });

  it('every key the code uses and every settings label exists', () => {
    const src = readFileSync(path.join(here, '../src/index.js'), 'utf8');
    const used = [...src.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(5);
    expect(used.filter((k) => !(k in en))).toEqual([]);
    for (const field of [...Object.values(manifest.settingsSchema), ...Object.values(manifest.configSchema)]) {
      expect(en[field.label], field.label).toBeTruthy();
      if (field.description) expect(en[field.description], field.description).toBeTruthy();
    }
    // The admin page shows the description as it is, so it is text, not a key.
    expect(manifest.description).toMatch(/ /);
    expect(manifest.description in en).toBe(false);
  });

  it('has the safe domains as lists of domains', () => {
    expect(manifest.settingsSchema.safeDomainsCsv).toMatchObject({ type: 'list', items: 'domain' });
    expect(manifest.configSchema.safeDomains).toMatchObject({ type: 'list', items: 'domain' });
    expect(manifest.permissions).not.toContain('admin:config');
  });
});

describe('a reader that asks before the plugin is ready', () => {
  it('gets the notice once the safe domains are read, not an empty answer', async () => {
    let release;
    const api = fakeApi({
      id: 'external-mail-warning', translations: manifest.locales,
      handlers: {
        'user.getIdentities': () => new Promise((r) => { release = () => r([{ email: 'alice@example.org' }]); }),
        'config.get': async () => ({ safeDomains: ['example.org'] }),
        'config.onChange': () => () => {},
      },
    });
    const plugin = load();
    const starting = plugin.activate(api);
    const asked = plugin.hooks.onReaderNotices([], from('max@partner.example.com'));
    await new Promise((r) => setTimeout(r, 20));
    release();
    await starting;
    expect(await asked).toHaveLength(1);
  });
});
