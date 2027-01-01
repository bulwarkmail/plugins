// @vitest-environment jsdom
// Connecting from "Add Talk meeting": opens the connect dialog, finishes
// without starting over once connected, and doesn't auto-close on a stale
// cached session when the app password expired.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import { setApi } from '../src/lib/host.js';
import { PluginDialog } from '../src/ui/dialog.js';
import manifest from '../manifest.json' with { type: 'json' };

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const ORIGIN = 'https://cloud.example';

function makeConnectApi({ connected = false, fixedServer = '' } = {}) {
  let isConnected = connected;
  return fakeApi({
    translations: manifest.locales,
    handlers: {
      'config.get': async () => (fixedServer ? { serverUrl: fixedServer } : {}),
      'ui.openExternalUrl': async () => {},
      'proxy.accounts': async () => (isConnected ? [{ credentialId: 'nextcloud', origin: ORIGIN, username: 'alice', connected: true }] : []),
      'proxy.connect': async () => ({ connected: false, origin: ORIGIN }),
      'proxy.fetch': async (_id, url) => {
        if (url.includes('/index.php/login/v2')) {
          return proxyResponse(JSON.stringify({ login: `${ORIGIN}/login/v2/flow/abc`, poll: { endpoint: `${ORIGIN}/login/v2/poll`, token: 'tok' } }));
        }
        if (url.includes('/login/v2/poll')) {
          isConnected = true;
          return proxyResponse(JSON.stringify({ captured: true }));
        }
        if (url.includes('/cloud/user')) {
          return proxyResponse(JSON.stringify({ ocs: { data: { id: 'alice', displayname: 'Alice' } } }));
        }
        return proxyResponse('{}');
      },
    },
  });
}

describe('Connect dialog for Talk', () => {
  it('shows Connect Nextcloud when disconnected and resolves connected once Login Flow finishes', async () => {
    const api = makeConnectApi({ connected: false, fixedServer: ORIGIN });
    setApi(api);
    const onResult = vi.fn();
    await act(async () => {
      render(React.createElement(PluginDialog, { view: 'connect', onResult }));
    });
    const connectBtn = await screen.findByRole('button', { name: manifest.locales.en['connect.button'] });
    expect(onResult).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(connectBtn); });
    await vi.waitFor(() => expect(onResult).toHaveBeenCalledWith({ connected: true }));
  });

  it('asks to sign in again when expired even with a cached connection, and resolves after signing in', async () => {
    const api = makeConnectApi({ connected: true });
    await api.storage.set('connection', { connected: true, conn: { origin: ORIGIN, username: 'alice', userId: 'alice', displayName: 'Alice' } });
    await api.storage.set(`user:${ORIGIN}:alice`, { userId: 'alice', displayName: 'Alice' });
    setApi(api);
    const onResult = vi.fn();
    await act(async () => {
      render(React.createElement(PluginDialog, { view: 'connect', expired: true, onResult }));
    });
    const againBtn = await screen.findByRole('button', { name: manifest.locales.en['connect.again'] });
    expect(onResult).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(againBtn); });
    await vi.waitFor(() => expect(onResult).toHaveBeenCalledWith({ connected: true }));
  });
});
