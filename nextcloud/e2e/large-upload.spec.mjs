import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { test, expect } from '@playwright/test';
import { installPlugin, uninstallPlugin, setPluginConfig, preparePage, signIn, waitForPlugin, shoot, REPO } from '../../e2e/helpers.mjs';
import { NC_URL, PLUGIN, admin, davPath, ensureConnected, findMail, ncFetch, openComposer, pluginFrame } from './nc-helpers.mjs';

// Files over the mail server's 50 MB, and one under it: they go to Nextcloud
// in chunks while the user writes, and the message gets a Download button
// for each. One taken out half way leaves nothing in Nextcloud.
const SCRATCH = path.resolve(REPO, '..', 'plugin-audit-data', 'scratch-nextcloud');
const MB = 1024 * 1024;

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test.describe.serial('large attachments', () => {
  let api;
  const stamp = Date.now();
  const big = { name: 'Product film.mp4', bytes: crypto.randomBytes(60 * MB) };
  const small = { name: 'Floor plans.pdf', bytes: crypto.randomBytes(12 * MB) };
  const folder = `/Mail attachments/${today()}`;
  const onDisk = ({ name }) => path.join(SCRATCH, name);

  test.beforeAll(async () => {
    test.setTimeout(30 * 60_000);
    fs.mkdirSync(SCRATCH, { recursive: true });
    for (const file of [big, small]) {
      fs.writeFileSync(onDisk(file), file.bytes);
      // Left over from a run that stopped half way.
      await ncFetch(davPath(`${folder}/${file.name}`), { method: 'DELETE' });
    }
    api = await admin();
    await installPlugin(api, PLUGIN);
    await setPluginConfig(api, PLUGIN, 'serverUrl', NC_URL);
  });
  test.afterAll(async () => {
    for (const file of [big, small]) {
      fs.rmSync(onDisk(file), { force: true });
      await ncFetch(davPath(`${folder}/${file.name}`), { method: 'DELETE' }).catch(() => {});
    }
    if (api) await uninstallPlugin(api, PLUGIN);
  });

  test('upload while writing, and send Download buttons', async ({ page }) => {
    test.setTimeout(10 * 60_000);
    await preparePage(page, { theme: 'light' });
    await signIn(page);
    await waitForPlugin(page, PLUGIN);
    await ensureConnected(page, 'light');
    await openComposer(page);

    await page.locator('input[type="file"]').first().setInputFiles([onDisk(big), onDisk(small)]);
    const dialog = page.getByRole('dialog').filter({ hasText: 'Large attachment' });
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    const offer = await pluginFrame(page, 'text=The mail server takes at most');
    await expect(offer.getByText(big.name)).toBeVisible();
    await expect(offer.getByText(small.name)).toBeVisible();
    // Mail can't take it, so there is no "Attach as usual".
    await expect(dialog.getByRole('button', { name: 'Attach as usual' })).toHaveCount(0);
    await shoot(page, PLUGIN, 'large-offer', 'light');
    await dialog.getByRole('button', { name: 'Upload and add link' }).click();
    await expect(dialog).toBeHidden();

    const editor = page.locator('.ProseMirror').first();
    await editor.click();
    await page.keyboard.type('Hi Bob, here are the files.');
    await expect(page.getByTestId('composer-attachments')).toContainText(/\d+%/);
    await shoot(page, PLUGIN, 'large-progress', 'light');
    const block = editor.locator('.linked-files');
    await expect(block.locator('[data-file-link]')).toHaveCount(2, { timeout: 5 * 60_000 });
    await expect(page.getByTestId('composer-attachments')).toHaveCount(0);
    await expect(editor).toContainText('Hi Bob, here are the files.');
    await shoot(page, PLUGIN, 'large-link', 'light');

    const subject = `Large files ${stamp}`;
    await page.getByPlaceholder('Recipient email addresses').fill('alice@example.org');
    await page.getByPlaceholder('Recipient email addresses').press('Enter');
    await page.getByRole('textbox', { name: 'Subject' }).fill(subject);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const mail = await findMail(subject);
    // Nothing but the logo and an icon for each file type, inside the text.
    expect(mail.attachments.map((a) => a.disposition)).toEqual(['inline', 'inline', 'inline']);
    expect(mail.allText).not.toContain('data:image');
    // What the recipient's buttons download is what was attached.
    const links = [...mail.allText.matchAll(/href="(http[^"]+\/s\/\w+\/download)"/g)].map((m) => m[1]);
    expect(links).toHaveLength(2);
    for (const [i, file] of [big, small].entries()) {
      const got = Buffer.from(await (await fetch(links[i])).arrayBuffer());
      expect(got.equals(file.bytes)).toBe(true);
    }
  });

  test('taking the file out while it uploads leaves nothing in Nextcloud', async ({ page }) => {
    test.setTimeout(5 * 60_000);
    await ncFetch(davPath(`${folder}/${big.name}`), { method: 'DELETE' });
    await preparePage(page, { theme: 'light' });
    await signIn(page);
    await waitForPlugin(page, PLUGIN);
    await openComposer(page);
    await page.locator('input[type="file"]').first().setInputFiles(onDisk(big));
    const dialog = page.getByRole('dialog').filter({ hasText: 'Large attachment' });
    await dialog.getByRole('button', { name: 'Upload and add link' }).click({ timeout: 30_000 });
    const chips = page.getByTestId('composer-attachments');
    await expect(chips).toContainText(/\d+%/);
    await chips.getByRole('button', { name: 'Cancel upload' }).click();
    await expect(chips).toHaveCount(0);
    const uploads = async () => (await (await ncFetch(`/remote.php/dav/uploads/alice`, { method: 'PROPFIND', headers: { Depth: '1' } })).text()).includes('bulwark-');
    await expect.poll(uploads, { timeout: 60_000 }).toBe(false);
    expect((await ncFetch(davPath(`${folder}/${big.name}`), { method: 'PROPFIND', headers: { Depth: '0' } })).status).toBe(404);
    await expect(page.locator('.linked-files')).toHaveCount(0);
  });
});
