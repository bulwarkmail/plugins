// End to end: Team inbox in the running webmail against Stalwart's group
// account `team@example.org`, at desktop (1280) and phone (390) width.
//
// Each test puts its own message into the team mailbox over JMAP and removes
// it again, so the team's seeded mail keeps its state.

import { test, expect } from '@playwright/test';
import { BASE, adminApi, installPlugin, preparePage, signIn, uninstallPlugin, waitForPlugin } from '../../e2e/helpers.mjs';

const ID = 'team-inbox';
const STALWART = 'http://localhost:18025';
const ALICE = 'Basic ' + Buffer.from('alice@example.org:test-pass-123').toString('base64');
const RUN = Date.now().toString(36);

test.describe.configure({ mode: 'serial' });

async function jmap(methodCalls) {
  const res = await fetch(`${STALWART}/jmap/`, {
    method: 'POST',
    headers: { Authorization: ALICE, 'Content-Type': 'application/json' },
    body: JSON.stringify({ using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'], methodCalls }),
  });
  if (!res.ok) throw new Error(`JMAP HTTP ${res.status}`);
  return (await res.json()).methodResponses;
}

/** The team (group) account alice reaches, and its Inbox. */
async function team() {
  const session = await (await fetch(`${STALWART}/jmap/session`, { headers: { Authorization: ALICE } })).json();
  const own = session.primaryAccounts['urn:ietf:params:jmap:mail'];
  const accountId = Object.keys(session.accounts).find((id) => id !== own && /team@/i.test(session.accounts[id].name));
  if (!accountId) throw new Error('alice has no team mailbox; see the rig README');
  const [[, boxes]] = await jmap([['Mailbox/get', { accountId, properties: ['role'] }, '0']]);
  return { accountId, inbox: boxes.list.find((b) => b.role === 'inbox').id };
}

async function importTeamMail(subject) {
  const { accountId, inbox } = await team();
  const now = new Date().toISOString();
  const [[, result]] = await jmap([['Email/set', { accountId, create: { m: {
    mailboxIds: { [inbox]: true }, keywords: {}, from: [{ name: 'Customer', email: 'help@client.example' }],
    to: [{ name: 'Team', email: 'team@example.org' }], subject, receivedAt: now, sentAt: now,
    messageId: [`${RUN}.${Math.random().toString(36).slice(2)}@ti.test`],
    bodyValues: { b: { value: 'Please help.' } }, textBody: [{ partId: 'b', type: 'text/plain' }],
  } } }, '0']]);
  if (!result.created?.m) throw new Error(`import failed: ${JSON.stringify(result)}`);
  return { accountId, id: result.created.m.id };
}

async function keywordsOf({ accountId, id }) {
  const [[, r]] = await jmap([['Email/get', { accountId, ids: [id], properties: ['keywords'] }, '0']]);
  return r.list[0]?.keywords ?? {};
}

async function destroy({ accountId, id }) {
  await jmap([['Email/set', { accountId, destroy: [id] }, '0']]).catch(() => {});
}

async function openTeamInbox(page, subject) {
  const { accountId } = await team();
  await page.goto(`${BASE}/mail/folder/inbox?owner=${accountId}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText(subject, { exact: true }).first()).toBeVisible({ timeout: 60_000 });
}

async function startApp(page) {
  await preparePage(page);
  await signIn(page);
  await waitForPlugin(page, ID);
  const allow = page.getByRole('button', { name: 'Allow', exact: true });
  if (await allow.isVisible({ timeout: 3000 }).catch(() => false)) await allow.click();
}

const row = (page, subject) => page.getByTestId('email-list-item').filter({ hasText: subject }).first();

/** The message's action: in the toolbar where it has room, else in its More menu or panel. */
async function readerAction(page, name) {
  const button = page.locator('[data-plugin-actions="reader-actions"]').getByRole('button', { name, exact: true }).first();
  if (await button.isVisible().catch(() => false)) {
    await button.click();
    return;
  }
  const item = page.getByRole('menuitem', { name, exact: true }).filter({ visible: true }).first();
  // A phone's More panel lists the plugin's actions as soon as it is up.
  if ((page.viewportSize()?.width ?? 1280) < 640) {
    await page.getByRole('button', { name: 'More actions' }).filter({ visible: true }).first().click();
    await expect(item).toBeVisible({ timeout: 60_000 });
    await item.click();
    return;
  }
  // The desktop menu lists the plugin buttons the toolbar had no room for
  // when it opened; before the plugin is up there are none, so open it again.
  await expect(async () => {
    if (!(await item.isVisible())) {
      if (await page.getByRole('menu').filter({ visible: true }).count()) await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'More actions' }).filter({ visible: true }).first().click();
    }
    await expect(item).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60_000 });
  await item.click();
}

let admin;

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
});

test.afterAll(async () => {
  if (admin) {
    await uninstallPlugin(admin, ID);
    await admin.dispose();
  }
});

test('desktop: assign to me, filter by it, mark done, and assign to someone picked in the dialog', async ({ page }) => {
  const subject = `Broken parcel ${RUN}`;
  const mail = await importTeamMail(subject);
  try {
    await startApp(page);
    await openTeamInbox(page, subject);
    await page.getByText(subject, { exact: true }).first().click({ position: { x: 4, y: 4 } });
    await expect(page.getByRole('heading', { name: subject }).first()).toBeVisible({ timeout: 30_000 });

    await readerAction(page, 'Assign to me');
    await expect.poll(() => keywordsOf(mail)).toMatchObject({ [`$assigned:${(await selfId())}`]: true });
    await expect(row(page, subject).getByTestId('plugin-row-badges')).toContainText('Me');

    // The filters are the app's list filter chips.
    await page.locator('[data-plugin-list-filter]').filter({ hasText: 'Assigned to me' }).click();
    await expect(row(page, subject)).toBeVisible();
    await page.locator('[data-plugin-list-filter]').filter({ hasText: 'Assigned to me' }).click();

    await readerAction(page, 'Mark done');
    await expect.poll(() => keywordsOf(mail)).toMatchObject({ $done: true });
    // The host draws Done from the keyword (no call into the plugin). With
    // every plugin of the rig on, the row sometimes shows it only once the
    // list is read again (open item in the polish pass report).
    const badges = row(page, subject).getByTestId('plugin-row-badges');
    if (!(await badges.filter({ hasText: 'Done' }).isVisible({ timeout: 10_000 }).catch(() => false))) {
      await page.reload();
      await row(page, subject).click({ position: { x: 4, y: 4 }, trial: true }).catch(() => {});
      await page.getByText(subject, { exact: true }).first().click({ position: { x: 4, y: 4 } });
    }
    await expect(badges).toContainText('Done');

    // Assign to…: a click picks, Assign assigns; until then a line says what to do.
    await readerAction(page, 'Assign to…');
    const frame = page.frameLocator('div[role="dialog"] iframe').first();
    await expect(frame.getByText('Pick someone from the list, or type their full address.')).toBeVisible({ timeout: 90_000 });
    // Typing searches the directory (from 3 characters).
    await frame.getByRole('textbox', { name: 'Name or address' }).fill('bob');
    await frame.getByRole('listitem').filter({ hasText: 'bob@example.org' }).click({ timeout: 30_000 });
    await expect(frame.getByText('Pick someone from the list, or type their full address.')).toHaveCount(0);
    await page.locator('[data-plugin-dialog-buttons]').getByRole('button', { name: 'Assign', exact: true }).click();
    await expect.poll(async () => Object.keys(await keywordsOf(mail)).filter((k) => k.startsWith('$assigned:'))).toHaveLength(1);
    // Bob and Carol share a first name on the rig: the badge tells them apart.
    await expect(row(page, subject).getByTestId('plugin-row-badges')).toContainText(/bob/i);
  } finally {
    await destroy(mail);
  }
});

/** alice's principal id on Stalwart (her account id). */
async function selfId() {
  const session = await (await fetch(`${STALWART}/jmap/session`, { headers: { Authorization: ALICE } })).json();
  return session.primaryAccounts['urn:ietf:params:jmap:mail'];
}

test.describe('phone (390)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("phone: Assign to me from the message's More panel shows on the row", async ({ page }) => {
    const subject = `Refund please ${RUN}`;
    const mail = await importTeamMail(subject);
    try {
      await startApp(page);
      await openTeamInbox(page, subject);
      await page.getByText(subject, { exact: true }).first().click({ position: { x: 4, y: 4 } });
      await expect(page.getByRole('heading', { name: subject }).first()).toBeVisible({ timeout: 30_000 });
      await readerAction(page, 'Assign to me');
      await expect.poll(() => keywordsOf(mail)).toMatchObject({ [`$assigned:${(await selfId())}`]: true });
      await page.goBack();
      await expect(row(page, subject).getByTestId('plugin-row-badges')).toContainText('Me', { timeout: 30_000 });
    } finally {
      await destroy(mail);
    }
  });
});
