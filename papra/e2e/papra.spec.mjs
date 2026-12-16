// Papra end to end, at a phone and a desktop width: connect in Settings with
// the app's Connect dialog, pick the organization there, attach a document
// from the picker to a new message, save a received attachment into the
// organization picked, then Disconnect in the app's list, which keeps the key
// in Papra and says so.
//
// Needs a webmail with the plugin installed, its admin server URL set to the
// rig's Papra mock (http://localhost:18098/papra, key test-papra-token, two
// organizations) and that origin in PLUGIN_PROXY_PRIVATE_ORIGINS, plus the
// rig's "Invoice 2026-10 attached" mail with invoice-2026-10.pdf.
// Env: BULWARK_URL, BULWARK_USER_STATE, PAPRA_KEY, PAPRA_MOCK.

import { expect, test } from '@playwright/test';
import { WIDTHS, openApp, savedSession } from '../../e2e/app.mjs';
import {
  attachFrom, attachmentMenu, compose, discardDraft, disconnectAccount, disconnectLeftovers, fillConnectDialog, frameWith,
  openInboxMessage, openPluginSettings, toast,
} from '../../e2e/services.mjs';

const ID = 'papra';
const KEY = process.env.PAPRA_KEY || 'test-papra-token';
const MOCK = process.env.PAPRA_MOCK || 'http://localhost:18098';
const HOME = 'org_mock000000000000000002';

/** Uploads into an organization among the last requests the Papra mock logged (other runs share the mock: count, don't reset). */
async function uploadsTo(org) {
  const res = await fetch(`${MOCK}/__requests`);
  const list = await res.json();
  return (Array.isArray(list) ? list : list.requests ?? []).filter((r) => r.method === 'POST' && String(r.path).includes(`/organizations/${org}/documents`));
}

test.use(savedSession());

for (const width of WIDTHS) {
  test(`connect, pick the organization, attach and save, disconnect (${width})`, async ({ page }) => {
    await openApp(page, { width, plugin: ID });
    await openPluginSettings(page, ID);
    await disconnectLeftovers(page);

    const row = await frameWith(page, ID, 'button:has-text("Connect Papra")');
    await expect(row.getByText('Papra account')).toBeVisible();
    await row.getByRole('button', { name: 'Connect Papra' }).click();
    await fillConnectDialog(page, { title: 'Connect Papra', key: KEY });
    await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible({ timeout: 30_000 });

    // Two organizations: the row that's left picks where saves go.
    const organization = await frameWith(page, ID, 'select');
    await organization.locator('select').selectOption({ label: 'Home' });

    // The picker lists Home's documents and attaches the picked one.
    await page.goto(page.url().replace(/\/settings.*/, '/mail/folder/inbox'), { waitUntil: 'domcontentloaded' });
    await compose(page);
    await attachFrom(page, 'From Papra');
    const picker = await frameWith(page, ID, '[role="listitem"]');
    await picker.locator('[role="listitem"]', { hasText: 'Tax return 2025.pdf' }).click();
    await page.getByRole('button', { name: 'Attach 1' }).click();
    await expect(page.locator('[data-testid="email-composer"]').getByText('Tax return 2025.pdf').first()).toBeVisible({ timeout: 60_000 });
    await discardDraft(page);

    // Save to Papra on a received attachment: the dialog starts on Home.
    const before = (await uploadsTo(HOME)).length;
    await openInboxMessage(page, 'Invoice 2026-10 attached');
    await attachmentMenu(page, 'invoice-2026-10');
    await page.getByRole('menuitem', { name: 'Save to Papra' }).click();
    const save = await frameWith(page, ID, 'select');
    await expect(save.locator('select')).toHaveValue(HOME);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(toast(page, 'is in Papra')).toBeVisible({ timeout: 30_000 });
    expect((await uploadsTo(HOME)).length).toBe(before + 1);

    await openPluginSettings(page, ID);
    await disconnectAccount(page, () => expect(toast(page, 'The API key is still in Papra')).toBeVisible({ timeout: 15_000 }));
    await frameWith(page, ID, 'button:has-text("Connect Papra")', 30_000);
  });
}
