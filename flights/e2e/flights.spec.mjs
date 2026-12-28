// The card in a running webmail. BULWARK_JMAP_URL is the mail server the
// test puts its mails on. The flight services are answered by the test; the
// map comes from OpenFreeMap.
import { expect, test } from '@playwright/test';
import { adminApi, BASE, installPlugin, PASSWORD, preparePage, signIn, USER } from '../../e2e/helpers.mjs';

const JMAP = process.env.BULWARK_JMAP_URL || 'http://localhost:18025';
const run = Date.now().toString(36);
const berlin = (ms) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }).format(ms);
const NOW = `Zagreb now ${run}`;
const TRIP = `New York trip ${run}`;
const LUNCH = `Lunch ${run}`;

async function putMails(mails) {
  const headers = { authorization: `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`, 'content-type': 'application/json' };
  const session = await (await fetch(`${JMAP}/jmap/session`, { headers })).json();
  const accountId = session.primaryAccounts['urn:ietf:params:jmap:mail'];
  const call = async (name, args) => (await (await fetch(`${JMAP}/jmap/`, {
    method: 'POST', headers, body: JSON.stringify({ using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'], methodCalls: [[name, { accountId, ...args }, 'a']] }),
  })).json()).methodResponses[0][1];
  const inbox = (await call('Mailbox/get', {})).list.find((m) => m.role === 'inbox').id;
  const create = Object.fromEntries(mails.map(([subject, name, value], i) => [`m${i}`, {
    mailboxIds: { [inbox]: true }, subject, from: [{ name, email: 'booking@example.org' }], to: [{ email: USER }],
    bodyValues: { t: { value } }, textBody: [{ partId: 't', type: 'text/plain' }],
  }]));
  expect((await call('Email/set', { create })).notCreated ?? {}).toEqual({});
}

test.beforeAll(async () => {
  const [dep, arr] = [berlin(Date.now() - 40 * 60_000), berlin(Date.now() + 45 * 60_000)];
  await putMails([
    [LUNCH, 'Bob', 'Shall we meet on 12 January at 12:30 in room A4 100?\n'],
    [TRIP, 'Lufthansa', 'Flight LH400\n12 January 2027\nFrankfurt (FRA) 10:55 - New York (JFK) 13:45\n\nFlight LH401\n20 January 2027\nNew York (JFK) 16:10 - Frankfurt (FRA) 05:30\n'],
    [NOW, 'Croatia Airlines', `Flight OU 415\n${dep.slice(0, 10)}\nFrankfurt (FRA), Terminal 1, ${dep.slice(11)}\nZagreb (ZAG), ${arr.slice(11)}\n`],
  ]);
  const api = await adminApi();
  await installPlugin(api, 'flights');
  await api.dispose();
});

const ANSWERS = {
  adsbdb: { response: { flightroute: { callsign_icao: 'CTN415', origin: { iata_code: 'FRA' }, destination: { iata_code: 'ZAG' } } } },
  adsblol: { ac: [{ flight: 'CTN415', lat: 48.0, lon: 12.3, alt_baro: 36000, gs: 430, track: 130 }] },
};

async function start(page, theme) {
  await preparePage(page, { theme });
  await page.route(/\/api\/plugin-proxy\?/, (route) => route.fulfill({ json: ANSWERS[new URL(route.request().url()).searchParams.get('credential')] }));
  await signIn(page);
}

async function openCard(page, subject, button) {
  await page.getByText(subject).first().click();
  await page.getByRole('button', { name: button, exact: true }).click();
  const dialog = page.locator('[data-plugin-dialog="flights"]');
  const frame = dialog.frameLocator('iframe');
  await expect(frame.locator('.flight-map text').nth(3)).toBeVisible();
  return { dialog, frame };
}

const shot = async (target, name) => {
  if (!process.env.SHOTS) return;
  await target.page?.().waitForTimeout(1200);
  await target.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

for (const theme of ['light', 'dark']) {
  test(`shows a flight, ${theme}`, async ({ page }) => {
    await start(page, theme);
    const { dialog, frame } = await openCard(page, NOW, 'Show flight');
    await expect(frame.getByText('In the air')).toBeVisible();
    await expect(frame.getByText('Time left')).toBeVisible();
    await expect(frame.getByRole('img', { name: 'Frankfurt to Zagreb' })).toBeVisible();
    await shot(dialog, `card-${theme}`);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/page-${theme}.png` });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    const trip = await openCard(page, TRIP, 'Show flights');
    await expect(trip.frame.getByRole('status')).toHaveCount(0);
    await shot(trip.dialog, `several-${theme}`);
    await trip.frame.getByRole('tab', { name: 'LH401' }).click();
    await expect(trip.frame.getByText(/21 Jan|Jan 21/)).toBeVisible();
    await page.keyboard.press('Escape');

    await page.getByText(LUNCH).first().click();
    await expect(page.getByText('Shall we meet').last()).toBeVisible();
    await expect(page.getByRole('button', { name: /Show flight/ })).toHaveCount(0);
  });
}

test('is a sheet on a phone', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await start(page, 'light');
  const { frame } = await openCard(page, NOW, 'Show flight');
  await expect(frame.getByText('ZAG', { exact: true }).first()).toBeVisible();
  await shot(page, 'phone');
  await context.close();
});
