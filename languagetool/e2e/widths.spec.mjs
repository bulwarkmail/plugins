// The main flow at a phone and a desktop width: an underline in the
// composer, a suggestion put in with a tap, a word added to the dictionary
// from the popup (its underline goes without a reload) and listed in the
// plugin's settings.
//
// Runs against the LanguageTool server the webmail's admin config already
// names when LT_MOCK_URL points at it (the polish rig's mock on
// http://localhost:18098/languagetool); otherwise it starts mock-server.mjs
// as the other specs do. See common.mjs for what the webmail needs.

import { test, expect } from '@playwright/test';
import { adminApi, installPlugin, setPluginConfig } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, savedSession } from '../../e2e/app.mjs';
import { ID, MOCK_PORT, MOCK_URL, composeWith, configure, enableProofreading, ui, webmailUp } from './common.mjs';
import { startMock } from './mock-server.mjs';

const TEXT = 'I will recieve teh files tomorrow.';
let mock = null;

test.use(savedSession());

test.beforeAll(async () => {
  test.skip(!(await webmailUp()), 'the webmail is not running (BULWARK_URL)');
  if (!process.env.LT_MOCK_URL) mock = await startMock(MOCK_PORT);
  const api = await adminApi();
  await installPlugin(api, ID);
  await configure(api, { serverUrl: MOCK_URL });
});

test.afterAll(async () => {
  await mock?.close();
});

// Words this spec added: gone again, so the next run sees the underline.
test.afterEach(async ({ page }) => {
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('plugin:languagetool:') && k.endsWith(':dictionary')) localStorage.removeItem(k);
  }).catch(() => {});
});

for (const width of WIDTHS) {
  test(`puts a suggestion in and adds a word to the dictionary (${width})`, async ({ page }) => {
    await openApp(page, { width, plugin: ID });
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    await enableProofreading(page);
    await composeWith(page, TEXT);

    // A tap on the underline opens the popup; a suggestion goes into the text.
    const teh = ui.issue(page, { kind: 'spelling', text: 'teh' });
    await expect(teh).toBeVisible({ timeout: 60_000 });
    await teh.click();
    const popup = ui.popup(page);
    await expect(popup).toBeVisible();
    await page.screenshot({ path: `test-results/languagetool-popup-${width}.png` });
    await ui.replacement(popup, 'the').click();
    await expect(ui.editor(page)).toContainText('recieve the files');

    // Add to dictionary: the plugin hears its own write and the underline goes.
    const recieve = ui.issue(page, { kind: 'spelling', text: 'recieve' });
    await expect(recieve).toBeVisible({ timeout: 30_000 });
    await recieve.click();
    await ui.addToDictionary(ui.popup(page)).click();
    await expect(recieve).toHaveCount(0, { timeout: 15_000 });

    // The plugin's settings list it (the section reads the same storage).
    await page.goto(`${new URL(page.url()).origin}/settings/plugin:${ID}`, { waitUntil: 'domcontentloaded' });
    const frame = page.frameLocator(`iframe[title*="LanguageTool"]`).first();
    await expect(frame.getByText('recieve', { exact: true })).toBeVisible({ timeout: 60_000 });
  });
}

test.afterAll(async () => {
  // Back to the admin settings the rig had: only the server.
  if (!process.env.LT_MOCK_URL) return;
  const api = await adminApi();
  await setPluginConfig(api, ID, 'serverUrl', MOCK_URL);
});
