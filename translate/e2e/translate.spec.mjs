import { test, expect } from '@playwright/test';
import { adminApi, installPlugin, preparePage, signIn, waitForPlugin } from '../../e2e/helpers.mjs';
import { WIDTHS, deliverRaw, notices, openMessage, removeDelivered, textMessage } from '../../e2e/mail.mjs';

// The webmail needs a translation service (TRANSLATION_PROVIDER, LIBRETRANSLATE_URL):
// the rig points it at its LibreTranslate mock. A Swedish and an English
// message: only the Swedish one is offered, and the translation takes the
// place of the body until Show original.

const PLUGIN = 'translate';
const RUN = Date.now().toString(36);
const SWEDISH = `Fraga om offerten (${RUN})`;
const ENGLISH = `Meeting notes (${RUN})`;

test.beforeAll(async () => {
  const admin = await adminApi();
  await installPlugin(admin, PLUGIN);
  await deliverRaw(textMessage({ from: 'Lars Nilsson <lars@foretag.example.se>', subject: SWEDISH,
    text: 'Hej,\n\nkan du skicka offerten till mig senast på fredag? Vi behöver den för styrelsemötet och det är viktigt att den är med.\n\nMed vänliga hälsningar\nLars' }));
  await deliverRaw(textMessage({ from: 'Bob <bob@example.org>', subject: ENGLISH,
    text: 'Hi, these are the notes from the meeting. Please have a look and tell me what you think about the plan for this week.' }));
});

test.afterAll(removeDelivered);

for (const { name, viewport } of WIDTHS) {
  test(`offers to translate only foreign mail and shows the translation in place of the message (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await preparePage(page);
    await signIn(page);
    await waitForPlugin(page, PLUGIN);

    await openMessage(page, ENGLISH);
    await expect(page.getByText('these are the notes from the meeting', { exact: false }).first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(2000);
    await expect(notices(page, PLUGIN)).toHaveCount(0);
    if (name === 'phone') await page.goBack();

    await openMessage(page, SWEDISH);
    const offer = notices(page, PLUGIN).first();
    await expect(offer).toContainText('This message is in Swedish', { timeout: 30_000 });
    const swedish = () => page.getByText('kan du skicka offerten', { exact: false }).count();
    const before = await swedish();
    await offer.getByRole('button', { name: 'Translate' }).click();
    await expect(notices(page, PLUGIN).first()).toContainText('Translated from Swedish', { timeout: 30_000 });
    // The translation takes the body's place: the Swedish text shows no more often than before
    // (the rig's mock keeps the text in its answer; a real service drops it).
    await expect.poll(swedish).toBeLessThanOrEqual(before);
    await page.screenshot({ path: `test-results/translate-${name}-${RUN}.png` });

    await notices(page, PLUGIN).first().getByRole('button', { name: 'Show original' }).click();
    await expect(notices(page, PLUGIN).first().getByRole('button', { name: 'Show translation' })).toBeVisible();
  });
}
