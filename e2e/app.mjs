// Opening the webmail for a plugin's end-to-end test, at a phone or a desktop
// width. Uses a saved sign-in when BULWARK_USER_STATE names one (a Playwright
// storage state file; the mail server limits sign-ins), else signs in through
// the login form.
//
//   test.use(savedSession());
//   for (const width of WIDTHS) test(`... (${width})`, async ({ page }) => { await openApp(page, { width, plugin: 'email-stats' }); ... });

import { expect } from '@playwright/test';
import { BASE, preparePage, signIn, waitForPlugin } from './helpers.mjs';

/** The widths every main flow runs at: a phone and a desktop. */
export const WIDTHS = [390, 1280];

export function savedSession() {
  return process.env.BULWARK_USER_STATE ? { storageState: process.env.BULWARK_USER_STATE } : {};
}

/** The mail view at `width`, signed in, with `plugin` running. */
export async function openApp(page, { width = 1280, plugin, path = '/mail/folder/inbox', theme = 'light' } = {}) {
  await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
  await preparePage(page, { theme });
  // The sandbox logs each plugin once its activate() has run and its hooks are in.
  const activated = plugin ? page.waitForEvent('console', { predicate: (m) => m.text().includes(`"${plugin}" activated`), timeout: 180_000 }) : null;
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  // A signed-out browser is sent to the login page by the app once it has
  // loaded, not by the server: wait until it is either there or in the app.
  await page.waitForFunction(() => location.pathname.includes('/login')
    || !!document.querySelector('[data-tour="compose-button"], [data-rail-compose], #message-list'), null, { timeout: 120_000 });
  if (new URL(page.url()).pathname.includes('/login')) {
    await signIn(page);
    if (path !== '/') await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  }
  if (plugin) {
    await waitForPlugin(page, plugin, 120_000);
    await activated;
  }
}

/** On a phone, the drawer with the folders and the plugins' sidebar sections. */
export async function openDrawer(page) {
  // Right after a navigation the header may not be drawn yet: wait for its toggle.
  const toggle = page.getByRole('button', { name: 'Toggle menu' }).filter({ visible: true }).first();
  if (await toggle.waitFor({ timeout: 30_000 }).then(() => true, () => false)) await toggle.click();
}

/** A plugin's sidebar section drawn by the host from rows (api.ui.setSidebarSection). */
export function sidebarRows(page, plugin) {
  return page.locator(`[data-plugin-sidebar-section="${plugin}"][data-plugin-sidebar-rows]`).filter({ visible: true }).first();
}

/** A row of such a section by its label, and the detail at its end. */
export async function expectRow(page, plugin, label, detail) {
  const row = sidebarRows(page, plugin).locator('[role="listitem"]', { hasText: label }).first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  if (detail !== undefined) await expect(row).toContainText(detail);
  return row;
}

/** Open a message of the list by its subject, scrolling the list down to it. */
export async function openMessage(page, subject) {
  const row = page.locator('[data-testid="email-list-item"]', { hasText: subject }).first();
  await page.locator('[data-testid="email-list-item"]').first().waitFor({ timeout: 60_000 });
  for (let i = 0; i < 8 && !(await row.isVisible().catch(() => false)); i++) {
    await page.locator('[data-testid="email-list-item"]').last().evaluate((el) => el.scrollIntoView({ block: 'end' })).catch(() => {});
    await page.waitForTimeout(800);
  }
  await row.click();
  await expect(page.getByRole('heading', { name: subject }).first()).toBeVisible({ timeout: 60_000 });
}
