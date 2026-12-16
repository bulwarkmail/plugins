import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { loadPlugin } from '../../test-utils/bundle.mjs';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'gravatar', 'manifest.json'), 'utf8'));

afterEach(() => vi.useRealTimers());

async function setup(settings = { defaultStyle: 'mp' }) {
  const api = fakeApi({ settings, translations: manifest.locales, handlers: { 'http.fetch': async () => ({ ok: true }) } });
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

  it('writes the remembered addresses once for a burst of lookups', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { api, plugin } = await setup();
    const writes = vi.spyOn(api.storage, 'set');
    for (const email of ['a@x.org', 'b@x.org', 'c@x.org']) await plugin.hooks.onAvatarResolve(null, { email });
    expect(writes).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2100);
    expect(writes).toHaveBeenCalledOnce();
    expect(Object.keys(api.storageSnapshot()['cache.v1'])).toEqual(['a@x.org', 'b@x.org', 'c@x.org']);
  });

  it('names its options in the user\'s language instead of codes', () => {
    const { rating, defaultStyle, size } = manifest.settingsSchema;
    expect(rating.options.find((o) => o.value === 'g').label).toBe('rating.g');
    expect(manifest.locales.de[defaultStyle.options.find((o) => o.value === '404').label]).toBe('Die Initialen der App');
    expect(size.unit).toBe('px');
    for (const [locale, table] of Object.entries(manifest.locales)) {
      for (const o of [...rating.options, ...defaultStyle.options]) expect(table[o.label], `${locale} ${o.label}`).toBeTruthy();
    }
    expect(manifest.minAppVersion).toBe('1.24.0');
  });
});
