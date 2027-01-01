import { describe, it, expect } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { activate, slots } from '../src/index.js';
import manifest from '../manifest.json' with { type: 'json' };

describe('start', () => {
  it('says nothing when the plugin starts, connected or not: Settings shows how to connect', async () => {
    const api = fakeApi({ translations: manifest.locales, handlers: { 'proxy.accounts': async () => [] } });
    await activate(api);
    await new Promise((r) => setTimeout(r, 20));
    expect(api.calls('toast.info')).toHaveLength(0);
    expect(api.calls('toast.success')).toHaveLength(0);
    expect(api.calls('toast.warning')).toHaveLength(0);
  });
});

describe('manifest', () => {
  it('keeps the app password in a user credential, never in settings', () => {
    expect(manifest.credentials.nextcloud).toMatchObject({ label: 'Nextcloud', scope: 'user', inject: { type: 'basic' } });
  });

  it('lets the server revoke each user\'s app password when the administrator removes the plugin', () => {
    // The plugin's own revoke (onUninstall) runs in each browser later, when the account is gone already.
    expect(manifest.credentials.nextcloud.revoke).toEqual({ method: 'DELETE', path: '/ocs/v2.php/core/apppassword', headers: { 'OCS-APIRequest': 'true' } });
    const fields = JSON.stringify({ ...manifest.settingsSchema, ...manifest.configSchema }).toLowerCase();
    expect(fields).not.toMatch(/password"\s*:\s*\{\s*"type"\s*:\s*"string"/);
    expect(Object.keys(manifest.configSchema)).toContain('serverUrl');
    expect(manifest.configSchema.talkButton).toMatchObject({ type: 'boolean', default: false });
  });

  it('offers a settings section', () => {
    expect(typeof slots['settings-section'].component).toBe('function');
    expect(manifest.permissions).toContain('ui:settings-section');
  });
});
