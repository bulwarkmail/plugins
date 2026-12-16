// End to end: a sender with a Libravatar gets it as their picture in the
// list. Libravatar is played by the test, and Gravatar (when it runs too)
// answers that it has none. At a phone and a desktop width.
import { test, expect } from '@playwright/test';
import { adminApi, installPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, openMessage, savedSession } from '../../e2e/app.mjs';

const ID = 'libravatar';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
test.use(savedSession());

test.beforeAll(async () => {
  await installPlugin(await adminApi(), ID);
});

for (const width of WIDTHS) {
  test(`shows the Libravatar picture of a sender in the reader (${width})`, async ({ page }) => {
    await page.route('https://gravatar.com/avatar/**', (route) => route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' }));
    await page.route('https://seccdn.libravatar.org/avatar/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG }));
    await page.addInitScript(() => { for (const k of Object.keys(localStorage)) if (/^plugin:(libravatar|gravatar):.*cache|^plugin-avatars:/.test(k)) localStorage.removeItem(k); });
    await openApp(page, { width, plugin: ID });
    await openMessage(page, 'Can we meet on Thursday?');
    const img = page.locator('img[src*="seccdn.libravatar.org/avatar/"]').first();
    await expect(img).toBeVisible({ timeout: 60_000 });
    await expect(img).toHaveAttribute('src', /[?&]s=160(&|$)/);
  });
}

for (const width of WIDTHS) {
  test(`shows the Libravatar picture in the list and keeps it for the next load (${width})`, async ({ page }) => {
    await page.route('https://gravatar.com/avatar/**', (route) => route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' }));
    await page.route('https://seccdn.libravatar.org/avatar/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG }));
    // A brand logo (BIMI) would come before the plugin's picture; the rig's domains have none.
    await page.route('**/api/bimi**', (route) => route.fulfill({ status: 404, body: '' }));
    // Start afresh once; the reload below keeps what the app remembered.
    await page.addInitScript(() => {
      if (sessionStorage.getItem('avatar-e2e-cleared')) return;
      sessionStorage.setItem('avatar-e2e-cleared', '1');
      for (const k of Object.keys(localStorage)) if (/^plugin:(libravatar|gravatar):.*cache|^plugin-avatars:/.test(k)) localStorage.removeItem(k);
    });
    await openApp(page, { width, plugin: ID });
    // The list's avatars are drawn before the plugin starts; they get the picture once it does.
    const row = page.locator('[data-email-id]', { hasText: 'Can we meet on Thursday?' }).first();
    await expect(row.locator('img[src*="seccdn.libravatar.org/avatar/"]')).toBeVisible({ timeout: 60_000 });
    // The next page load draws it with the row, before the plugin has started.
    await page.waitForTimeout(2500);
    await page.reload();
    await expect(row).toBeVisible({ timeout: 60_000 });
    expect(await row.locator('img[src*="seccdn.libravatar.org/avatar/"]').count()).toBe(1);
  });
}
