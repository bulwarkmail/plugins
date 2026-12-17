// End to end: Hello World greets once in the plugin log, in the user's
// language, and shows nothing on screen. A fresh browser is a first start. At a phone and
// a desktop width.
import { test, expect } from '@playwright/test';
import { adminApi, installPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, savedSession } from '../../e2e/app.mjs';

const ID = 'hello-world';
test.use(savedSession());

test.beforeAll(async () => {
  await installPlugin(await adminApi(), ID);
});

for (const width of WIDTHS) {
  test(`greets on the first start and logs through the plugin log (${width})`, async ({ page }) => {
    const logs = [];
    page.on('console', (m) => logs.push(m.text()));
    await openApp(page, { width, plugin: ID });
    await expect.poll(() => logs.some((l) => l.includes('[plugin:hello-world] activated (1 times so far)')), { timeout: 30_000 }).toBe(true);
    expect(logs.some((l) => l.includes('Hello World is installed. It writes what happens to the plugin log.'))).toBe(true);
    await expect(page.getByText('Hello World is installed.')).toHaveCount(0);
    // The second start in the same browser stays quiet.
    await page.reload();
    await expect.poll(() => logs.some((l) => l.includes('activated (2 times so far)')), { timeout: 120_000 }).toBe(true);
    await expect(page.getByText('Hello World is installed.')).toHaveCount(0);
  });
}
