import { describe, it, expect } from 'vitest';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import { connectPersonal, resolveConnection } from '../src/lib/connection.js';

const refused = (code, status = 404) => ({ status, ok: false, headers: {}, body: '', proxyError: code });

describe('resolveConnection', () => {
  it('uses the admin token when the administrator set one up', async () => {
    const api = fakeApi({
      handlers: {
        'config.get': async () => ({ serverUrl: 'https://dms.example.com/paperless/' }),
        'proxy.fetch': () => proxyResponse('{}'),
      },
    });
    expect(await resolveConnection(api)).toEqual({ state: 'connected', mode: 'shared', base: 'https://dms.example.com/paperless', credentialId: 'shared' });
    expect(api.calls('proxy.fetch')[0].args.slice(0, 2)).toEqual(['shared', 'https://dms.example.com/paperless/api/ui_settings/']);
  });

  it('falls back to the user\'s own token when the admin set only a server', async () => {
    const api = fakeApi({
      handlers: {
        'config.get': async () => ({ serverUrl: 'https://dms.example.com/paperless' }),
        'proxy.fetch': () => refused('no_credential'),
        'proxy.accounts': () => [{ credentialId: 'personal', origin: 'https://dms.example.com', connected: true }],
      },
    });
    // Same server: the admin's path is kept.
    expect(await resolveConnection(api)).toEqual({ state: 'connected', mode: 'personal', base: 'https://dms.example.com/paperless', credentialId: 'personal' });
  });

  it('is disconnected, with the admin\'s server to suggest, when nothing is connected', async () => {
    const api = fakeApi({
      handlers: {
        'config.get': async () => ({ serverUrl: 'https://dms.example.com' }),
        'proxy.fetch': () => refused('no_credential'),
        'proxy.accounts': () => [{ credentialId: 'personal', origin: 'https://dms.example.com', connected: false }],
      },
    });
    expect(await resolveConnection(api)).toEqual({ state: 'disconnected', suggestedServer: 'https://dms.example.com' });
  });

  it('stays connected when the account lookup failed, until the proxy has no token', async () => {
    let me = proxyResponse('{"user":{"username":"anna"}}');
    const seen = { state: 'connected', mode: 'personal', base: 'https://p.example' };
    const api = fakeApi({ handlers: { 'config.get': async () => ({}), 'proxy.accounts': () => [], 'proxy.fetch': () => me } });
    await api.storage.set('connection', seen);
    expect(await resolveConnection(api)).toEqual({ ...seen, credentialId: 'personal' });

    me = proxyResponse('', { status: 503 });
    expect(await resolveConnection(api)).toMatchObject({ state: 'error', error: { key: 'error.unavailable' } });
    expect(await api.storage.get('connection')).toEqual(seen);

    me = refused('no_credential');
    expect((await resolveConnection(api)).state).toBe('disconnected');
    expect((await api.storage.get('connection')).state).toBe('disconnected');
  });

  it('does not ask for a shared token without a server, and reports a broken shared token', async () => {
    const none = fakeApi({ handlers: { 'config.get': async () => ({}), 'proxy.accounts': () => [] } });
    expect(await resolveConnection(none)).toEqual({ state: 'disconnected', suggestedServer: '' });
    expect(none.calls('proxy.fetch')).toHaveLength(0);

    const broken = fakeApi({ handlers: { 'config.get': async () => ({ serverUrl: 'https://dms.example.com' }), 'proxy.fetch': () => proxyResponse('{"detail":"Invalid token."}', { status: 401 }) } });
    const result = await resolveConnection(broken);
    expect(result.state).toBe('error');
    // The administrator's token: a user can't connect a new one, only tell them.
    expect(result.error.key).toBe('error.shared_token');
  });
});

describe('connectPersonal', () => {
  it('opens the host dialog with the suggested server and checks the token', async () => {
    let connected = false;
    const api = fakeApi({
      handlers: {
        'proxy.connect': () => { connected = true; return { connected: true }; },
        'config.get': async () => ({}),
        'proxy.accounts': () => (connected ? [{ credentialId: 'personal', origin: 'https://p.example', connected: true }] : []),
        'proxy.fetch': () => proxyResponse('{"user":{"username":"anna"}}'),
      },
    });
    const result = await connectPersonal(api, 'https://p.example');
    expect(result.connected).toBe(true);
    expect(api.calls('proxy.connect')[0].args).toEqual(['personal', { mode: 'password', server: 'https://p.example' }]);
  });

  it('forgets a token Paperless refuses', async () => {
    const api = fakeApi({
      handlers: {
        'proxy.connect': () => ({ connected: true }),
        'config.get': async () => ({}),
        'proxy.accounts': () => [{ credentialId: 'personal', origin: 'https://p.example', connected: true }],
        'proxy.fetch': () => proxyResponse('{"detail":"Invalid token."}', { status: 401 }),
        'proxy.disconnect': async () => true,
      },
    });
    const result = await connectPersonal(api, '');
    expect(result.connected).toBe(false);
    // Just typed: most likely copied wrong, not deleted.
    expect(result.error.key).toBe('error.token_new');
    expect(api.calls('proxy.disconnect')[0].args).toEqual(['personal']);
    // Never remembered as connected meanwhile.
    expect((await api.storage.get('connection')).state).toBe('disconnected');
  });
});
