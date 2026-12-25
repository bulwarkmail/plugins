import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { loadPlugin } from '../../test-utils/bundle.mjs';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'libravatar', 'manifest.json'), 'utf8'));

async function setup(settings = { defaultStyle: 'mm' }, fetch = async () => ({ ok: true, status: 200 })) {
  const api = fakeApi({ settings, translations: manifest.locales, handlers: { 'http.fetch': fetch } });
  const plugin = await loadPlugin('libravatar', api);
  await plugin.activate(api);
  return { api, plugin };
}

describe('libravatar', () => {
  it('builds the picture address on the Libravatar CDN with the user\'s size and fallback', async () => {
    const { plugin } = await setup({ size: 64, defaultStyle: 'retro' });
    expect(await plugin.hooks.onAvatarResolve(null, { email: 'ada@example.org' }))
      .toMatch(/^https:\/\/seccdn\.libravatar\.org\/avatar\/[0-9a-f]{64}\?s=64&d=retro$/);
  });

  it('applies a new fallback at once, without a reload', async () => {
    const { api, plugin } = await setup({ size: 64, defaultStyle: 'retro' });
    await plugin.hooks.onAvatarResolve(null, { email: 'ada@example.org' });
    api.changeSettings({ defaultStyle: 'robohash' });
    expect(await plugin.hooks.onAvatarResolve(null, { email: 'ada@example.org' })).toContain('d=robohash');
  });

  it('keeps no addresses in plugin storage and removes those of earlier versions', async () => {
    const { api, plugin } = await setup();
    await api.storage.set('cache.v1', { 'a@x.org': { url: null, expires: Date.now() + 1e6 } });
    await plugin.activate(api);
    expect(api.storageSnapshot()).toEqual({});
  });

  it('remembers "no picture" only when Libravatar said so', async () => {
    const answers = [new Error('offline'), { ok: false, status: 503 }, { ok: false, status: 404 }, { ok: true, status: 200 }];
    const { api, plugin } = await setup({ defaultStyle: '404' }, async () => {
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return answer;
    });
    const ask = () => plugin.hooks.onAvatarResolve(null, { email: 'ada@example.org' });
    // An error tells the webmail that nobody knows yet.
    await expect(ask()).rejects.toThrow('Libravatar did not answer');
    await expect(ask()).rejects.toThrow('Libravatar did not answer');
    expect(await ask()).toBeUndefined();
    expect(await ask()).toBeUndefined();
    expect(api.calls('http.fetch')).toHaveLength(3);
  });

  it('names its options in every language, the silhouette as Gravatar\'s', () => {
    const { defaultStyle } = manifest.settingsSchema;
    expect(defaultStyle.options.find((o) => o.value === 'mm').label).toBe('style.mp');
    for (const [locale, table] of Object.entries(manifest.locales)) {
      for (const o of defaultStyle.options) expect(table[o.label], `${locale} ${o.label}`).toBeTruthy();
    }
  });
});
