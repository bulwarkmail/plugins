// Immich end to end, at a phone and a desktop width: connect in Settings with
// the app's Connect dialog, attach a photo from the picker to a new message,
// then Disconnect in the app's list, which keeps the key in Immich and says so.
//
// Needs a webmail with the plugin installed, its admin server URL set to the
// rig's Immich mock (http://localhost:18098/immich, key test-immich-key) and
// that origin in PLUGIN_PROXY_PRIVATE_ORIGINS. Env: BULWARK_URL,
// BULWARK_USER_STATE (saved sign-in), IMMICH_KEY (default the mock's).

import { expect, test } from '@playwright/test';
import { WIDTHS, openApp, savedSession } from '../../e2e/app.mjs';
import {
  attachFrom, compose, discardDraft, disconnectAccount, disconnectLeftovers, fillConnectDialog, frameWith, framesShowing, openPluginSettings, toast,
} from '../../e2e/services.mjs';

const ID = 'immich';
const KEY = process.env.IMMICH_KEY || 'test-immich-key';
const HOST = process.env.IMMICH_HOST || 'localhost:18098';

test.use(savedSession());

for (const width of WIDTHS) {
  test(`connect, attach a photo, disconnect (${width})`, async ({ page }) => {
    await openApp(page, { width, plugin: ID });
    await openPluginSettings(page, ID);
    await disconnectLeftovers(page);

    // Not connected: one row with Connect; the key is typed into the app's own dialog.
    const row = await frameWith(page, ID, 'button:has-text("Connect Immich")');
    await expect(row.getByText('Immich account')).toBeVisible();
    await row.getByRole('button', { name: 'Connect Immich' }).click();
    await fillConnectDialog(page, { title: 'Connect Immich', key: KEY });

    // Connected: the app lists the account with its Disconnect; the plugin's row goes.
    await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(HOST).first()).toBeVisible();
    await expect.poll(() => framesShowing(page, ID, 'button:has-text("Connect Immich")'), { timeout: 20_000 }).toBe(0);

    // The picker draws the photos and attaches the picked one.
    await page.goto(page.url().replace(/\/settings.*/, '/mail/folder/inbox'), { waitUntil: 'domcontentloaded' });
    await compose(page);
    await attachFrom(page, 'From Immich');
    const picker = await frameWith(page, ID, 'button[aria-pressed]');
    await picker.locator('button[aria-pressed][aria-label^="IMG_4120.png"]').click();
    await expect(picker.locator('button[aria-pressed="true"]')).toHaveCount(1);
    await page.getByRole('button', { name: 'Attach 1' }).click().catch(async () => {
      await picker.getByRole('button', { name: 'Attach 1' }).click();
    });
    await expect(page.locator('[data-testid="email-composer"]').getByText('IMG_4120.png').first()).toBeVisible({ timeout: 60_000 });
    await discardDraft(page);

    // Disconnect in Settings: the key stays in Immich, and the plugin says so.
    await openPluginSettings(page, ID);
    await disconnectAccount(page, () => expect(toast(page, 'The API key is still in Immich')).toBeVisible({ timeout: 15_000 }));
    await frameWith(page, ID, 'button:has-text("Connect Immich")', 30_000);
  });
}
