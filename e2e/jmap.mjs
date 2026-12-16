// The test account's mail over JMAP, for end-to-end tests that need a new
// message to arrive while the webmail is open. Same account the webmail
// signs in to (BULWARK_USER / BULWARK_PASSWORD), on STALWART_JMAP_URL.

import { PASSWORD, USER } from './helpers.mjs';

const JMAP_URL = process.env.STALWART_JMAP_URL || 'http://localhost:18025/jmap/';
const USING = ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'];
const auth = 'Basic ' + Buffer.from(`${USER}:${PASSWORD}`).toString('base64');
let session = null;

async function getSession() {
  if (!session) {
    const res = await fetch(new URL('/jmap/session', JMAP_URL), { headers: { Authorization: auth } });
    if (!res.ok) throw new Error(`JMAP session: HTTP ${res.status}`);
    const s = await res.json();
    session = { accountId: s.primaryAccounts['urn:ietf:params:jmap:mail'], uploadUrl: s.uploadUrl };
  }
  return session;
}

export async function jmap(methodCalls) {
  const { accountId } = await getSession();
  const calls = methodCalls.map(([name, args], i) => [name, { accountId, ...args }, String(i)]);
  const res = await fetch(JMAP_URL, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ using: USING, methodCalls: calls }),
  });
  if (!res.ok) throw new Error(`JMAP: HTTP ${res.status} ${await res.text()}`);
  const body = await res.json();
  for (const [name, result] of body.methodResponses) if (name === 'error') throw new Error(`JMAP error: ${JSON.stringify(result)}`);
  return body.methodResponses.map(([, result]) => result);
}

/** Put a raw RFC 5322 message into the Inbox, as if it had just arrived. Resolves to its id. */
export async function deliver(raw) {
  const { accountId, uploadUrl } = await getSession();
  // The session names the server's public host; the test talks to JMAP_URL's.
  const url = new URL(new URL(uploadUrl.replace('{accountId}', accountId)).pathname, JMAP_URL);
  const up = await fetch(url, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'message/rfc822' }, body: raw.replace(/\r?\n/g, '\r\n') });
  if (!up.ok) throw new Error(`JMAP upload: HTTP ${up.status}`);
  const { blobId } = await up.json();
  const [boxes] = await jmap([['Mailbox/get', { properties: ['role'] }]]);
  const inbox = boxes.list.find((b) => b.role === 'inbox').id;
  const [imported] = await jmap([['Email/import', { emails: { m: { blobId, mailboxIds: { [inbox]: true }, keywords: {} } } }]]);
  if (!imported.created?.m) throw new Error(`Email/import: ${JSON.stringify(imported.notCreated)}`);
  return imported.created.m.id;
}

export async function keywordsOf(id) {
  const [got] = await jmap([['Email/get', { ids: [id], properties: ['keywords'] }]]);
  return got.list[0]?.keywords ?? {};
}

export async function destroy(ids) {
  if (ids.length) await jmap([['Email/set', { destroy: ids }]]);
}
