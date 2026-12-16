import { describe, it, expect } from 'vitest';
import { fakeApi, proxyResponse } from './fake-api.mjs';

describe('fakeApi', () => {
  it('records calls on any namespace and answers with handlers', async () => {
    const api = fakeApi({ handlers: { 'proxy.fetch': async () => proxyResponse('hi') } });

    const res = await api.proxy.fetch('cloud', 'https://a.example', {});
    api.ui.setActions('message-row-actions', []);

    expect(res).toEqual({ status: 200, ok: true, headers: {}, body: 'hi' });
    expect(api.calls().map((c) => c.method)).toEqual(['proxy.fetch', 'ui.setActions']);
  });

  it('keeps storage, settings and translations working', async () => {
    const api = fakeApi({ settings: { a: 1 }, locale: 'de-CH', translations: { de: { hello: 'Hallo {name}' }, en: { bye: 'Bye' } } });
    await api.storage.set('k', { v: 1 });

    expect(await api.storage.get('k')).toEqual({ v: 1 });
    expect(api.i18n.t('hello', { name: 'Ada' })).toBe('Hallo Ada');
    expect(api.i18n.t('bye')).toBe('Bye');
    let seen = null;
    api.plugin.onSettingsChange((s) => { seen = s; });
    api.changeSettings({ a: 2 });
    expect(seen).toEqual({ a: 2 });
  });

  it('tells storage listeners about changes, not about writes of the same value', async () => {
    const api = fakeApi();
    const byKey = [];
    const byPrefix = [];
    const all = [];
    api.storage.onChange('a', (c) => byKey.push(c));
    api.storage.onChange({ prefix: 'n:' }, (c) => byPrefix.push(c.key));
    const off = api.storage.onChange((c) => all.push(c.key));

    await api.storage.set('a', 1);
    await api.storage.set('a', 1);
    await api.storage.set('n:1', true);
    off();
    await api.storage.remove('a');
    await api.storage.remove('missing');

    expect(byKey).toEqual([{ key: 'a', value: 1, removed: false }, { key: 'a', value: null, removed: true }]);
    expect(byPrefix).toEqual(['n:1']);
    expect(all).toEqual(['a', 'n:1']);
  });

  it('hands config changes to config.onChange and answers config.get with them', async () => {
    const api = fakeApi();
    const seen = [];
    api.config.onChange((c) => seen.push(c));
    api.changeConfig({ threshold: 7 });
    expect(seen).toEqual([{ threshold: 7 }]);
    expect(await api.config.get()).toEqual({ threshold: 7 });
    expect(await api.admin.getConfig('threshold')).toBe(7);
  });
});
