import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, expect, request as playwrightRequest } from '@playwright/test';
import {
  BASE, REPO, installPlugin as installOnce, uninstallPlugin, setPluginConfig, preparePage, signIn, waitForPlugin, shoot,
} from '../../e2e/helpers.mjs';
import { WIDTHS, savedSession } from '../../e2e/app.mjs';

// Against the Paperless-ngx container from test-env (http://localhost:18010),
// with the token the seed wrote to test-env/.secrets/paperless.json.

const PAPERLESS = 'http://localhost:18010';
const PLUGIN = 'paperless';

function secrets() {
  const candidates = [
    process.env.PAPERLESS_SECRETS,
    path.join(REPO, 'test-env', '.secrets', 'paperless.json'),
    'C:/Users/info/worktrees/plugins-audit/test-env/.secrets/paperless.json',
  ].filter(Boolean);
  for (const file of candidates) {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  throw new Error('paperless.json not found; run test-env/up');
}

const TOKEN = secrets().token;

async function paperless(pathname, init = {}) {
  const res = await fetch(`${PAPERLESS}${pathname}`, { ...init, headers: { Authorization: `Token ${TOKEN}`, Accept: 'application/json', ...(init.headers || {}) } });
  if (!res.ok) throw new Error(`Paperless ${pathname}: HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
}

// Admin sign-ins are limited to 5 per address in 15 minutes, and several
// plugin suites share this webmail. Keep one admin session for the whole
// file (and between runs, in the scratch folder), and sign in from an
// address of our own when a new one is needed.
const SESSION_FILE = process.env.PAPERLESS_ADMIN_STATE
  || 'C:/Users/info/worktrees/plugin-audit-data/scratch-paperless/admin-state.json';
let adminContext = null;

async function adminApi() {
  if (adminContext) return adminContext;
  if (fs.existsSync(SESSION_FILE)) {
    const ctx = await playwrightRequest.newContext({ baseURL: BASE, storageState: SESSION_FILE });
    const probe = await ctx.get('/api/admin/plugins');
    if (probe.ok()) { adminContext = ctx; return ctx; }
    await ctx.dispose();
  }
  const password = process.env.BULWARK_ADMIN_PASSWORD;
  if (!password) throw new Error('Set BULWARK_ADMIN_PASSWORD to the webmail admin password');
  const forwarded = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const ctx = await playwrightRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { 'X-Forwarded-For': forwarded } });
  const res = await ctx.post('/api/admin/auth', { data: { password } });
  if (!res.ok()) throw new Error(`Admin sign-in failed: HTTP ${res.status()} ${await res.text()}`);
  fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true });
  await ctx.storageState({ path: SESSION_FILE });
  adminContext = ctx;
  return ctx;
}

/** Other suites write the plugin registry at the same time; retry a failed install. */
async function installPlugin(admin, id) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await installOnce(admin, id);
    } catch (err) {
      if (attempt >= 4) throw err;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
// The plugin's slot frames (its background frame has the same mark and a title ending in -background).
const SLOT = `iframe[data-plugin-frame="${PLUGIN}"]:not([title$="-background"])`;

test.use(savedSession());

/** A button the host draws in the plugin dialog's footer (kit DialogButtons). */
function footerButton(page, name) {
  return page.locator('[data-plugin-dialog-buttons]').last().getByRole('button', { name, exact: true });
}

/** A document row in the plugin's list. */
function docRow(frame, title) {
  return frame.getByRole('listitem').filter({ hasText: title }).first();
}

/** Click something that opens a new tab (api.ui.openExternalUrl) and resolve to the tab's URL. */
async function openedUrl(page, click) {
  const popup = page.waitForEvent('popup');
  await click();
  // A link check (External Link Warning) may ask first, once or twice.
  for (let i = 0; i < 2; i++) {
    const go = page.getByRole('dialog').getByRole('button', { name: /^(Continue|Just this once)$/ }).first();
    if (!(await go.waitFor({ timeout: 4000 }).then(() => true, () => false))) break;
    await go.click();
  }
  const tab = await popup;
  if (tab.url() === 'about:blank') await tab.waitForURL(/^http/).catch(() => {});
  const url = new URL(tab.url());
  await tab.close();
  // This browser isn't signed in to Paperless, which sends it to its login page first.
  const next = url.pathname.endsWith('/accounts/login/') ? url.searchParams.get('next') : null;
  return next ? `${url.origin}${next}` : url.href;
}

/** The attachment's plugin menu: its buttons only take clicks while the attachment is hovered. */
async function openAttachmentMenu(page) {
  const menu = page.locator('[data-attachment-plugin-menu]').first();
  // The closest hover group around it: the attachment chip.
  await menu.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " group ")][1]').hover();
  await menu.click();
  await page.getByRole('menuitem', { name: 'Send to Paperless' }).click();
}

/** Mail alice a message with a PDF whose text (and so checksum) is unique to this run. */
function sendMail({ from, subject, pdfText, pdfName, savePdf }) {
  const args = [path.join(HERE, 'send_mail.py'), '--from', from, '--subject', subject, '--pdf-text', pdfText, '--pdf-name', pdfName];
  if (savePdf) args.push('--save-pdf', savePdf);
  execFileSync(process.env.PYTHON || 'python', args, { stdio: 'pipe' });
}

/** Documents whose title or text contains `text`. */
async function findDocs(text) {
  const data = await paperless(`/api/documents/?title_content=${encodeURIComponent(text)}&fields=id,title,correspondent,document_type,tags`);
  return data.results;
}

/** Delete documents for good (trash too), so reruns start clean. */
async function deleteDocs(ids) {
  if (!ids.length) return;
  for (const id of ids) await paperless(`/api/documents/${id}/`, { method: 'DELETE' }).catch(() => {});
  await paperless('/api/trash/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'empty', documents: ids }) }).catch(() => {});
}

/** Upload a file straight to Paperless (not through the webmail) and wait until it is a document. */
async function uploadDirect(bytes, name, title) {
  const form = new FormData();
  form.append('document', new Blob([bytes], { type: 'application/pdf' }), name);
  form.append('title', title);
  const taskId = await paperless('/api/documents/post_document/', { method: 'POST', body: form });
  for (let i = 0; i < 60; i++) {
    const task = await paperless(`/api/tasks/?task_id=${taskId}`);
    const t = (task.results ?? task)[0];
    if (t && String(t.status).toLowerCase() === 'success') return;
    if (t && String(t.status).toLowerCase() === 'failure') throw new Error(`consume failed: ${JSON.stringify(t.result_data ?? t.result)}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('consume timed out');
}

/** Open a message by subject, reloading once if push hasn't brought it yet. */
async function openMessage(page, subject) {
  const row = page.getByText(subject, { exact: true }).first();
  try {
    await expect(row).toBeVisible({ timeout: 30_000 });
  } catch {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(row).toBeVisible({ timeout: 60_000 });
  }
  // Left edge: the hover buttons cover the right end of the row.
  await row.click({ position: { x: 4, y: 4 } });
}

/** The plugin's settings page in Settings, once the plugin runs. */
async function openSettings(page) {
  await page.goto(`${BASE}/settings/${encodeURIComponent(`plugin:${PLUGIN}`)}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator(`[data-plugin-page="${PLUGIN}"]`).first()).toBeVisible({ timeout: 90_000 });
  await waitForPlugin(page, PLUGIN, 120_000);
  return page.frameLocator(SLOT).first();
}

/** Install with the given admin settings, sign in and wait for the plugin. */
async function start(page, { token = true, theme = 'light' } = {}) {
  let admin = await adminApi();
  try {
    await installPlugin(admin, PLUGIN);
  } catch (err) {
    // The saved admin session can end (another suite signed out); sign in again once.
    if (!/HTTP 401/.test(String(err))) throw err;
    adminContext = null;
    fs.rmSync(SESSION_FILE, { force: true });
    admin = await adminApi();
    await installPlugin(admin, PLUGIN);
  }
  await setPluginConfig(admin, PLUGIN, 'serverUrl', PAPERLESS);
  await setPluginConfig(admin, PLUGIN, 'apiToken', token ? TOKEN : '');
  await preparePage(page, { theme });
  // A saved sign-in (BULWARK_USER_STATE) spares the mail server's sign-in limit.
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  if (new URL(page.url()).pathname.includes('/login')) await signIn(page);
  await waitForPlugin(page, PLUGIN, 120_000);
  return admin;
}

/** After pressing Send: the document is filed (the proxy sends uploads with a Content-Length). */
async function expectSendOutcome(page, run) {
  await expect(page.getByText('Filed in Paperless').first()).toBeVisible({ timeout: 90_000 });
  return findDocs(run);
}

test.describe('paperless plugin', () => {
  for (const width of WIDTHS) {
    test(`shared account: the documents page searches, filters and attaches a document to a new message (${width})`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
      const admin = await start(page);
      try {
        // Settings: the shared account needs nothing from the user; the rules are there.
        const settings = await openSettings(page);
        await expect(settings.getByRole('heading', { name: 'Rules for new mail' })).toBeVisible({ timeout: 60_000 });

        await page.goto(`${BASE}/apps/${PLUGIN}/documents`, { waitUntil: 'domcontentloaded' });
        const docs = page.frameLocator(SLOT).first();
        // On a phone the app's header names the page; on a desktop the page does.
        if (width < 600) await expect(docs.getByRole('heading', { name: 'Paperless', exact: true })).toHaveCount(0, { timeout: 60_000 });
        else await expect(docs.getByRole('heading', { name: 'Paperless', exact: true })).toBeVisible({ timeout: 60_000 });
        // Searches as you type, like the Files app.
        await docs.getByRole('searchbox', { name: 'Search documents' }).fill('ACME invoice');
        await expect(docs.getByRole('listitem')).toHaveCount(2, { timeout: 30_000 });
        // Filters apply at once: the tag "Inbox" leaves the October invoice only.
        await docs.getByRole('button', { name: 'Filters' }).click();
        await docs.getByRole('combobox', { name: 'With all of these tags' }).click();
        await page.getByRole('option', { name: 'Inbox', exact: true }).click();
        // A multiple choice list stays open for more: close it.
        await docs.getByRole('combobox', { name: 'With all of these tags' }).press('Escape');
        await expect(docs.getByRole('listitem')).toHaveCount(1, { timeout: 30_000 });
        await docRow(docs, 'ACME invoice 2026-10').click();
        await expect(docs.getByRole('img', { name: 'Preview of ACME invoice 2026-10' })).toBeVisible({ timeout: 30_000 });
        await docs.getByRole('button', { name: 'Attach to new message' }).click();
        // The composer opens with the PDF attached.
        await expect(page.getByText(/ACME invoice 2026-10\.pdf/).first()).toBeVisible({ timeout: 60_000 });
      } finally {
        await uninstallPlugin(admin, PLUGIN);
      }
    });
  }

  test('personal token: a wrong token is refused, the right one connects', async ({ page }) => {
    const admin = await start(page, { token: false });
    try {
      const settings = await openSettings(page);
      await expect(settings.getByText('Your account on localhost:18010.', { exact: false })).toBeVisible({ timeout: 60_000 });

      // The host's own dialog takes the token; the plugin never sees it.
      await settings.getByRole('button', { name: 'Connect Paperless' }).click();
      const connect = page.getByRole('dialog', { name: 'Connect Paperless' });
      await expect(connect.getByLabel('Server address')).toHaveValue(/localhost:18010/);
      await connect.getByLabel('Password or key').fill('not-a-real-token');
      await connect.getByRole('button', { name: 'Connect' }).click();
      await expect(settings.getByText("Paperless didn't accept this API token.", { exact: false })).toBeVisible({ timeout: 30_000 });

      await settings.getByRole('button', { name: 'Connect Paperless' }).click();
      await connect.getByLabel('Password or key').fill(TOKEN);
      await connect.getByRole('button', { name: 'Connect' }).click();
      // Connected: the app lists the account with its own Disconnect; the rules show.
      await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible({ timeout: 30_000 });
      await expect(settings.getByRole('heading', { name: 'Rules for new mail' })).toBeVisible({ timeout: 30_000 });

      await page.getByRole('button', { name: 'Disconnect' }).click();
      // The token is the user's own and stays valid in Paperless: the plugin says so.
      await expect(page.getByText('Your API token stays valid in Paperless', { exact: false }).first()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('button', { name: 'Disconnect' })).toHaveCount(0, { timeout: 30_000 });
    } finally {
      await uninstallPlugin(admin, PLUGIN);
    }
  });

  test('send an attachment with metadata suggested from the sender', async ({ page }) => {
    const run = `e2e${Date.now()}`;
    const subject = `Invoice ${run}`;
    const fileName = `acme-${run}.pdf`;
    sendMail({ from: 'ACME Hosting <billing@acme-hosting.example>', subject, pdfText: `Bulwark ${run}`, pdfName: fileName });
    const admin = await start(page);
    try {
      await openMessage(page, subject);
      await openAttachmentMenu(page);
      const dialog = page.frameLocator(SLOT).last();
      await expect(dialog.getByLabel(fileName)).toBeChecked({ timeout: 30_000 });
      // ACME Hosting from billing@acme-hosting.example, Invoice from the subject.
      await expect(dialog.getByLabel('Correspondent')).toHaveValue('ACME Hosting');
      await expect(dialog.getByLabel('Document type')).toHaveValue('Invoice');
      await expect(dialog.getByText(/Already in Paperless/)).toHaveCount(0);
      // The buttons are the host's dialog footer, not drawn in the frame.
      await expect(dialog.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
      await expect(footerButton(page, 'Open in Paperless')).toHaveCount(0);
      await footerButton(page, 'Send').click();

      const docs = await expectSendOutcome(page, run);
      expect(docs).toHaveLength(1);
      // The notice links to the new document.
      const link = page.getByRole('button', { name: 'Open in Paperless' }).first();
      await expect(link).toBeVisible();
      expect(await openedUrl(page, () => link.click())).toBe(`${PAPERLESS}/documents/${docs[0].id}/details`);
      expect(docs[0].title).toBe(`acme-${run}`);
      expect(docs[0].correspondent).toBe(1);
      expect(docs[0].document_type).toBe(1);
      expect(docs[0].tags).toContain(1);
    } finally {
      await uninstallPlugin(admin, PLUGIN);
      await deleteDocs((await findDocs(run).catch(() => [])).map((d) => d.id));
    }
  });

  test('a file already in Paperless is flagged by checksum and left unticked', async ({ page }) => {
    const run = `e2e${Date.now()}`;
    const subject = `Statement ${run}`;
    const fileName = `statement-${run}.pdf`;
    const pdfPath = path.join(test.info().outputDir, 'statement.pdf');
    fs.mkdirSync(path.dirname(pdfPath), { recursive: true });
    sendMail({ from: 'Bob Example <bob@example.org>', subject, pdfText: `Bulwark ${run}`, pdfName: fileName, savePdf: pdfPath });
    await uploadDirect(fs.readFileSync(pdfPath), fileName, `Filed earlier ${run}`);
    const [earlier] = await findDocs(`Filed earlier ${run}`);
    const admin = await start(page);
    try {
      await openMessage(page, subject);
      await openAttachmentMenu(page);
      const dialog = page.frameLocator(SLOT).last();
      await expect(dialog.getByText(`Already in Paperless: Filed earlier ${run}`)).toBeVisible({ timeout: 30_000 });
      await expect(dialog.getByLabel(fileName)).not.toBeChecked();
      await expect(footerButton(page, 'Send')).toBeDisabled();
      // Bob Example is a correspondent by name.
      await expect(dialog.getByLabel('Correspondent')).toHaveValue('Bob Example');
      // "Open in Paperless" in the footer opens the copy that is there.
      expect(await openedUrl(page, () => footerButton(page, 'Open in Paperless').click())).toBe(`${PAPERLESS}/documents/${earlier.id}/details`);
      await footerButton(page, 'Cancel').click();
    } finally {
      await uninstallPlugin(admin, PLUGIN);
      await deleteDocs((await findDocs(run).catch(() => [])).map((d) => d.id));
    }
  });

  test('reader toolbar offers the attachments and the whole message; bulk sends from several messages', async ({ page }) => {
    const run = `e2e${Date.now()}`;
    sendMail({ from: 'Stadtwerke Hildesheim <rechnung@stadtwerke-hildesheim.example>', subject: `Rechnung A ${run}`, pdfText: `A ${run}`, pdfName: `a-${run}.pdf` });
    sendMail({ from: 'Stadtwerke Hildesheim <rechnung@stadtwerke-hildesheim.example>', subject: `Rechnung B ${run}`, pdfText: `B ${run}`, pdfName: `b-${run}.pdf` });
    const admin = await start(page);
    try {
      await openMessage(page, `Rechnung A ${run}`);
      await page.getByRole('button', { name: 'Send to Paperless' }).first().click();
      const dialog = page.frameLocator(SLOT).last();
      await expect(dialog.getByLabel(`a-${run}.pdf`)).toBeChecked({ timeout: 30_000 });
      await expect(dialog.getByLabel(/^The whole message/)).not.toBeChecked();
      await expect(dialog.getByText('Paperless needs Tika for this file type')).toBeVisible();
      // "Rechnung" is the German word for invoice.
      await expect(dialog.getByLabel('Document type')).toHaveValue('Invoice');
      await expect(dialog.getByLabel('Correspondent')).toHaveValue('Stadtwerke Hildesheim');
      await footerButton(page, 'Cancel').click();

      // Select both and use the selection toolbar.
      await page.keyboard.press('Escape');
      for (const letter of ['A', 'B']) {
        const row = page.getByText(`Rechnung ${letter} ${run}`, { exact: true }).first();
        await row.click({ position: { x: 4, y: 4 }, modifiers: ['Control'] });
      }
      // The selection toolbar keeps plugin actions in its "More actions" menu when space is short.
      await expect(page.getByText('2 emails selected')).toBeVisible();
      const direct = page.getByRole('button', { name: 'Send to Paperless' });
      if (await direct.count()) {
        await direct.first().click();
      } else {
        // The closest box around the "2 emails selected" line that holds buttons: the selection toolbar.
        const toolbar = page.getByText('2 emails selected').locator('xpath=ancestor::*[.//button][1]');
        await toolbar.getByRole('button', { name: 'More actions' }).click();
        await page.getByRole('menuitem', { name: 'Send to Paperless' }).click();
      }
      const bulk = page.frameLocator(SLOT).last();
      await expect(bulk.getByLabel(`a-${run}.pdf`)).toBeChecked({ timeout: 30_000 });
      await expect(bulk.getByLabel(`b-${run}.pdf`)).toBeChecked();
      await expect(footerButton(page, 'Send 2')).toBeEnabled();
      await footerButton(page, 'Cancel').click();
    } finally {
      await uninstallPlugin(admin, PLUGIN);
    }
  });

  test('a rule the user switched on sends matching new mail', async ({ page }) => {
    const run = `e2e${Date.now()}`;
    const admin = await start(page);
    try {
      const settings = await openSettings(page);
      await settings.getByRole('button', { name: 'Add rule' }).click();
      await settings.getByRole('textbox', { name: /^From/ }).fill('@rules-test.example');
      await settings.getByLabel('Subject contains').fill(run);
      await settings.getByRole('combobox', { name: 'Tags' }).click();
      await page.getByRole('option', { name: 'Bulwark test', exact: true }).click();
      await settings.getByRole('combobox', { name: 'Tags' }).press('Escape');
      await settings.getByRole('checkbox', { name: 'Run this rule on new mail' }).check();
      await settings.getByRole('button', { name: 'Save rule' }).click();
      await expect(settings.getByText(`Mail from @rules-test.example with “${run}” in the subject`)).toBeVisible();
      await expect(settings.getByRole('switch', { name: 'Turn on the rule for @rules-test.example' })).toBeChecked();

      // New mail is what arrives after the mail page has loaded and listens
      // for changes; mail delivered while it is still loading is part of the
      // first list, not new. So wait for the page and its push connection.
      const listening = page.waitForRequest(/\/jmap\/eventsource/, { timeout: 60_000 });
      await page.getByRole('button', { name: 'Back to Mail' }).click();
      await page.waitForURL(/\/mail(\/|$)/);
      await listening;
      await page.waitForTimeout(2000);
      sendMail({ from: 'Rules Test <billing@rules-test.example>', subject: `Monthly ${run}`, pdfText: `Rule ${run}`, pdfName: `rule-${run}.pdf` });
      // No dialog: the rule sends on its own.
      await expect(page.getByText('Filed in Paperless').first()).toBeVisible({ timeout: 120_000 });
      const docs = await findDocs(run);
      expect(docs).toHaveLength(1);
      expect(docs[0].tags).toContain(5);
    } finally {
      await uninstallPlugin(admin, PLUGIN);
      await deleteDocs((await findDocs(run).catch(() => [])).map((d) => d.id));
    }
  });

  test('documents page in the navigation, on a phone too', async ({ page }) => {
    const admin = await start(page);
    try {
      await page.getByRole('link', { name: 'Paperless' }).first().click();
      const frame = page.frameLocator(SLOT).first();
      await expect(frame.getByRole('heading', { name: 'Paperless' })).toBeVisible({ timeout: 60_000 });
      const row = docRow(frame, 'Steuerbescheid 2025');
      await expect(row).toBeVisible({ timeout: 30_000 });
      // Each row's menu opens its document in Paperless.
      const [doc] = await findDocs('Steuerbescheid 2025');
      await row.getByRole('button', { name: 'Actions for Steuerbescheid 2025' }).click();
      expect(await openedUrl(page, () => page.getByRole('menuitem', { name: 'Open in Paperless' }).click())).toBe(`${PAPERLESS}/documents/${doc.id}/details`);
      await page.setViewportSize({ width: 390, height: 800 });
      await row.click();
      await expect(frame.getByRole('button', { name: 'Download' })).toBeVisible();
      await expect(frame.getByRole('button', { name: 'Open in Paperless' })).toBeVisible();
      const width = await frame.locator('.bk').first().evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
      expect(width).toBe(true);
      await frame.getByRole('button', { name: 'All documents' }).click();
      await expect(docRow(frame, 'Steuerbescheid 2025')).toBeVisible();
    } finally {
      await uninstallPlugin(admin, PLUGIN);
    }
  });
});

test('screenshots in light and dark', async ({ page }) => {
  const run = `e2e${Date.now()}`;
  sendMail({ from: 'ACME Hosting <billing@acme-hosting.example>', subject: `Invoice ${run}`, pdfText: `Shot ${run}`, pdfName: `invoice-${run}.pdf` });
  const admin = await start(page);
  try {
    for (const theme of ['light', 'dark']) {
      // preparePage answers the settings reads with this theme, so the
      // account's synced theme is never changed by the screenshots.
      await preparePage(page, { theme });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForPlugin(page, PLUGIN);
      const settings = await openSettings(page);
      await expect(settings.getByRole('heading', { name: 'Rules for new mail' })).toBeVisible({ timeout: 60_000 });
      await shoot(page, PLUGIN, 'settings', theme);

      await page.getByRole('link', { name: 'Paperless' }).first().click();
      const docs = page.frameLocator(SLOT).first();
      await expect(docRow(docs, 'ACME invoice 2026-10')).toBeVisible({ timeout: 60_000 });
      await shoot(page, PLUGIN, 'documents', theme);
      await docRow(docs, 'ACME invoice 2026-10').click();
      await expect(docs.getByRole('img', { name: 'Preview of ACME invoice 2026-10' })).toBeVisible();
      await shoot(page, PLUGIN, 'document-details', theme);

      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await waitForPlugin(page, PLUGIN);
      await openMessage(page, `Invoice ${run}`);
      await openAttachmentMenu(page);
      const dialog = page.frameLocator(SLOT).last();
      await expect(dialog.getByLabel('Correspondent')).toHaveValue('ACME Hosting', { timeout: 30_000 });
      await shoot(page, PLUGIN, 'send-dialog', theme);
      await footerButton(page, 'Cancel').click();
    }
  } finally {
    await uninstallPlugin(admin, PLUGIN);
  }
});
