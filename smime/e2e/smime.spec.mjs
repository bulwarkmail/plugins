import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { USER, adminApi, installPlugin, preparePage, signIn, waitForPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, deliverRaw, notices, openMessage, removeDelivered } from '../../e2e/mail.mjs';

// An encrypted message for a key the user doesn't have: the reader notice says
// so, as soon as the render hook has looked. The plugin has to run in the
// privileged tier (a signed bundle, or a dev webmail).

const PLUGIN = 'smime';
const RUN = Date.now().toString(36);
const SUBJECT = `Encrypted: salary (${RUN})`;
const p7m = readFileSync(new URL('../test/fixtures/cbc.p7m', import.meta.url));

test.beforeAll(async () => {
  const admin = await adminApi();
  await installPlugin(admin, PLUGIN);
  const raw = [
    'From: S-MIME Test <smime-test@example.com>', `To: ${USER}`, `Subject: ${SUBJECT}`,
    `Date: ${new Date().toUTCString()}`, `Message-ID: <${RUN}-smime@e2e.example>`, 'MIME-Version: 1.0',
    'Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name="smime.p7m"',
    'Content-Transfer-Encoding: base64', 'Content-Disposition: attachment; filename="smime.p7m"', '',
    ...p7m.toString('base64').match(/.{1,76}/g), '',
  ].join('\r\n');
  await deliverRaw(raw);
});

test.afterAll(removeDelivered);

for (const { name, viewport } of WIDTHS) {
  test(`says an encrypted message can't be opened with the user's keys (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await preparePage(page);
    await signIn(page);
    await waitForPlugin(page, PLUGIN);
    await openMessage(page, SUBJECT);
    const notice = notices(page, PLUGIN).first();
    await expect(notice).toContainText('Encrypted: couldn’t be decrypted with your keys', { timeout: 60_000 });
    await expect(notice).not.toHaveAttribute('aria-busy', 'true');
    await page.screenshot({ path: `test-results/smime-${name}-${RUN}.png` });
  });
}
