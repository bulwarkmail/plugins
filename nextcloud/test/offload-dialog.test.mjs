// @vitest-environment jsdom
// The large-file offer when Nextcloud can't be used right now (the sign-in
// expired): Cancel attaches the file as usual instead of dropping it.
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

function expiredApi() {
  return fakeApi({
    translations: manifest.locales,
    handlers: {
      'proxy.accounts': async () => [{ credentialId: 'nextcloud', origin: ORIGIN, username: 'alice', connected: true }],
      'proxy.fetch': async () => proxyResponse('', { status: 401 }),
    },
  });
}

describe('the password of a share link', () => {
  it('has to be there before the file is uploaded', async () => {
    let answer;
    const api = fakeApi({
      translations: manifest.locales,
      settings: { passwordProtect: true },
      handlers: {
        'proxy.accounts': async () => [{ credentialId: 'nextcloud', origin: ORIGIN, username: 'alice', connected: true }],
        'proxy.fetch': async (_id, url) => (url.includes('password_policy')
          ? new Promise((resolve) => { answer = () => resolve(proxyResponse(JSON.stringify({ ocs: { data: { password: 'Made-1!' } } }))); })
          : proxyResponse(JSON.stringify({ ocs: { data: { id: 'alice' } } }))),
      },
    });
    setApi(api);
    await act(async () => {
      render(React.createElement(PluginDialog, { view: 'offload', files: [{ name: 'video.mp4', size: 50 * 1024 * 1024 }], limit: null, onResult: vi.fn() }));
    });
    const label = manifest.locales.en['offload.upload'];
    await screen.findByRole('button', { name: label });
    const upload = () => screen.getByRole('button', { name: label });
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
    expect(upload().disabled).toBe(true);
    await act(async () => { answer(); });
    await screen.findByDisplayValue('Made-1!');
    expect(upload().disabled).toBe(false);
    fireEvent.change(screen.getByDisplayValue('Made-1!'), { target: { value: '  ' } });
    expect(upload().disabled).toBe(true);
  });
});

async function renderDialog(view) {
  const api = expiredApi();
  setApi(api);
  const onResult = vi.fn();
  await act(async () => {
    render(React.createElement(PluginDialog, { view, files: [{ name: 'video.mp4', size: 50 * 1024 * 1024 }], limit: null, onResult }));
  });
  await screen.findByText('Sign in again');
  return onResult;
}

describe('the large-file offer without a working connection', () => {
  it('attaches the file as usual on Cancel', async () => {
    const onResult = await renderDialog('offload');
    fireEvent.click(screen.getByText('Cancel'));
    expect(onResult).toHaveBeenCalledWith({ action: 'attach' });
  });

  it('still cancels the other views', async () => {
    const onResult = await renderDialog('picker');
    fireEvent.click(screen.getByText('Cancel'));
    expect(onResult).toHaveBeenCalledWith(null);
  });
});
