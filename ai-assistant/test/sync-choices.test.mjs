import { describe, it, expect } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { allStrings } from '../src/lib/i18n.js';
import { consentKey, ensureConsent, loadPrefs, savePrefs, syncChoices } from '../src/lib/assistant.js';
import { createBackground } from '../src/lib/background.js';

const ENDPOINT = { provider: 'openai', origin: 'https://llm.example', baseUrl: 'https://llm.example/v1', model: 'm' };

/** A fakeApi whose storage.set notes which keys went out with { sync: true }. */
function syncingApi({ full = false, handlers = {} } = {}) {
  const api = fakeApi({ translations: allStrings(), handlers: { 'ui.confirm': async () => true, ...handlers } });
  const synced = [];
  const local = api.storage.set;
  api.storage.set = async (key, value, opts) => {
    if (opts?.sync) {
      if (full) throw new Error('Synced plugin storage is full');
      synced.push(key);
    }
    return local(key, value);
  };
  return { api, synced };
}

describe('choices that follow the account to other browsers (#27)', () => {
  it('stores the own-key choice for every browser of the account', async () => {
    const { api, synced } = syncingApi();
    await savePrefs(api, { useOwn: true, own: { provider: 'openai', baseUrl: 'https://llm.example/v1', model: 'qwen' } });
    expect(synced).toEqual(['prefs']);
    expect((await api.storage.get('prefs')).own.model).toBe('qwen');
  });

  it("stores the OK for a service for every browser, so the notice isn't asked again there", async () => {
    const { api, synced } = syncingApi();
    expect(await ensureConsent(api, ENDPOINT)).toBe(true);
    expect(synced).toEqual([consentKey(ENDPOINT)]);
  });

  it('keeps a choice in this browser when the synced space is full', async () => {
    const { api, synced } = syncingApi({ full: true });
    await savePrefs(api, { model: 'x' });
    expect(synced).toEqual([]);
    expect((await api.storage.get('prefs')).model).toBe('x');
  });

  it('falls back to a separate local key when a previously synced key hits the synced quota', async () => {
    const api = fakeApi({ translations: allStrings(), handlers: { 'ui.confirm': async () => true } });
    const syncedKeys = new Set();
    let full = false;
    const localSet = api.storage.set;
    api.storage.set = async (key, value, opts) => {
      // Matches Bulwark host-api-storage.ts: a key marked synced stays subject to the synced quota.
      if (opts?.sync || syncedKeys.has(key)) {
        if (full) throw new Error('Synced plugin storage is full (16 KB per account)');
        syncedKeys.add(key);
      }
      return localSet(key, value);
    };

    await savePrefs(api, { model: 'first' });
    expect(syncedKeys.has('prefs')).toBe(true);

    full = true;
    await savePrefs(api, { model: 'second' });
    expect((await loadPrefs(api)).model).toBe('second');

    // Also works for consent keys when synced storage is full.
    syncedKeys.add(consentKey(ENDPOINT));
    expect(await ensureConsent(api, ENDPOINT)).toBe(true);
    expect(await ensureConsent(api, ENDPOINT)).toBe(true);
    expect(api.calls('ui.confirm')).toHaveLength(1);

    // Once space frees up, syncChoices promotes the local fallback back to synced storage.
    full = false;
    await syncChoices(api);
    expect((await api.storage.get('prefs')).model).toBe('second');
    expect(await api.storage.get('local:prefs')).toBeNull();
    expect(await api.storage.get(consentKey(ENDPOINT))).toBe(true);
    expect(await api.storage.get(`local:${consentKey(ENDPOINT)}`)).toBeNull();
  });

  it('hands choices made before the sync to the account at start, and nothing else', async () => {
    const { api, synced } = syncingApi({ handlers: { 'config.get': async () => ({}) } });
    const set = api.storage.set;
    api.storage.set = (key, value) => set(key, value); // written as an older version would
    await api.storage.set('prefs', { useOwn: true });
    await api.storage.set(consentKey(ENDPOINT), true);
    await api.storage.set('consent:v1:openai:https://old.example', true);
    await api.storage.set('chat:email:e1', { turns: [] });
    api.storage.set = set;
    await createBackground(api, { every: () => {} }).activate();
    expect(synced.sort()).toEqual([consentKey(ENDPOINT), 'prefs'].sort());
  });

  it('does nothing at start when this browser has no choices yet', async () => {
    const { api, synced } = syncingApi();
    await syncChoices(api);
    expect(synced).toEqual([]);
  });
});
