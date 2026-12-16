import { test, expect } from '@playwright/test';
import { adminApi, installPlugin, preparePage, setPluginConfig, signIn, waitForPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, deliverRaw, notices, openMessage, removeDelivered, textMessage } from '../../e2e/mail.mjs';

// The organisation's safe domain is example.org: mail from partner.example.com
// gets the notice, mail from example.org doesn't. Bulwark's own external mail
// warnings must be off on the webmail (Organisation > Security), or the plugin
// steps back.

const PLUGIN = 'external-mail-warning';
const RUN = Date.now().toString(36);
const OUTSIDE = `Slides for Thursday (${RUN})`;
const INSIDE = `Lunch on Friday (${RUN})`;

test.beforeAll(async () => {
  const admin = await adminApi();
  await installPlugin(admin, PLUGIN);
  await setPluginConfig(admin, PLUGIN, 'safeDomains', ['example.org']);
  await deliverRaw(textMessage({ from: 'Max Weber <max@partner.example.com>', subject: OUTSIDE, text: 'Here are the slides.' }));
  await deliverRaw(textMessage({ from: 'Carol <carol@example.org>', subject: INSIDE, text: 'Lunch at noon?' }));
});

test.afterAll(removeDelivered);

for (const { name, viewport } of WIDTHS) {
  test(`marks mail from outside the organisation with a reader notice (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await preparePage(page);
    await signIn(page);
    await waitForPlugin(page, PLUGIN);

    await openMessage(page, OUTSIDE);
    const notice = notices(page, PLUGIN).first();
    await expect(notice).toContainText('Sent from outside your organisation', { timeout: 30_000 });
    // It doesn't repeat the sender the header shows.
    await expect(notice).not.toContainText('max@partner.example.com');
    await page.screenshot({ path: `test-results/external-mail-warning-${name}-${RUN}.png` });
    if (name === 'phone') await page.goBack();

    await openMessage(page, INSIDE);
    await expect(page.getByText('Lunch at noon?').first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    await expect(notices(page, PLUGIN)).toHaveCount(0);
  });
}
