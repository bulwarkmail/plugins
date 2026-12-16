// Mail for end-to-end tests: put messages into the test user's mailbox over
// JMAP and remove them again, and find what the host draws for a plugin.
//
//   JMAP_URL   the mail server's JMAP base (default the VM 106 test server)
//   BULWARK_USER / BULWARK_PASSWORD  as in helpers.mjs

import { expect } from '@playwright/test';
import { USER, PASSWORD } from './helpers.mjs';

export const JMAP_URL = process.env.JMAP_URL || 'https://stalwart-1.internal.bulwarkmail.org';
const auth = `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`;
let session = null;

async function connect() {
  if (session) return session;
  const res = await fetch(`${JMAP_URL}/.well-known/jmap`, { headers: { Authorization: auth } });
  if (!res.ok) throw new Error(`JMAP session: HTTP ${res.status}`);
  session = await res.json();
  session.accountId = session.primaryAccounts['urn:ietf:params:jmap:mail'];
  // A test server behind another name than the one it reports.
  const base = new URL(JMAP_URL);
  for (const key of ['apiUrl', 'uploadUrl']) {
    const u = new URL(session[key].replace('{accountId}', 'ACCOUNT'));
    u.protocol = base.protocol; u.host = base.host;
    session[key] = decodeURI(u.toString()).replace('ACCOUNT', '{accountId}');
  }
  return session;
}

export async function jmap(calls) {
  await connect();
  const res = await fetch(session.apiUrl, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'], methodCalls: calls }),
  });
  if (!res.ok) throw new Error(`JMAP: HTTP ${res.status}`);
  return (await res.json()).methodResponses;
}

const delivered = [];

/** Put a raw RFC 5322 message into the Inbox; resolves to its id. */
export async function deliverRaw(raw) {
  await connect();
  const upload = await fetch(session.uploadUrl.replace('{accountId}', session.accountId), {
    method: 'POST', headers: { Authorization: auth, 'Content-Type': 'message/rfc822' }, body: raw,
  });
  const { blobId } = await upload.json();
  const [[, { list }]] = await jmap([['Mailbox/get', { accountId: session.accountId, properties: ['role'] }, '0']]);
  const inbox = list.find((m) => m.role === 'inbox').id;
  const [[name, result]] = await jmap([['Email/import', {
    accountId: session.accountId,
    emails: { m: { blobId, mailboxIds: { [inbox]: true }, keywords: {}, receivedAt: new Date().toISOString() } },
  }, '0']]);
  if (name !== 'Email/import' || !result.created?.m) throw new Error(`Import failed: ${JSON.stringify(result)}`);
  delivered.push(result.created.m.id);
  return result.created.m.id;
}

/** A plain-text message with these headers, as raw bytes. */
export function textMessage({ from, subject, text, headers = {} }) {
  const lines = [
    `From: ${from}`,
    `To: ${USER}`,
    `Subject: ${subject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}@e2e.example>`,
    'MIME-Version: 1.0',
    ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    text,
    '',
  ];
  return lines.join('\r\n');
}

/** Remove what deliverRaw put in. */
export async function removeDelivered() {
  if (!delivered.length) return;
  await jmap([['Email/set', { accountId: session.accountId, destroy: delivered.splice(0) }, '0']]);
}

/** Open the message with this subject from the list (it is the newest). */
export async function openMessage(page, subject) {
  const row = page.getByText(subject, { exact: true }).first();
  try {
    await expect(row).toBeVisible({ timeout: 30_000 });
  } catch {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(row).toBeVisible({ timeout: 60_000 });
  }
  await row.click({ position: { x: 4, y: 4 } });
}

/** The reader notices a plugin gave, as the host draws them. */
export function notices(page, pluginId) {
  return page.locator(`[data-plugin-notice^="${pluginId}:"]`).filter({ visible: true });
}

/** Phone and desktop, the two widths every main flow runs at. */
export const WIDTHS = [
  { name: 'phone', viewport: { width: 390, height: 844 } },
  { name: 'desktop', viewport: { width: 1280, height: 800 } },
];
