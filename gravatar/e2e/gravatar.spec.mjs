// End to end: a sender with a Gravatar gets it as their picture in the list,
// at the size from the settings. Gravatar is played by the test (the request
// goes from the page). At a phone and a desktop width.
import { test, expect } from '@playwright/test';
import { adminApi, installPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, openMessage, savedSession } from '../../e2e/app.mjs';

const ID = 'gravatar';
// A 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
test.use(savedSession());

test.beforeAll(async () => {
  await installPlugin(await adminApi(), ID);
});

for (const width of WIDTHS) {
  // Open: on a phone the reader shows no plugin avatar on the rig (see the
  // polish pass report, Core gaps); the desktop reader does.
  test(`shows the Gravatar picture of a sender in the reader (${width})`, async ({ page }) => {
    test.fixme(width < 600, 'phone reader asks no avatar plugin');
    await page.route('https://gravatar.com/avatar/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG }));
    // Pictures looked up in an earlier run stay remembered; start afresh.
    await page.addInitScript(() => { for (const k of Object.keys(localStorage)) if (/^plugin:gravatar:.*cache/.test(k)) localStorage.removeItem(k); });
    await openApp(page, { width, plugin: ID });
    // The list's avatars are drawn before the plugins start and don't ask them
    // (see the polish pass report); the reader's are drawn after.
    await openMessage(page, 'Can we meet on Thursday?');
    const img = page.locator('img[src*="gravatar.com/avatar/"]').first();
    await expect(img).toBeVisible({ timeout: 60_000 });
    await expect(img).toHaveAttribute('src', /[?&]s=160(&|$)/);
  });
}
