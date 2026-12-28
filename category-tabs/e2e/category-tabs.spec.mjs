// End to end: the inbox tabs in the running webmail against Stalwart, at
// desktop (1280) and phone (390) width.
//
// Each test imports its own messages into alice's inbox over JMAP and removes
// them again. The plugin's settings are kept with the account, so a test that
// changes them puts them back.

import { test, expect } from '@playwright/test';
import { adminApi, installPlugin, preparePage, signIn, uninstallPlugin, waitForPlugin } from '../../e2e/helpers.mjs';

const ID = 'category-tabs';
const STALWART = 'http://localhost:18025';
const ALICE = 'Basic ' + Buffer.from('alice@example.org:test-pass-123').toString('base64');
const RUN = Date.now().toString(36);

test.describe.configure({ mode: 'serial' });

async function jmap(methodCalls, using = ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail']) {
  const res = await fetch(`${STALWART}/jmap/`, {
    method: 'POST',
    headers: { Authorization: ALICE, 'Content-Type': 'application/json' },
    body: JSON.stringify({ using, methodCalls }),
  });
  if (!res.ok) throw new Error(`JMAP HTTP ${res.status}`);
  return (await res.json()).methodResponses;
}

async function session() {
  return (await fetch(`${STALWART}/jmap/session`, { headers: { Authorization: ALICE } })).json();
}

async function importMail({ subject, from }) {
  const s = await session();
  const accountId = s.primaryAccounts['urn:ietf:params:jmap:mail'];
  const [[, boxes]] = await jmap([['Mailbox/get', { accountId, properties: ['role'] }, '0']]);
  const inbox = boxes.list.find((b) => b.role === 'inbox').id;
  const [, name, email] = /^(.*?)\s*<(.+)>$/.exec(from);
  const now = new Date().toISOString();
  const [[, result]] = await jmap([['Email/set', { accountId, create: { m: {
    mailboxIds: { [inbox]: true }, keywords: {}, from: [{ name, email }], to: [{ name: 'Alice', email: 'alice@example.org' }],
    subject, receivedAt: now, sentAt: now, messageId: [`${RUN}.${Math.random().toString(36).slice(2)}@ct.test`],
    bodyValues: { b: { value: 'Hello.' } }, textBody: [{ partId: 'b', type: 'text/plain' }],
  } } }, '0']]);
  if (!result.created?.m) throw new Error(`import failed: ${JSON.stringify(result)}`);
  return result.created.m.id;
}

async function destroyMail(ids) {
  const s = await session();
  await jmap([['Email/set', { accountId: s.primaryAccounts['urn:ietf:params:jmap:mail'], destroy: ids }, '0']]).catch(() => {});
}

/** The active Sieve script's text, '' when there is none. */
async function activeSieve() {
  const s = await session();
  const accountId = s.primaryAccounts['urn:ietf:params:jmap:sieve'] ?? s.primaryAccounts['urn:ietf:params:jmap:mail'];
  const [[, got]] = await jmap([['SieveScript/get', { accountId, ids: null }, '0']], ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:sieve']);
  const active = got.list.find((x) => x.isActive);
  if (!active) return '';
  const url = s.downloadUrl.replace(/^https?:\/\/[^/]+/, STALWART).replace('{accountId}', accountId)
    .replace('{blobId}', active.blobId).replace('{name}', 'script').replace('{type}', 'text/plain');
  return (await fetch(url, { headers: { Authorization: ALICE } })).text();
}

async function startApp(page) {
  await preparePage(page);
  await signIn(page);
  await waitForPlugin(page, ID);
  const allow = page.getByRole('button', { name: 'Allow', exact: true });
  if (await allow.isVisible({ timeout: 3000 }).catch(() => false)) await allow.click();
}

const strip = (page) => page.getByRole('tablist', { name: 'Inbox categories' });
const tab = (page, name) => strip(page).getByRole('tab', { name: new RegExp(`^${name}`) });
const settingsFrame = (page) => page.frameLocator('iframe[title^="Inbox Category Tabs"]').first();

async function openSettings(page) {
  await page.goto(`${page.url().split('/').slice(0, 3).join('/')}/settings/plugin:${ID}`, { waitUntil: 'domcontentloaded' });
  await expect(settingsFrame(page).getByRole('combobox', { name: 'Sort mail' })).toBeVisible({ timeout: 60_000 });
}

let admin;
let mail = [];
const SOCIAL = `Anna tagged you in a photo ${RUN}`;
const PROMO = `Winter boots ${RUN}`;

test.beforeAll(async () => {
  test.setTimeout(10 * 60_000);
  admin = await adminApi();
  for (let attempt = 0; ; attempt++) {
    try {
      await installPlugin(admin, ID);
      break;
    } catch (err) {
      if (attempt >= 4) throw err;
      await new Promise((r) => setTimeout(r, 2000 + Math.random() * 3000));
    }
  }
  mail = [
    await importMail({ subject: SOCIAL, from: 'Friendbook <notify@friendbook.example>' }),
    await importMail({ subject: PROMO, from: 'Shoe Store <deals@shoestore.example>' }),
  ];
});

test.afterAll(async () => {
  await destroyMail(mail);
  if (admin) {
    await uninstallPlugin(admin, ID);
    await admin.dispose();
  }
});

test('desktop: Social and Promotions find their mail out of the box; hiding a tab takes it off the strip', async ({ page }) => {
  await startApp(page);
  await expect(tab(page, 'Primary')).toHaveAttribute('aria-selected', 'true', { timeout: 60_000 });
  await expect(page.getByText(SOCIAL, { exact: true })).toHaveCount(0);

  await tab(page, 'Social').click();
  await expect(page.getByText(SOCIAL, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(PROMO, { exact: true })).toHaveCount(0);
  await tab(page, 'Promotions').click();
  await expect(page.getByText(PROMO, { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  // Settings: the switch hides Social; the strip follows without a reload of the page.
  await openSettings(page);
  await settingsFrame(page).getByRole('switch', { name: 'Show Social' }).click();
  await page.goBack();
  await expect(tab(page, 'Primary')).toBeVisible({ timeout: 60_000 });
  await expect(tab(page, 'Social')).toHaveCount(0);
  await openSettings(page);
  await settingsFrame(page).getByRole('switch', { name: 'Show Social' }).click();
  await page.goBack();
  await expect(tab(page, 'Social')).toBeVisible({ timeout: 60_000 });
});

test('desktop: sorting as mail arrives writes the Sieve section, and switching back takes it out', async ({ page }) => {
  await startApp(page);
  await openSettings(page);
  const mode = settingsFrame(page).getByRole('combobox', { name: 'Sort mail' });
  await mode.selectOption('sieve');
  await expect.poll(activeSieve, { timeout: 60_000 }).toContain('# BEGIN category-tabs');
  // Mailing-list headers can be tested on the server only.
  await settingsFrame(page).getByRole('button', { name: 'Promotions', exact: true }).click();
  await expect(settingsFrame(page).getByRole('switch', { name: 'Mailing lists and bulk mail' })).toBeVisible();
  await mode.selectOption('search');
  await expect.poll(activeSieve, { timeout: 60_000 }).not.toContain('# BEGIN category-tabs');
});

test.describe('phone (390)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('phone: a picked tab is scrolled fully into view, and the strip says when there is more', async ({ page }) => {
    await startApp(page);
    await expect(tab(page, 'Primary')).toBeVisible({ timeout: 60_000 });
    const list = strip(page);
    const box = await list.boundingBox();
    // Four tabs don't fit 390: the end has a scroll button.
    await expect(page.getByTestId('category-tabs-scroll-end')).toBeVisible();
    await tab(page, 'Updates').click();
    await expect(tab(page, 'Updates')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(async () => {
      const t = await tab(page, 'Updates').boundingBox();
      return t.x >= box.x - 1 && t.x + t.width <= box.x + box.width + 1;
    }).toBe(true);
    await expect(page.getByTestId('category-tabs-scroll-start')).toBeVisible();
    await tab(page, 'Promotions').click();
    await expect(page.getByText(PROMO, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  });
});
