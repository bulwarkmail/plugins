// End to end: the Jitsi buttons are drawn by the event form (no frame), Add
// fills the meeting link from the sidecar, and a server without a sidecar
// says so in plain words. At a phone and a desktop width. The sidecar is
// played by the test (the request goes from the page to /api/jitsi).
import { test, expect } from '@playwright/test';
import { BASE, adminApi, installPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, savedSession } from '../../e2e/app.mjs';

const ID = 'jitsi-meet';
const ROOM = 'https://meet.example.com/planning-1a2b3c4d-0123456789abcdef';
test.use(savedSession());

test.beforeAll(async () => {
  await installPlugin(await adminApi(), ID);
});

async function newEventForm(page) {
  await page.goto(`${BASE}/calendar`, { waitUntil: 'domcontentloaded' });
  const create = page.getByRole('button', { name: /^(New event|Create event|Create)$/ }).filter({ visible: true }).first();
  await create.click({ timeout: 60_000 });
  await expect(page.getByText(/^Create event$/).first()).toBeVisible({ timeout: 30_000 });
}

const button = (page, id) => page.locator(`[data-plugin-event-action="${ID}:${id}"]`).filter({ visible: true }).first();

for (const width of WIDTHS) {
  test(`adds a Jitsi meeting from the event form (${width})`, async ({ page }) => {
    await page.route(/\/api\/jitsi(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ url: ROOM }) }));
    await openApp(page, { width, plugin: ID });
    await newEventForm(page);
    const add = button(page, 'add');
    await expect(add).toHaveText('Add Jitsi meeting', { timeout: 60_000 });
    await expect(page.locator(`iframe[title^="plugin-${ID}"]:not([title$="-background"])`).filter({ visible: true })).toHaveCount(0);
    // A thumb-sized button on a phone.
    if (width < 600) expect((await add.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await add.click();
    await expect(page.locator(`input[value="${ROOM}"]`).first()).toBeVisible({ timeout: 30_000 });
  });

  test(`says the sidecar is missing instead of an HTTP error (${width})`, async ({ page }) => {
    await page.route(/\/api\/jitsi(\?.*)?$/, (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' }));
    await openApp(page, { width, plugin: ID });
    await newEventForm(page);
    await button(page, 'add').click({ timeout: 60_000 });
    await expect(page.getByText('Jitsi isn’t set up on this server. Ask your administrator to set up the Jitsi sidecar.').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/HTTP 404/)).toHaveCount(0);
  });
}
