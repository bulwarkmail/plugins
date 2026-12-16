// End to end: the template's sidebar section is rows drawn by the webmail; an
// item is added through the + button and the dialog, and removed again with
// a click on its row. At a phone and a desktop width. The template's id is
// my-plugin; it is installed for the test and removed afterwards.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { REPO, adminApi, uninstallPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, openDrawer, savedSession, sidebarRows } from '../../e2e/app.mjs';

const ID = 'my-plugin';
test.use(savedSession());

test.beforeAll(async () => {
  const api = await adminApi();
  const res = await api.post('/api/admin/plugins', {
    multipart: { file: { name: 'plugin-template.zip', mimeType: 'application/zip', buffer: fs.readFileSync(path.join(REPO, 'plugin-template', 'plugin-template.zip')) } },
  });
  if (!res.ok()) throw new Error(`Install failed: HTTP ${res.status()} ${await res.text()}`);
  await api.patch('/api/admin/plugins', { data: { id: ID, enabled: true, forceEnabled: true } });
});
test.afterAll(async () => { await uninstallPlugin(await adminApi(), ID); });

for (const width of WIDTHS) {
  test(`adds and removes an item in the host-drawn section (${width})`, async ({ page }) => {
    const name = `Groceries ${width}`;
    await openApp(page, { width, plugin: ID });
    if (width < 600) await openDrawer(page);
    const section = sidebarRows(page, ID);
    await expect(section.locator('button[aria-expanded]').first()).toContainText('My Plugin', { timeout: 60_000 });
    await section.locator('[data-plugin-sidebar-action="add"]').click();

    const dialog = page.locator(`[data-plugin-dialog="${ID}"]`).filter({ visible: true }).first();
    const field = page.frameLocator(`[data-plugin-dialog="${ID}"] iframe`).getByLabel('Name');
    await expect(field).toHaveAttribute('placeholder', 'Groceries', { timeout: 30_000 });
    await field.fill(name);
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();

    if (width < 600 && !(await section.isVisible())) await openDrawer(page);
    const row = section.locator('[role="listitem"]', { hasText: name }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.locator('[title]').first().click();
    const confirm = page.locator('[role="dialog"], [role="alertdialog"]').filter({ hasText: `Remove ${name}?` }).first();
    await confirm.getByRole('button', { name: 'Remove', exact: true }).click();
    if (width < 600 && !(await section.isVisible())) await openDrawer(page);
    await expect(section.locator('[role="listitem"]', { hasText: name })).toHaveCount(0, { timeout: 30_000 });
  });
}
