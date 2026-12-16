// End to end: a newsletter that arrives while the webmail is open gets the
// Newsletter tag (found by its List-Unsubscribe header), and the tag shows
// on its row in the list. At a phone and a desktop width. The test message
// is removed afterwards.
import { test, expect } from '@playwright/test';
import { adminApi, installPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, savedSession } from '../../e2e/app.mjs';
import { deliver, destroy, keywordsOf } from '../../e2e/jmap.mjs';

const ID = 'auto-tag';
test.use(savedSession());
const made = [];

test.beforeAll(async () => {
  await installPlugin(await adminApi(), ID);
});
test.afterAll(async () => { await destroy(made); });

const newsletter = (run) => [
  'From: Store <hello@store.example>',
  'To: alice@example.org',
  `Subject: Winter collection ${run}`,
  `Message-ID: <${run}@store.example>`,
  `Date: ${new Date().toUTCString()}`,
  'List-Unsubscribe: <https://store.example/unsubscribe>',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'New in store this week.',
].join('\n');

for (const width of WIDTHS) {
  test(`tags a newsletter that arrives while the webmail is open (${width})`, async ({ page }) => {
    const run = `at-${width}-${Date.now().toString(36)}`;
    await openApp(page, { width, plugin: ID });
    const id = await deliver(newsletter(run));
    made.push(id);
    await expect.poll(async () => Object.keys(await keywordsOf(id)), { timeout: 90_000 }).toContain('$label:newsletter');
    // The app's own tag, with its name, on the row.
    const row = page.locator('[data-testid="email-list-item"]', { hasText: `Winter collection ${run}` }).first();
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row).toContainText('Newsletter', { timeout: 30_000 });
  });
}
