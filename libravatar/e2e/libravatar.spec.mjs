// End to end: a sender with a Libravatar gets it as their picture in the
// list. Libravatar is played by the test, and Gravatar (when it runs too)
// answers that it has none. At a phone and a desktop width.
import { test, expect } from '@playwright/test';
import { adminApi, installPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, savedSession } from '../../e2e/app.mjs';

const ID = 'libravatar';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
test.use(savedSession());

test.beforeAll(async () => {
  await installPlugin(await adminApi(), ID);
});

// Open: on the rig no lookup request leaves the page, neither for the list nor
// for the reader, so the hook's answer never shows (see the polish pass
// report, Core gaps). Turn this on once that is fixed.
for (const width of WIDTHS) {
  test.fixme(`shows the Libravatar picture of a sender in the list (${width})`, async ({ page }) => {
    await page.route('https://gravatar.com/avatar/**', (route) => route.fulfill({ status: 404, body: '' }));
    await page.route('https://seccdn.libravatar.org/avatar/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
    await page.addInitScript(() => { for (const k of Object.keys(localStorage)) if (/^plugin:(libravatar|gravatar):.*cache/.test(k)) localStorage.removeItem(k); });
    await openApp(page, { width, plugin: ID });
    const img = page.locator('[data-testid="email-list-item"] img[src*="seccdn.libravatar.org/avatar/"]').first();
    await expect(img).toBeVisible({ timeout: 60_000 });
    await expect(img).toHaveAttribute('src', /[?&]s=160(&|$)/);
  });
}
