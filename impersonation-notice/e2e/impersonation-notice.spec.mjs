// End to end, at a phone and a desktop width:
//   - an ordinary session gets no banner;
//   - with IMPERSONATION_URL (a platform handoff, /api/auth/impersonate?token=…,
//     which needs the webmail's impersonation secret) the banner names the
//     mailbox and stays one line on a phone, its buttons in one menu.
import { test, expect } from '@playwright/test';
import { adminApi, installPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, savedSession } from '../../e2e/app.mjs';

const ID = 'impersonation-notice';
const HANDOFF = process.env.IMPERSONATION_URL;
const banner = (page) => page.locator(`[data-plugin-iframe-slot="${ID}:app-top-banner"] iframe`).first();

test.describe('ordinary session', () => {
  test.use(savedSession());
  test.beforeAll(async () => {
    await installPlugin(await adminApi(), ID);
  });
  for (const width of WIDTHS) {
    test(`shows no banner (${width})`, async ({ page }) => {
      await openApp(page, { width, plugin: ID });
      await page.waitForTimeout(3000);
      await expect(banner(page)).toHaveCount(0);
    });
  }
});

test.describe('impersonated session', () => {
  test.skip(!HANDOFF, 'set IMPERSONATION_URL to a handoff link of the test server');
  for (const width of WIDTHS) {
    test(`names the mailbox in one line (${width})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(HANDOFF);
      await expect(banner(page)).toBeVisible({ timeout: 90_000 });
      const frame = page.frameLocator(`[data-plugin-iframe-slot="${ID}:app-top-banner"] iframe`);
      await expect(frame.getByText(width < 600 ? /^Viewing / : /^You are viewing /).first()).toBeVisible();
      expect((await banner(page).boundingBox()).height).toBeLessThan(60);
      if (width < 600) await expect(frame.getByRole('button', { name: 'Session' })).toBeVisible();
    });
  }
});
