// End to end against the webmail and the Stalwart test server: contacts are
// seeded over JMAP, the plugin is installed by the admin, and the results
// (sidebar section, reminder, composer, calendar events) are checked in the page and
// on the server.
import { test, expect } from '@playwright/test';
import { BASE, installPlugin, uninstallPlugin, preparePage, signIn, waitForPlugin, shoot } from '../../e2e/helpers.mjs';
import {
  birthdayEvents, createContacts, deleteContacts, deleteEvents, deleteMailWithSubject, eventKey, updateContact,
} from './stalwart.mjs';
import { cachedAdminApi } from './admin-session.mjs';

const ID = 'birthdays';
// Unique per run, so other tests' contacts and leftovers don't interfere.
const RUN = Date.now().toString(36).slice(-5);

function dayFromToday(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return { month: d.getMonth() + 1, day: d.getDate(), iso: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
}
const partial = ({ month, day }, year) => (year ? { year, month, day } : { month, day });

/** The sidebar section the host draws from the plugin's rows (no frame). */
const section = (page) => page.locator('[data-plugin-sidebar-section="birthdays"][data-plugin-sidebar-rows]').filter({ visible: true }).first();
/** The host's header of the section (like Folders and Tags). */
const sectionHeader = (page) => section(page).locator('button[aria-expanded]').first();
const row = (page, name) => section(page).locator('[role="listitem"]', { hasText: name });
/** The row's button, which carries the tooltip. */
const rowButton = (page, name) => row(page, name).locator('[title]').first();

/**
 * The account's synced settings would switch the theme after sign-in; pin
 * the one the test wants, and keep the test from writing settings back to
 * the shared test account.
 */
async function pinTheme(page, theme) {
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() !== 'GET') return route.fulfill({ status: 200, json: { ok: true } });
    const res = await route.fetch();
    const body = await res.json().catch(() => null);
    if (body?.settings) body.settings.theme = theme;
    return route.fulfill({ response: res, json: body ?? {} });
  });
}

async function open(page, theme = 'light') {
  await pinTheme(page, theme);
  await preparePage(page, { theme });
  await signIn(page);
  await waitForPlugin(page, ID);
}

/** Open the notification panel; resolves to its birthday entries. */
async function openPanel(page) {
  await page.locator('[data-notification-bell]').first().click();
  return page.locator('[data-notification-panel] li[data-entry-source="birthdays"]');
}

async function setCalendarOption(page, on) {
  // Settings > Add-ons > the plugin's page, where the host draws the schema's fields.
  await page.goto(`${BASE}/settings/addons`, { waitUntil: 'domcontentloaded' });
  await page.locator('main').getByText('Birthday reminders', { exact: true }).filter({ visible: true }).first().click();
  const toggle = page.getByRole('switch', { name: 'Add birthdays to my calendar' });
  if ((await toggle.getAttribute('aria-checked')) !== String(on)) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', String(on));
  // Plugins run on the app pages, not in Settings: back to the mail.
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await waitForPlugin(page, ID);
}

/** Events of this run's contacts, by contact id. */
async function ourEvents(contactIds) {
  return (await birthdayEvents()).filter((e) => contactIds.includes(eventKey(e)));
}

test.describe('birthday reminders', () => {
  let admin;
  let contactIds = [];

  test.beforeAll(async () => {
    test.setTimeout(20 * 60 * 1000);
    admin = await cachedAdminApi();
    await installPlugin(admin, ID);
  });

  test.afterAll(async () => {
    if (admin) await uninstallPlugin(admin, ID);
  });

  test.afterEach(async () => {
    const leftovers = await ourEvents(contactIds);
    await deleteEvents(leftovers.map((e) => e.id));
    await deleteContacts(contactIds);
    await deleteMailWithSubject(RUN);
    contactIds = [];
  });

  for (const theme of ['light', 'dark']) {
    test(`the sidebar lists upcoming birthdays and reminds of today's (${theme})`, async ({ page }) => {
      contactIds = await createContacts([
        { name: `Ada Today ${RUN}`, email: `ada-${RUN}@example.org`, date: partial(dayFromToday(0), new Date().getFullYear() - 36) },
        { name: `Ben Soon ${RUN}`, email: `ben-${RUN}@example.org`, date: partial(dayFromToday(2)) },
        { name: `Cy Later ${RUN}`, date: partial(dayFromToday(60)) },
      ]);
      await open(page, theme);

      // The host draws the header with the plugin's translated title and the
      // rows like its folders; no frame.
      await expect(sectionHeader(page)).toContainText('Upcoming birthdays', { timeout: 30_000 });
      await expect(sectionHeader(page)).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('iframe[title^="plugin-birthdays"]:not([title$="-background"])').filter({ visible: true })).toHaveCount(0);
      const ada = row(page, `Ada Today ${RUN}`);
      await expect(ada).toContainText(`Ada Today ${RUN}`, { timeout: 30_000 });
      await expect(ada).toContainText('Today');
      await expect(rowButton(page, `Ada Today ${RUN}`)).toHaveAttribute('title', /Today, .*, turns 36\. Send Ada Today .* a birthday greeting/);
      await expect(rowButton(page, `Ben Soon ${RUN}`)).toHaveAttribute('title', /In 2 days/);
      // 60 days ahead is outside the default 30-day window.
      await expect(row(page, `Cy Later ${RUN}`)).toHaveCount(0);

      // The reminders land in the notification panel (and as a toast, or a
      // system notification when the browser allows them).
      // An account with more birthdays due than three gets them summed up in
      // one entry ("Birthdays today: …") instead of one per contact.
      const panel = await openPanel(page);
      await expect(panel.filter({ hasText: `Ada Today ${RUN}` })).toHaveCount(1, { timeout: 30_000 });
      await expect(panel.filter({ hasText: `Ben Soon ${RUN}` })).toHaveCount(1);
      const separate = (await panel.filter({ hasText: `It’s Ada Today ${RUN}’s birthday today` }).count()) === 1;
      await shoot(page, ID, 'reminders', theme);
      await page.keyboard.press('Escape');
      await shoot(page, ID, 'sidebar', theme);

      // Reloading the app does not repeat today's reminders.
      await page.reload();
      await waitForPlugin(page, ID);
      await expect(row(page, `Ada Today ${RUN}`)).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(5000);
      const again = await openPanel(page);
      await expect(again.filter({ hasText: `Ada Today ${RUN}` })).toHaveCount(1);

      // Clicking a reminder for one contact opens a greeting to Ada (a
      // summary only brings the webmail to the front).
      if (!separate) return;
      await again.filter({ hasText: `It’s Ada Today ${RUN}’s birthday today` }).getByRole('button').click();
      await expect(page.locator('input[placeholder="Subject"]')).toHaveValue('Happy birthday, Ada!', { timeout: 20_000 });
      await page.locator('input[placeholder="Subject"]').fill(`Happy birthday, Ada! ${RUN}`);
    });
  }

  for (const theme of ['light', 'dark']) {
    test(`send greeting opens the composer for the contact (${theme})`, async ({ page }) => {
      contactIds = await createContacts([
        { name: `Dora Greet ${RUN}`, email: `dora-${RUN}@example.org`, date: partial(dayFromToday(1)) },
      ]);
      await open(page, theme);
      const dora = row(page, `Dora Greet ${RUN}`);
      await expect(dora).toBeVisible({ timeout: 30_000 });
      await expect(dora).toContainText('Tomorrow');
      // The whole row is the button, like a folder row.
      await rowButton(page, `Dora Greet ${RUN}`).click();

      const subject = page.locator('input[placeholder="Subject"]');
      await expect(subject).toHaveValue('Happy birthday, Dora!', { timeout: 20_000 });
      await expect(page.getByText(`dora-${RUN}@example.org`).first()).toBeVisible();
      await subject.fill(`Happy birthday, Dora! ${RUN}`);
      // Into the message text, so the recipient suggestions close for the screenshot.
      await page.locator('[contenteditable="true"]').first().click();
      await shoot(page, ID, 'greeting', theme);
    });
  }

  test('the section folds like Folders and Tags, and stays folded', async ({ page }) => {
    contactIds = await createContacts([
      { name: `Hal Fold ${RUN}`, email: `hal-${RUN}@example.org`, date: partial(dayFromToday(4)) },
    ]);
    await open(page);
    await expect(row(page, `Hal Fold ${RUN}`)).toBeVisible({ timeout: 30_000 });
    await sectionHeader(page).click();
    await expect(sectionHeader(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(row(page, `Hal Fold ${RUN}`)).toHaveCount(0);
    await page.reload();
    await waitForPlugin(page, ID);
    await expect(sectionHeader(page)).toHaveAttribute('aria-expanded', 'false', { timeout: 30_000 });
    await sectionHeader(page).click();
    await expect(row(page, `Hal Fold ${RUN}`)).toBeVisible({ timeout: 30_000 });
  });

  test('the section shows from the first paint of the next page load', async ({ page }) => {
    contactIds = await createContacts([
      { name: `Ivy Remembered ${RUN}`, email: `ivy-${RUN}@example.org`, date: partial(dayFromToday(6)) },
    ]);
    await open(page);
    await expect(row(page, `Ivy Remembered ${RUN}`)).toBeVisible({ timeout: 30_000 });
    // Hold the contacts back: the remembered rows show without them.
    await page.route('**/jmap**', async (route) => {
      if ((route.request().postData() ?? '').includes('ContactCard/')) await new Promise((r) => setTimeout(r, 15_000));
      await route.continue().catch(() => {});
    });
    await page.reload();
    await expect(row(page, `Ivy Remembered ${RUN}`)).toBeVisible({ timeout: 10_000 });
  });

  test('the section fits a phone screen, in the menu', async ({ page }) => {
    contactIds = await createContacts([
      { name: `Gus Phone ${RUN}`, email: `gus-${RUN}@example.org`, date: partial(dayFromToday(3), 1980) },
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await page.getByRole('button', { name: 'Toggle menu' }).first().click();
    const gus = row(page, `Gus Phone ${RUN}`);
    await expect(gus).toBeVisible({ timeout: 30_000 });
    await expect(rowButton(page, `Gus Phone ${RUN}`)).toHaveAttribute('title', /turns/);
    const box = await rowButton(page, `Gus Phone ${RUN}`).boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    // A thumb-sized row, like the folders on a phone.
    expect(box.height).toBeGreaterThanOrEqual(44);
    await section(page).scrollIntoViewIfNeeded();
    // Let the reminder toast go, it covers the bottom of the menu.
    await page.waitForTimeout(7000);
    await shoot(page, ID, 'phone', 'light');
  });

  test('keeps birthday events in the calendar in step with the contacts', async ({ page }) => {
    const ada = dayFromToday(5);
    const ben = dayFromToday(40);
    contactIds = await createContacts([
      { name: `Eve Calendar ${RUN}`, email: `eve-${RUN}@example.org`, date: partial(ada, 1990) },
      { name: `Finn Calendar ${RUN}`, date: partial(ben) },
    ]);
    const [eve, finn] = contactIds;
    await open(page);
    await setCalendarOption(page, true);
    await expect.poll(async () => (await ourEvents(contactIds)).map((e) => `${e.title}@${e.start.slice(0, 10)}`).sort(), { timeout: 90_000 })
      .toEqual([`Eve Calendar ${RUN}’s birthday@${ada.iso}`, `Finn Calendar ${RUN}’s birthday@${ben.iso}`]);
    for (const e of await ourEvents(contactIds)) {
      expect(e.showWithoutTime).toBe(true);
    }

    // Another sync (a reload) adds nothing.
    await page.goto(`${BASE}/`);
    await waitForPlugin(page, ID);
    await page.waitForTimeout(8000);
    expect(await ourEvents(contactIds)).toHaveLength(2);

    // The calendar shows the event.
    await page.goto(`${BASE}/calendar`);
    await expect(page.getByText(`Eve Calendar ${RUN}’s birthday`).first()).toBeVisible({ timeout: 30_000 });
    await shoot(page, ID, 'calendar', 'light');

    // Eve's birthday moves, Finn is deleted: after the next check the
    // event moves and Finn's goes.
    const moved = dayFromToday(7);
    await updateContact(eve, { 'anniversaries/a1/date': { '@type': 'PartialDate', year: 1990, month: moved.month, day: moved.day } });
    await deleteContacts([finn]);
    await page.goto(`${BASE}/`);
    await waitForPlugin(page, ID);
    await expect.poll(async () => (await ourEvents(contactIds)).map((e) => `${eventKey(e)}@${e.start.slice(0, 10)}`), { timeout: 90_000 })
      .toEqual([`${eve}@${moved.iso}`]);

    // Turning the option off removes the events.
    await setCalendarOption(page, false);
    await expect.poll(async () => (await ourEvents(contactIds)).length, { timeout: 90_000 }).toBe(0);
  });

  test('removing the plugin takes its birthday events out of the calendar', async ({ page }) => {
    // The app removes a plugin only once two answers at least a minute apart
    // say it is gone (lib/plugin-gone.ts), and asks at most once a minute.
    test.setTimeout(420_000);
    contactIds = await createContacts([{ name: `Kai Uninstall ${RUN}`, date: partial(dayFromToday(9)) }]);
    await open(page);
    await setCalendarOption(page, true);
    await expect.poll(async () => (await ourEvents(contactIds)).length, { timeout: 90_000 }).toBe(1);
    await uninstallPlugin(admin, ID);
    try {
      // The open app finds the plugin gone at its next policy refresh, which
      // the tab coming back into view starts (at most once a minute).
      await expect.poll(async () => {
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))).catch(() => {});
        return (await ourEvents(contactIds)).length;
      }, { timeout: 300_000, intervals: [15_000] }).toBe(0);
    } finally {
      await installPlugin(admin, ID);
    }
  });
});
