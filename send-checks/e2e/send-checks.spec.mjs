// End to end: a message with an IBAN to someone outside the organisation
// asks first, with the IBAN masked on its own line and the recipient named
// as the reason; Go back keeps the message open and says nothing more. A
// blocking keyword stops the send with an alert. At a phone and a desktop
// width. Sends are stopped before they reach the mail server, so nothing
// leaves even if a check failed.
import { test, expect } from '@playwright/test';
import { adminApi, installPlugin, setPluginConfig } from '../../e2e/helpers.mjs';
import { WIDTHS, openApp, savedSession } from '../../e2e/app.mjs';

const ID = 'send-checks';
const OUTSIDE = 'dana@partner.example.com';
test.use(savedSession());

const CHANGED = ['keywords', 'keywordAction'];
let before = {};

test.beforeAll(async () => {
  const admin = await adminApi();
  await installPlugin(admin, ID);
  before = await (await admin.get(`/api/admin/plugins/${ID}/config`)).json();
  await setPluginConfig(admin, ID, 'keywords', ['project falcon']);
  await setPluginConfig(admin, ID, 'keywordAction', 'block');
});

// The administrator's settings as they were.
test.afterAll(async () => {
  const admin = await adminApi();
  for (const key of CHANGED) {
    if (key in before) await setPluginConfig(admin, ID, key, before[key]);
    else await admin.delete(`/api/admin/plugins/${ID}/config`, { data: { key } });
  }
});

/** Nothing this spec sends reaches the server. */
async function holdSends(page) {
  await page.route(/\/jmap\/?(\?.*)?$/, async (route) => {
    const req = route.request();
    if (req.method() === 'POST' && (req.postData() || '').includes('EmailSubmission/set')) {
      await route.abort('failed');
      return;
    }
    await route.fallback();
  });
}

async function compose(page, { to, subject, body }) {
  // next dev's error badge sits over the bottom corner on a phone.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  // On a phone other plugins' first-load toasts can cover the floating
  // Compose button, and a pointer resting on them keeps them open: keep the
  // pointer away and wait for them to go.
  await page.mouse.move(1, 1);
  await expect(page.locator('[data-toast-container] [data-toast-source]')).toHaveCount(0, { timeout: 60_000 });
  await page.locator('[data-tour="compose-button"], [data-testid="compose-button"], [data-rail-compose]').filter({ visible: true }).first().click();
  const composer = page.locator('[data-testid="email-composer"]').filter({ visible: true }).first();
  await expect(composer).toBeVisible({ timeout: 30_000 });
  await composer.locator('[data-testid="composer-to"] input').first().click();
  await page.keyboard.type(to);
  await page.keyboard.press('Enter');
  await composer.locator('[data-testid="composer-subject"]').first().fill(subject);
  await composer.locator('[contenteditable="true"]').first().click();
  await page.keyboard.type(body);
  return composer;
}

async function send(page, composer) {
  await composer.getByRole('button', { name: /^Send$/ }).filter({ visible: true }).first().click();
  // The webmail's own external recipient warning (Organisation > Security),
  // when it is on, asks before the plugins do.
  // So does External Mail Warning, when it is installed too.
  const own = page.getByRole('dialog', { name: 'Send to external recipients?' })
    .or(page.getByRole('dialog', { name: 'Send outside your organisation?' }));
  if (await own.waitFor({ timeout: 4000 }).then(() => true, () => false)) await own.getByRole('button', { name: 'Send anyway' }).click();
}

async function discard(page, composer) {
  await composer.locator('[data-testid="composer-discard"]').filter({ visible: true }).first().click();
  await expect(composer).toBeHidden({ timeout: 30_000 });
}

for (const width of WIDTHS) {
  test(`asks before an IBAN goes outside, one finding per line (${width})`, async ({ page }) => {
    await holdSends(page);
    await openApp(page, { width, plugin: ID });
    const composer = await compose(page, { to: OUTSIDE, subject: 'Bank details', body: 'Please pay to DE89 3704 0044 0532 0130 00.' });
    await send(page, composer);

    const dialog = page.locator('[role="dialog"], [role="alertdialog"]').filter({ hasText: 'Check before sending' }).first();
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await expect(dialog.locator('[data-plugin-dialog-items] li')).toHaveText(['IBAN DE89 … 3000']);
    await expect(dialog).toContainText(`Checked because the message goes to ${OUTSIDE}, outside your organisation.`);
    await expect(dialog).not.toContainText('0532');
    await page.screenshot({ path: `test-results/send-checks-warn-${width}.png` });

    await dialog.getByRole('button', { name: 'Go back' }).click();
    await expect(dialog).toBeHidden();
    await expect(composer).toBeVisible();
    await expect(page.getByText('Message not sent')).toHaveCount(0);
    await discard(page, composer);
  });

  test(`stops a message with a blocked keyword (${width})`, async ({ page }) => {
    await holdSends(page);
    await openApp(page, { width, plugin: ID });
    const composer = await compose(page, { to: 'bob@example.org', subject: 'Status', body: 'Project Falcon starts on Monday.' });
    await send(page, composer);

    const dialog = page.locator('[role="dialog"], [role="alertdialog"]').filter({ hasText: "This message can't be sent" }).first();
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await expect(dialog.locator('[data-plugin-dialog-items] li')).toHaveText(['The word “project falcon”']);
    // No Send anyway on a block.
    await expect(dialog.getByRole('button', { name: 'Send anyway' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(composer).toBeVisible();
    await discard(page, composer);
  });
}
