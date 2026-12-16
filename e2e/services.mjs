// End-to-end steps for the plugins that connect an account on another
// service (immich, papra, paperless, nextcloud): the plugin's settings page,
// the app's Connect dialog, the app's list of connected accounts with its
// Disconnect, the composer's Attach menu and a reader attachment's menu.

import { expect } from '@playwright/test';
import { BASE } from './helpers.mjs';

/** Every frame the plugin has on the page, as Playwright frames. */
export async function pluginFrames(page, plugin) {
  const out = [];
  for (const el of await page.locator(`iframe[data-plugin-frame="${plugin}"], iframe[title^="plugin-${plugin}"]`).elementHandles()) {
    const f = await el.contentFrame().catch(() => null);
    if (f) out.push(f);
  }
  return out;
}

/** The first of the plugin's frames that shows `selector` (waits for it). */
export async function frameWith(page, plugin, selector, timeout = 60_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const f of await pluginFrames(page, plugin)) {
      if (await f.locator(selector).first().isVisible().catch(() => false)) return f;
    }
    await page.waitForTimeout(300);
  }
  throw new Error(`no frame of ${plugin} shows ${selector}`);
}

/** How many of the plugin's frames show `selector` now. */
export async function framesShowing(page, plugin, selector) {
  let n = 0;
  for (const f of await pluginFrames(page, plugin)) {
    if (await f.locator(selector).first().isVisible().catch(() => false)) n++;
  }
  return n;
}

/**
 * Settings, the plugin's own page, once the plugin runs (its hooks, such as
 * onDisconnect, are only heard from then on).
 */
export async function openPluginSettings(page, plugin) {
  const activated = page.waitForEvent('console', { predicate: (m) => m.text().includes(`"${plugin}" activated`), timeout: 180_000 });
  await page.goto(`${BASE}/settings/${encodeURIComponent(`plugin:${plugin}`)}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator(`[data-plugin-page="${plugin}"]`).filter({ visible: true }).first()).toBeVisible({ timeout: 90_000 });
  await activated;
}

/** The app's Connect dialog: type the key (and the server when asked) and connect. */
export async function fillConnectDialog(page, { title, key, server }) {
  const dialog = page.getByRole('dialog').filter({ hasText: title }).filter({ visible: true }).last();
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  if (server) {
    const field = dialog.getByLabel('Server address');
    if (await field.count()) await field.fill(server);
  }
  await dialog.locator('input[type="password"]').fill(key);
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}

/** The account in the app's "Connected accounts" list on the plugin's settings page. */
export function connectedAccount(page, host) {
  return page.locator(`[data-plugin-page] #accounts, [data-plugin-page] [id$="accounts"]`).filter({ hasText: host }).first();
}

/** Disconnect what an earlier, broken run left connected. */
export async function disconnectLeftovers(page) {
  const buttons = page.getByRole('button', { name: 'Disconnect' });
  await page.waitForTimeout(3000);
  while (await buttons.count()) {
    await buttons.first().click();
    await page.waitForTimeout(2500);
  }
}

/**
 * Disconnect it there. `whileBusy` runs right after the click, while the
 * plugin's onDisconnect may still run (a toast it shows doesn't wait for the
 * end); resolves once the row is gone.
 */
export async function disconnectAccount(page, whileBusy) {
  await page.getByRole('button', { name: 'Disconnect' }).first().click();
  if (whileBusy) await whileBusy();
  await expect(page.getByRole('button', { name: 'Disconnect' })).toHaveCount(0, { timeout: 30_000 });
}

/** A new message; resolves to its composer. */
export async function compose(page) {
  await page.keyboard.press('Escape').catch(() => {});
  await page.locator('[data-testid="compose-button"], [data-tour="compose-button"], [data-rail-compose]').filter({ visible: true }).first().click();
  const composer = page.locator('[data-testid="email-composer"]').first();
  await expect(composer).toBeVisible({ timeout: 60_000 });
  return composer;
}

/** The composer's Attach menu, then one of its entries. */
export async function attachFrom(page, label) {
  await page.locator('[data-testid="composer-attach-menu"]').filter({ visible: true }).first().click();
  await page.getByRole('menuitem', { name: label }).filter({ visible: true }).first().click();
}

/** Throw the draft away. */
export async function discardDraft(page) {
  const discard = page.locator('[data-testid="composer-discard"]').filter({ visible: true }).first();
  if (!(await discard.count())) return;
  await discard.click();
  const yes = page.getByRole('dialog').getByRole('button', { name: /^(Discard|Delete)/ }).filter({ visible: true }).first();
  if (await yes.count()) await yes.click();
  await page.getByText('Draft discarded').first().waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => {});
}

/**
 * Open a message of the inbox by its subject: in the list as it is, else in
 * one of the category tabs (category-tabs sorts the inbox).
 */
export async function openInboxMessage(page, subject) {
  const row = page.locator('[data-testid="email-list-item"]', { hasText: subject }).filter({ visible: true }).first();
  await page.locator('[data-testid="email-list-item"]').first().waitFor({ timeout: 60_000 });
  if (!(await row.isVisible().catch(() => false))) {
    const tabs = page.getByRole('tablist', { name: 'Inbox categories' }).getByRole('tab');
    for (let i = 0; i < await tabs.count() && !(await row.isVisible().catch(() => false)); i++) {
      await tabs.nth(i).click();
      await page.waitForTimeout(1500);
    }
  }
  await row.click();
  await expect(page.getByRole('heading', { name: subject }).first()).toBeVisible({ timeout: 60_000 });
}

/** A reader attachment's plugin menu, by file name; resolves once it is open. */
export async function attachmentMenu(page, file) {
  const att = page.locator('[data-testid="attachment"]').filter({ hasText: file }).filter({ visible: true }).first();
  await att.scrollIntoViewIfNeeded();
  await att.hover();
  await att.locator('[data-attachment-plugin-menu]').first().click();
}

/** A toast with this text. */
export function toast(page, text) {
  return page.getByText(text, { exact: false }).filter({ visible: true }).first();
}
