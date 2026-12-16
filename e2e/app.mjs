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
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  if (new URL(page.url()).pathname.includes('/login')) {
    await signIn(page);
    if (path !== '/') await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  }
  if (plugin) await waitForPlugin(page, plugin, 120_000);
}

/** On a phone, the drawer with the folders and the plugins' sidebar sections. */
export async function openDrawer(page) {
  const toggle = page.getByRole('button', { name: 'Toggle menu' }).filter({ visible: true }).first();
  if (await toggle.count()) await toggle.click();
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

/** Open a message of the list by its subject. */
export async function openMessage(page, subject) {
  await page.locator('[data-testid="email-list-item"]', { hasText: subject }).first().click();
  await expect(page.getByRole('heading', { name: subject }).first()).toBeVisible({ timeout: 60_000 });
}
