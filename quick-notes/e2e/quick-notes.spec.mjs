import { test, expect } from '@playwright/test';
import { adminApi, installPlugin, preparePage, signIn, waitForPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, deliverRaw, notices, openMessage, removeDelivered, textMessage } from '../../e2e/mail.mjs';

// Note in the message's actions opens the note: the side panel on a desktop,
// a dialog on a phone. The note then shows above the message.

const PLUGIN = 'quick-notes';
const RUN = Date.now().toString(36);
const SUBJECT = `Budget questions (${RUN})`;

test.beforeAll(async () => {
  const admin = await adminApi();
  await installPlugin(admin, PLUGIN);
  await deliverRaw(textMessage({ from: 'Carol <carol@example.org>', subject: SUBJECT, text: 'Can you check the travel line?' }));
});

test.afterAll(removeDelivered);

/** The reader action, in the toolbar or in More (phones: the More panel). */
async function readerAction(page, label) {
  // The plugin declares its actions once it has started: look until one place lists it.
  // Only the toolbar's buttons carry data-plugin-action-key; the More panel's rows don't.
  const direct = page.locator(`[data-plugin-action-key^="${PLUGIN}:"]`).filter({ visible: true }).first();
  const entry = page.getByRole('menuitem', { name: label, exact: true }).or(page.getByRole('button', { name: label, exact: true })).filter({ visible: true }).first();
  const mores = page.locator('button[aria-label="More actions"]:not([data-attachment-plugin-menu]), button[aria-label="More options"], button[aria-label="More"]').filter({ visible: true });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await direct.count()) { await direct.click(); return; }
    // The reader's More: try the visible More buttons until a menu lists the entry.
    for (let i = 0; i < await mores.count(); i++) {
      await mores.nth(i).click();
      if (await entry.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false)) { await entry.click(); return; }
      await page.keyboard.press('Escape');
    }
    await page.waitForTimeout(2_000);
  }
  throw new Error(`No More menu lists ${label}`);
}

for (const { name, viewport } of WIDTHS) {
  test(`writes a note and shows it above the message (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await preparePage(page);
    await signIn(page);
    await waitForPlugin(page, PLUGIN);
    await openMessage(page, SUBJECT);
    await expect(page.getByText('Can you check the travel line?').first()).toBeVisible({ timeout: 30_000 });

    await readerAction(page, 'Note');
    // The editor: the full-screen view on a phone (closed with its back arrow), the side panel on a desktop.
    const editor = page.frameLocator(name === 'phone'
      ? `[data-plugin-phone-view="${PLUGIN}"] iframe`
      : `[data-plugin-slot="email-detail-sidebar"] iframe[data-plugin-frame="${PLUGIN}"], [data-plugin-slot="email-detail-sidebar"] iframe[title^="plugin-${PLUGIN}"]`).first();
    const field = editor.getByLabel('Note for this email');
    await expect(field).toBeVisible({ timeout: 30_000 });
    await field.fill(`Ask Dana first (${name})`);
    await expect(editor.getByText(/^Saved /)).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: `test-results/quick-notes-editor-${name}-${RUN}.png` });
    if (name === 'phone') await page.locator(`[data-plugin-phone-view="${PLUGIN}"]`).getByRole('button', { name: 'Back' }).click();

    const notice = notices(page, PLUGIN).first();
    await expect(notice).toContainText(`Ask Dana first (${name})`, { timeout: 30_000 });
    await page.screenshot({ path: `test-results/quick-notes-notice-${name}-${RUN}.png` });

    // Clear it again.
    if (name === 'phone') {
      await notice.getByRole('button', { name: 'Edit note' }).click();
      await editor.getByLabel('Note for this email').fill('');
      await page.locator(`[data-plugin-phone-view="${PLUGIN}"]`).getByRole('button', { name: 'Back' }).click();
    } else {
      await field.fill('');
    }
    await expect(notices(page, PLUGIN)).toHaveCount(0, { timeout: 15_000 });
  });
}
