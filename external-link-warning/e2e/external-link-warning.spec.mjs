import { test, expect } from '@playwright/test';
import { adminApi, installPlugin, preparePage, setPluginConfig, signIn, waitForPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, deliverRaw, openMessage, removeDelivered, textMessage } from '../../e2e/mail.mjs';

// A link to an unknown domain asks first, with "Always trust" as the dialog's
// checkbox. Cancel leaves everything as it was.

const PLUGIN = 'external-link-warning';
const RUN = Date.now().toString(36);
const SUBJECT = `Review links (${RUN})`;

test.beforeAll(async () => {
  const admin = await adminApi();
  await installPlugin(admin, PLUGIN);
  await setPluginConfig(admin, PLUGIN, 'trustedDomains', ['example.org']);
  await deliverRaw(textMessage({ from: 'Max Weber <max@partner.example.com>', subject: SUBJECT,
    text: 'Slides: https://docs.partner.example.com/slides\nOur page: https://example.org/about' }));
});

test.afterAll(removeDelivered);

for (const { name, viewport } of WIDTHS) {
  test(`asks before an unknown domain, with Always trust as a checkbox (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await preparePage(page);
    await signIn(page);
    await waitForPlugin(page, PLUGIN);
    await openMessage(page, SUBJECT);
    const link = page.getByRole('link', { name: 'https://docs.partner.example.com/slides' }).first();
    await expect(link).toBeVisible({ timeout: 30_000 });
    const dialog = page.locator(`[data-plugin-dialog="${PLUGIN}"]`).filter({ visible: true }).last();
    // The link check runs once the plugin has started; a click before that opens
    // the link without it (the host fails open), so close that tab and click again.
    await expect(async () => {
      for (const other of page.context().pages()) if (other !== page) await other.close();
      if (!(await dialog.count())) await link.click();
      await expect(dialog).toContainText('docs.partner.example.com', { timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
    const trust = dialog.getByRole('checkbox', { name: 'Always trust docs.partner.example.com' });
    await expect(trust).toBeVisible();
    await expect(trust).not.toBeChecked();
    await page.screenshot({ path: `test-results/external-link-warning-${name}-${RUN}.png` });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    // Nothing opened.
    expect(page.context().pages()).toHaveLength(1);
  });
}
