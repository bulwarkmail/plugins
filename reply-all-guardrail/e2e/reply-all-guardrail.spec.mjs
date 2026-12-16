// End to end: Reply all on a message to many people asks first, listing the
// recipients (the user's own address left out); Cancel opens no composer.
// At a phone and a desktop width. Needs a message to eight people besides
// alice (the rig seeds "Planning for Q1 offsite").
import { test, expect } from '@playwright/test';
import { adminApi, installPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, openMessage, savedSession } from '../../e2e/app.mjs';

const ID = 'reply-all-guardrail';
const SUBJECT = process.env.REPLY_ALL_SUBJECT || 'Planning for Q1 offsite';
test.use(savedSession());

test.beforeAll(async () => {
  await installPlugin(await adminApi(), ID);
});

for (const width of WIDTHS) {
  test(`asks before reply-all with the recipients listed (${width})`, async ({ page }) => {
    await openApp(page, { width, plugin: ID });
    await openMessage(page, SUBJECT);
    await page.getByRole('button', { name: /^Reply all$/ }).filter({ visible: true }).first().click();
    const dialog = page.locator('[role="dialog"], [role="alertdialog"]').filter({ hasText: /Reply to all/ }).first();
    // Everyone on the message but the user's own identities.
    await expect(dialog).toContainText(/Reply to all \d+ people\?/, { timeout: 30_000 });
    await expect(dialog).toContainText('Bob <bob@example.org>');
    await expect(dialog).toContainText('hana@client.example');
    await expect(dialog).not.toContainText('alice@example.org');
    await expect(dialog).not.toContainText('[Cc]');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('[data-testid="email-composer"]')).toHaveCount(0);
    await expect(page.getByText('Send cancelled')).toHaveCount(0);
  });
}
