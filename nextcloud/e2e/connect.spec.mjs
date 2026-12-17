import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { installPlugin, uninstallPlugin, setPluginConfig, preparePage, signIn, waitForPlugin, shoot } from '../../e2e/helpers.mjs';
import { WIDTHS, savedSession } from '../../e2e/app.mjs';
import { NC_URL, NC_USER, PLUGIN, admin, connectThroughLoginFlow, forgetAccount, openSettings, pluginFrame } from './nc-helpers.mjs';

/** test-env's Nextcloud container (test-env/seed/seed_nextcloud.py). */
const NC_CONTAINER = process.env.NEXTCLOUD_CONTAINER || 'bpt-nextcloud';

// Connect with Login Flow v2 against the Nextcloud container, at a phone and
// a desktop width. Connected, the webmail lists the account with its own
// Disconnect; pressing it revokes the app password on Nextcloud (the
// plugin's onDisconnect) before the webmail forgets it.

/**
 * Alice's app passwords in Nextcloud (Settings > Security). Nextcloud has no
 * HTTP API that lists them (the Security page gets them as initial state, and
 * its authtokens routes only create, change and delete), so they are read
 * with occ in the test container, as test-env's seed does. The Login Flow v2
 * app password is one of them. Only permanent tokens (type 1) count: signing
 * in on Nextcloud's own page also leaves a browser session (type 0), which
 * isn't the webmail's to remove.
 */
async function nextcloudTokens() {
  const out = execFileSync('docker', ['exec', '-u', 'www-data', NC_CONTAINER, 'php', 'occ', 'user:auth-tokens:list', NC_USER, '--output=json'], { encoding: 'utf8' });
  const list = JSON.parse(out);
  return (Array.isArray(list) ? list : Object.values(list)).filter((t) => t.type === 1).map((t) => t.id);
}

test.use(savedSession());

test.describe.serial('connect', () => {
  let api;
  test.beforeAll(async () => {
    test.setTimeout(30 * 60_000);
    api = await admin();
    await installPlugin(api, PLUGIN);
    await setPluginConfig(api, PLUGIN, 'serverUrl', NC_URL);
  });
  test.afterAll(async () => {
    if (api) await uninstallPlugin(api, PLUGIN);
  });

  for (const width of WIDTHS) {
    test(`connect in Settings, and Disconnect revokes the app password on Nextcloud (${width})`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
      await preparePage(page);
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      if (new URL(page.url()).pathname.includes('/login')) await signIn(page);
      await waitForPlugin(page, PLUGIN, 120_000);
      await forgetAccount(page);

      // Not connected: the plugin's one row, with the admin's server.
      const frame = await openSettings(page);
      await expect(frame.getByRole('button', { name: 'Connect Nextcloud' })).toBeVisible();
      await expect(frame.getByText('Server: localhost:18080')).toBeVisible();
      // No note about the old "Nextcloud Attachments" plugin.
      await expect(frame.getByText(/Nextcloud Attachments/)).toHaveCount(0);
      await shoot(page, PLUGIN, `settings-disconnected-${width}`);

      const before = await nextcloudTokens();
      await connectThroughLoginFlow(page, frame);

      // Connected: the webmail lists the account (with the Nextcloud login) and its Disconnect.
      const disconnect = page.getByRole('button', { name: 'Disconnect' });
      await expect(disconnect).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText('Nextcloud (alice)')).toBeVisible();
      // The plugin's row is gone: nothing left to set there.
      await expect.poll(async () => {
        try { await pluginFrame(page, 'button:has-text("Connect Nextcloud")', 1000); return 1; } catch { return 0; }
      }, { timeout: 20_000 }).toBe(0);
      const connected = await nextcloudTokens();
      expect(connected.length).toBe(before.length + 1);
      await shoot(page, PLUGIN, `settings-connected-${width}`);

      await disconnect.click();
      await expect(disconnect).toHaveCount(0, { timeout: 30_000 });
      // Revoked on Nextcloud, not only forgotten here.
      await expect.poll(async () => (await nextcloudTokens()).length, { timeout: 30_000 }).toBe(before.length);
      const accounts = await page.evaluate(async () => (await (await fetch('/api/plugin-secrets?plugin=nextcloud')).json()).credentials);
      expect(accounts).toEqual([]);
      // The Connect row is back.
      await pluginFrame(page, 'button:has-text("Connect Nextcloud")', 30_000);

      // Without an account the Nextcloud page says so and offers to connect.
      await page.goto('/apps/nextcloud/files', { waitUntil: 'domcontentloaded' });
      const pageFrame = await pluginFrame(page, "h3:has-text(\"Nextcloud isn't connected\")", 60_000);
      await expect(pageFrame.getByRole('button', { name: 'Connect Nextcloud' })).toBeVisible();
      await shoot(page, PLUGIN, `files-page-disconnected-${width}`);
    });
  }
});
