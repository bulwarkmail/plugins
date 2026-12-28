import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { loadPlugin } from '../../test-utils/bundle.mjs';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'gravatar', 'manifest.json'), 'utf8'));

async function setup(settings = { defaultStyle: 'mp' }, fetch = async () => ({ ok: true, status: 200 })) {
  const api = fakeApi({ settings, translations: manifest.locales, handlers: { 'http.fetch': fetch } });
  const plugin = await loadPlugin('gravatar', api);
  await plugin.activate(api);
  return { api, plugin };
}

describe('gravatar', () => {
  it('builds the picture address with the size and fallback the user set', async () => {
    const { plugin } = await setup({ size: 96, defaultStyle: 'identicon', rating: 'pg' });
    const url = await plugin.hooks.onAvatarResolve(null, { email: 'Ada@Example.org' });
    expect(url).toMatch(/^https:\/\/gravatar\.com\/avatar\/[0-9a-f]{64}\?s=96&r=pg&d=identicon$/);
  });

  it('applies a new size at once, without a reload, instead of the remembered address', async () => {
    const { api, plugin } = await setup({ size: 96, defaultStyle: 'mp' });
    expect(await plugin.hooks.onAvatarResolve(null, { email: 'ada@example.org' })).toContain('s=96');
    api.changeSettings({ size: 200 });
    expect(await plugin.hooks.onAvatarResolve(null, { email: 'ada@example.org' })).toContain('s=200');
  });

  it('keeps no addresses in plugin storage and removes those of earlier versions', async () => {
    const { api, plugin } = await setup();
    await api.storage.set('cache.v1', { 'a@x.org': { url: null, expires: Date.now() + 1e6 } });
    await plugin.activate(api);
    expect(api.storageSnapshot()).toEqual({});
  });

  it('remembers "no picture" only when Gravatar said so', async () => {
    const answers = [new Error('offline'), { ok: false, status: 503 }, { ok: false, status: 404 }, { ok: true, status: 200 }];
    const { api, plugin } = await setup({ defaultStyle: '404' }, async () => {
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return answer;
    });
    const ask = () => plugin.hooks.onAvatarResolve(null, { email: 'ada@example.org' });
    // An error tells the webmail that nobody knows yet.
    await expect(ask()).rejects.toThrow('Gravatar did not answer');
    await expect(ask()).rejects.toThrow('Gravatar did not answer');
    expect(await ask()).toBeUndefined();
    expect(await ask()).toBeUndefined();
    expect(api.calls('http.fetch')).toHaveLength(3);
  });

  it('names its options in the user\'s language instead of codes', () => {
    const { rating, defaultStyle, size } = manifest.settingsSchema;
    expect(rating.options.find((o) => o.value === 'g').label).toBe('rating.g');
    expect(manifest.locales.de[defaultStyle.options.find((o) => o.value === '404').label]).toBe('Die Initialen der App');
    expect(size.unit).toBe('px');
    for (const [locale, table] of Object.entries(manifest.locales)) {
      for (const o of [...rating.options, ...defaultStyle.options]) expect(table[o.label], `${locale} ${o.label}`).toBeTruthy();
    }
    expect(manifest.minAppVersion).toBe('1.26.0');
  });
});
