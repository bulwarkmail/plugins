import { test, expect } from '@playwright/test';
import { adminApi, installPlugin, preparePage, signIn, waitForPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, deliverRaw, openMessage, removeDelivered, textMessage } from '../../e2e/mail.mjs';

// A message the spam filter scored close to its threshold: the details show
// the verdict as a row, drawn like the panel's own.

const PLUGIN = 'spam-score';
const RUN = Date.now().toString(36);
const SUBJECT = `Last chance (${RUN})`;

test.beforeAll(async () => {
  const admin = await adminApi();
  await installPlugin(admin, PLUGIN);
  await deliverRaw(textMessage({
    from: 'Crypto Tips <tips@coins.example>', subject: SUBJECT, text: 'Invest today.',
    headers: { 'X-Spam-Status': 'No, score=4.6 required=5.0 tests=FREEMAIL_FROM,URI_HEX', 'X-Spam-Score': '4.6' },
  }));
});

test.afterAll(removeDelivered);

/** Open the message's details: "Show details" in the header, the chevron on phones. */
async function showDetails(page) {
  const link = page.getByText(/^(Show details|Details)$/).filter({ visible: true }).first();
  if (await link.count()) { await link.click(); return; }
  await page.locator('[aria-label="Show details"], [aria-label="Details"]').filter({ visible: true }).first().click();
}

for (const { name, viewport } of WIDTHS) {
  test(`shows the spam verdict as a details row (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await preparePage(page);
    await signIn(page);
    await waitForPlugin(page, PLUGIN);
    await openMessage(page, SUBJECT);
    await expect(page.getByText('Invest today.').first()).toBeVisible({ timeout: 30_000 });
    await showDetails(page);
    const group = page.locator(`[data-plugin-detail-group^="${PLUGIN}:"]`).filter({ visible: true }).first();
    await expect(group).toContainText('Spam verdict', { timeout: 30_000 });
    await expect(group).toContainText('Suspicious, score 4.6 of 5');
    await group.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/spam-score-${name}-${RUN}.png` });
  });
}
