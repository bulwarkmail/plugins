// End to end: the counters are sidebar rows the webmail draws (no frame),
// they count an opened message, and they show from the first paint of the
// next page load. At a phone and a desktop width.
import { test, expect } from '@playwright/test';
import { adminApi, installPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, expectRow, openApp, openDrawer, openMessage, savedSession, sidebarRows } from '../../e2e/app.mjs';

const ID = 'email-stats';
test.use(savedSession());

test.beforeAll(async () => {
  await installPlugin(await adminApi(), ID);
});

const opened = async (page) => Number((await (await expectRow(page, ID, 'Opened')).textContent()).replace(/\D/g, '')) || 0;

for (const width of WIDTHS) {
  test(`counts an opened message in the sidebar rows (${width})`, async ({ page }) => {
    await openApp(page, { width, plugin: ID });
    if (width < 600) await openDrawer(page);
    await expect(sidebarRows(page, ID).locator('button[aria-expanded]').first()).toContainText('Mail activity', { timeout: 60_000 });
    await expect(page.locator(`iframe[title^="plugin-${ID}"]:not([title$="-background"])`).filter({ visible: true })).toHaveCount(0);
    const before = await opened(page);
    if (width < 600) await page.keyboard.press('Escape');
    await openMessage(page, 'Can we meet on Thursday?');
    if (width < 600) {
      await page.goBack();
      await openDrawer(page);
    }
    await expect.poll(() => opened(page), { timeout: 30_000 }).toBe(before + 1);

    // Next page load: the rows are there before the plugin has started.
    await page.route(`**/api/plugins/${ID}/**`, (route) => new Promise((r) => setTimeout(() => r(route.continue()), 8000)));
    await page.reload();
    if (width < 600) await openDrawer(page);
    await expect(sidebarRows(page, ID)).toBeVisible({ timeout: 6000 });
  });
}
