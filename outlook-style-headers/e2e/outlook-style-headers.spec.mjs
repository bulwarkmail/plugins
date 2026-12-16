// End to end: Reply opens a composer whose quote starts with the
// Outlook-style block, in the 24 hour clock the account uses. The draft is
// discarded. At a phone and a desktop width.
import { test, expect } from '@playwright/test';
import { adminApi, installPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, openMessage, savedSession } from '../../e2e/app.mjs';

const ID = 'outlook-style-headers';
const SUBJECT = process.env.OUTLOOK_SUBJECT || 'Can we meet on Thursday?';
test.use({ ...savedSession(), timezoneId: 'Europe/Berlin' });

test.beforeAll(async () => {
  await installPlugin(await adminApi(), ID);
});

for (const width of WIDTHS) {
  test(`puts the Outlook-style header above the quoted message (${width})`, async ({ page }) => {
    await openApp(page, { width, plugin: ID });
    await openMessage(page, SUBJECT);
    // The phone's bottom bar keeps moving while the message settles: click it as an event.
    await page.getByRole('button', { name: /^Reply$/ }).filter({ visible: true }).first().dispatchEvent('click');
    const composer = page.locator('[data-testid="email-composer"]').filter({ visible: true }).first();
    await expect(composer).toBeVisible({ timeout: 30_000 });
    const body = composer.locator('[contenteditable="true"]').first();
    await expect(body).toContainText('From: Carol', { timeout: 30_000 });
    await expect(body).toContainText(`Subject: ${SUBJECT}`);
    // The account's clock: 24 hours, no AM/PM.
    await expect(body).toContainText(/Sent: \w+, \w+ \d+, \d{4}(,| at) \d\d:\d\d/);
    await expect(body).not.toContainText(/\d (AM|PM)/);
    // Discard the draft.
    await composer.getByRole('button', { name: /^(Discard|Delete draft)/ }).first().click().catch(() => {});
  });
}
