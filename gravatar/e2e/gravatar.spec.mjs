// End to end: a sender with a Gravatar gets it as their picture in the list,
// at the size from the settings. Gravatar is played by the test (the request
// goes from the page). At a phone and a desktop width.
import { test, expect } from '@playwright/test';
import { adminApi, installPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, savedSession } from '../../e2e/app.mjs';

const ID = 'gravatar';
// A 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
test.use(savedSession());

test.beforeAll(async () => {
  await installPlugin(await adminApi(), ID);
});

// Open: on the rig no lookup request leaves the page, neither for the list nor
// for the reader, so the hook's answer never shows (see the polish pass
// report, Core gaps). Turn this on once that is fixed.
for (const width of WIDTHS) {
  test.fixme(`shows the Gravatar picture of a sender in the list (${width})`, async ({ page }) => {
    await page.route('https://gravatar.com/avatar/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
    // Pictures looked up in an earlier run stay remembered; start afresh.
    await page.addInitScript(() => { for (const k of Object.keys(localStorage)) if (/^plugin:gravatar:.*cache/.test(k)) localStorage.removeItem(k); });
    await openApp(page, { width, plugin: ID });
    const img = page.locator('[data-testid="email-list-item"] img[src*="gravatar.com/avatar/"]').first();
    await expect(img).toBeVisible({ timeout: 60_000 });
    await expect(img).toHaveAttribute('src', /[?&]s=160(&|$)/);
  });
}
