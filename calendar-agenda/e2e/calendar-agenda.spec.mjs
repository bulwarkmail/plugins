// End to end: the agenda as sidebar rows the webmail draws, and moved to the
// top bar in the settings without a reload. At a phone and a desktop width.
// Needs an upcoming event in the account (the rig seeds "Team standup").
import { test, expect } from '@playwright/test';
import { BASE, adminApi, installPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, openDrawer, savedSession, sidebarRows } from '../../e2e/app.mjs';
import { createEvents, dayFromNow, deleteEvents, eventsTitled } from '../../e2e/calendar.mjs';

const ID = 'calendar-agenda';
const EVENT = process.env.AGENDA_EVENT || 'Team standup';
test.use({ ...savedSession(), timezoneId: 'Europe/Berlin' });

test.beforeAll(async () => {
  await installPlugin(await adminApi(), ID);
});

/** The place setting, changed on the plugin's settings page. */
async function setPlace(page, label) {
  await page.goto(`${BASE}/settings/addons`, { waitUntil: 'domcontentloaded' });
  await page.locator('main').getByText(/^Calendar agenda$/i).filter({ visible: true }).first().click();
  const select = page.getByLabel('Widget position', { exact: true });
  await select.selectOption({ label });
}

for (const width of WIDTHS) {
  test(`lists upcoming events in the sidebar and moves to the top bar without a reload (${width})`, async ({ page }) => {
    await openApp(page, { width, plugin: ID, path: '/mail/folder/inbox' });
    await setPlace(page, 'Left sidebar');
    await page.goto(`${BASE}/mail/folder/inbox`, { waitUntil: 'domcontentloaded' });
    if (width < 600) await openDrawer(page);
    const section = sidebarRows(page, ID);
    await expect(section.locator('button[aria-expanded]').first()).toContainText('Agenda', { timeout: 60_000 });
    const row = section.locator('[role="listitem"]', { hasText: EVENT }).first();
    await expect(row).toBeVisible({ timeout: 60_000 });
    // Time on the 24 hour clock, no caps day headings, no frame.
    await expect(row).toContainText(/\d\d:\d\d/);
    await expect(page.locator(`iframe[title^="plugin-${ID}"]:not([title$="-background"])`).filter({ visible: true })).toHaveCount(0);

    // No reload: the bar comes on the settings page itself, the rows go.
    await setPlace(page, 'Top banner');
    const banner = page.locator(`[data-plugin-iframe-slot="${ID}:app-top-banner"] iframe`).first();
    await expect(banner).toBeVisible({ timeout: 60_000 });
    await expect(page.frameLocator(`[data-plugin-iframe-slot="${ID}:app-top-banner"] iframe`).getByText(EVENT).first()).toBeVisible({ timeout: 30_000 });
    expect((await banner.boundingBox()).height).toBeLessThan(80);
    await expect(sidebarRows(page, ID)).toHaveCount(0);

    await setPlace(page, 'Left sidebar');
  });

  test(`groups the rows under Tomorrow and opens the clicked event (${width})`, async ({ page }) => {
    const title = `Agenda e2e ${width}`;
    await deleteEvents(await eventsTitled(title));
    const [id] = await createEvents([{ title, start: `${dayFromNow(1)}T10:00:00` }]);
    try {
      await openApp(page, { width, plugin: ID, path: '/mail/folder/inbox' });
      if (width < 600) await openDrawer(page);
      const group = sidebarRows(page, ID).locator('[data-plugin-sidebar-group]', { hasText: 'Tomorrow' }).first();
      const row = group.locator('[role="listitem"]', { hasText: title }).first();
      await expect(row).toBeVisible({ timeout: 90_000 });
      await row.click();
      await expect(page).toHaveURL(new RegExp(`/calendar/event/${id}`), { timeout: 30_000 });
      await expect(page.getByText(title).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });
    } finally {
      await deleteEvents([id]);
    }
  });
}
