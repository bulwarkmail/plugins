// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi as bareFakeApi } from '../../test-utils/fake-api.mjs';
import { makeUi, bannerRows } from '../src/ui.js';
import { composeActions, handleComposeAction, intentFor, forgetComposer, publishComposeActions, resetComposers } from '../src/compose-actions.js';
import { noticesFor } from '../src/notices.js';
import { parseCertificatePemOrDer, extractCertificateInfo, issuerCapabilities, pemCertificates } from '../src/certificate-utils.js';
import { makeCa, makeLeaf, pem } from './helpers/test-certificates.mjs';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'smime', 'manifest.json'), 'utf8'));
const fakeApi = (opts = {}) => bareFakeApi({ translations: manifest.locales, ...opts });
const t = (key, vars) => fakeApi().i18n.t(key, vars);

afterEach(cleanup);

function deps(over = {}) {
  return {
    VERIFY_PREFIX: 'verify:',
    DEFAULT_PREFS: { defaultSign: false, defaultEncrypt: false },
    NOT_PRIVILEGED_MSG: 'not privileged',
    settings: () => ({}),
    isCapable: async () => true,
    getPrefs: async () => ({ defaultSign: false, defaultEncrypt: false }),
    setPrefs: async () => {},
    detectSmime: () => ({ type: null }),
    ensureKeyUnlocked: async () => null,
    listKeyRecords: async () => [],
    getSessionKeys: async () => null,
    listPublicCerts: async () => [],
    detached: () => true,
    ...over,
  };
}

describe('composer Options entries', () => {
  it('are check items carrying the stored intent', () => {
    const actions = composeActions({ intent: { sign: true, encrypt: false }, ready: true, detached: true, t });
    expect(actions.map((a) => [a.id, a.checked])).toEqual([['sign', true], ['encrypt', false]]);
    expect(actions[0].description).toMatch(/Detached/);
    for (const a of actions) expect(a.description.length).toBeLessThanOrEqual(120);
  });

  it('stay unchecked and say why without a key', () => {
    const actions = composeActions({ intent: { sign: true, encrypt: true }, ready: false, detached: true, t });
    expect(actions.every((a) => a.checked === false)).toBe(true);
    expect(actions[0].description).toMatch(/Import your S\/MIME key/);
  });

  it('a click flips that entry in its composer only, without declaring new defaults', async () => {
    resetComposers();
    const api = fakeApi();
    const d = deps({ listKeyRecords: async () => [{ id: 'k' }] });
    await publishComposeActions(api, d);
    await handleComposeAction(api, d, { surface: 'composer-options-menu', actionId: 'encrypt', context: { composerId: 'c1' } });
    expect(api.calls('ui.setActions')).toHaveLength(1);
    const states = api.calls('ui.setActionState').map((c) => c.args);
    expect(states.find((a) => a[1] === 'encrypt')).toEqual(['composer-options-menu', 'encrypt', { composerId: 'c1', checked: true }]);
    // Signing inside the encryption now, which the Sign entry says in that composer.
    expect(states.find((a) => a[1] === 'sign')[2]).toMatchObject({ composerId: 'c1', checked: false, description: t('compose.signInside') });
    expect(await intentFor('c1', d)).toEqual({ sign: false, encrypt: true });
    expect(await intentFor('c2', d)).toEqual({ sign: false, encrypt: false });
    forgetComposer('c1');
    expect(await intentFor('c1', d)).toEqual({ sign: false, encrypt: false });
  });

  it('a click without a key changes nothing and explains', async () => {
    resetComposers();
    const api = fakeApi();
    await handleComposeAction(api, deps(), { surface: 'composer-options-menu', actionId: 'sign', context: { composerId: 'c1' } });
    expect(api.calls('ui.setActionState')).toEqual([]);
    expect(await intentFor('c1', deps())).toEqual({ sign: false, encrypt: false });
    expect(api.calls('toast.info')).toHaveLength(1);
  });

  it('a new composer starts from the defaults in Settings', async () => {
    resetComposers();
    const api = fakeApi();
    const d = deps({ listKeyRecords: async () => [{ id: 'k' }], getPrefs: async () => ({ defaultSign: true, defaultEncrypt: false }) });
    await publishComposeActions(api, d);
    const last = api.calls('ui.setActions').at(-1).args[1];
    expect(last.map((a) => [a.id, a.checked])).toEqual([['sign', true], ['encrypt', false]]);
    expect(await intentFor('new-one', d)).toEqual({ sign: true, encrypt: false });
  });
});

describe('reader notices', () => {
  const valid = { isEncrypted: true, decryptionSuccess: true, isSigned: true, signatureValid: true, signerVerified: true, fromEmail: 'a@x.org', signerCert: { email: 'a@x.org', notAfter: '2999-01-01', notBefore: '2000-01-01' }, signerEmailMatch: true };

  it('gives one notice per line, in the status tone, without the small label above', () => {
    const notices = noticesFor(valid, t);
    expect(notices.map((n) => n.tone)).toEqual(['success', 'success']);
    expect(notices[1]).toMatchObject({ title: 'Valid signature by a@x.org', actions: [{ id: 'details', label: t('banner.showDetails') }] });
    expect(JSON.stringify(notices)).not.toMatch(new RegExp(t('banner.signature')));
  });

  it('offers Unlock now on a locked message', () => {
    const rows = bannerRows({ isEncrypted: true, decryptionError: 'locked' }, { t });
    expect(rows).toEqual([expect.objectContaining({ tone: 'warning', action: 'unlock' })]);
    expect(noticesFor({ isEncrypted: true, decryptionError: 'locked' }, t)[0].actions[0]).toMatchObject({ id: 'unlock', primary: true });
  });

  it('says when only part of the message is signed', () => {
    expect(noticesFor({ partlySigned: true }, t)[0]).toMatchObject({ tone: 'warning', title: t('banner.partlySigned') });
  });

  it('draws the certificate details in the dialog', async () => {
    const api = fakeApi();
    const { DetailsDialog } = makeUi(api, deps());
    await act(async () => { render(React.createElement(DetailsDialog, { status: valid, emailId: 'm1' })); });
    expect(screen.getByText(/Certificate is for the sender's address/)).toBeTruthy();
    expect(document.querySelector('[style]')).toBeNull();
  });

  it('writes the certificate times by the clock the user chose, whatever the language', async () => {
    for (const [timeFormat, shows] of [['24h', false], ['12h', true]]) {
      const { DetailsDialog } = makeUi(fakeApi({ timeFormat }), deps());
      await act(async () => { render(React.createElement(DetailsDialog, { status: valid, emailId: 'm1' })); });
      expect(/\d\s[AP]M/.test(document.body.textContent)).toBe(shows);
      cleanup();
    }
  });
});

describe('settings section', () => {
  it('lists keys as rows with Unlock and Delete, and defaults as switches', async () => {
    const api = fakeApi();
    const d = deps({
      listKeyRecords: async () => [{ id: 'k1', email: 'me@x.org', algorithm: 'RSA', notBefore: '2020-01-01', notAfter: '2000-01-01', capabilities: { canSign: true } }],
    });
    const { SettingsSection } = makeUi(api, d);
    await act(async () => { render(React.createElement(SettingsSection)); });
    const row = screen.getAllByRole('listitem')[0];
    expect(row.textContent).toMatch(/me@x.org/);
    expect(row.textContent).toMatch(/Expired/);
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete key' })).toBeTruthy();
    expect(screen.getAllByRole('switch').map((s) => s.getAttribute('aria-label'))).toEqual(['Sign new messages', 'Encrypt new messages']);
    expect(document.querySelector('input[type=checkbox]')).toBeNull();
  });

  it('tells the composer when a default changes', async () => {
    const api = fakeApi();
    let told = 0;
    const saved = [];
    const { SettingsSection } = makeUi(api, deps({ setPrefs: async (p) => { saved.push(p); }, onKeysChanged: async () => { told++; } }));
    await act(async () => { render(React.createElement(SettingsSection)); });
    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: 'Sign new messages' })); });
    expect(saved).toEqual([{ defaultSign: true, defaultEncrypt: false }]);
    expect(told).toBe(1);
  });

  it('marks certificates from signed mail nobody vouches for, and removes all of them in one go', async () => {
    let certs = [
      { id: 'c1', email: 'bob@x.org', source: 'manual', notAfter: '2999-01-01' },
      { id: 'c2', email: 'carol@x.org', source: 'signed-email', notAfter: '2999-01-01' },
      { id: 'c3', email: 'dan@x.org', source: 'signed-email', notAfter: '2999-01-01' },
      { id: 'c4', email: 'erin@x.org', source: 'signed-email', notAfter: '2999-01-01' },
    ];
    const { SettingsSection } = makeUi(fakeApi(), deps({
      listPublicCerts: async () => certs,
      unverifiedFromMail: async (list) => new Set(list.filter((c) => c.id === 'c3' || c.id === 'c4').map((c) => c.id)),
      deletePublicCert: async (id) => { certs = certs.filter((c) => c.id !== id); },
    }));
    await act(async () => { render(React.createElement(SettingsSection)); });
    const rowOf = (email) => screen.getByText(email).closest('[role=listitem]');
    expect(rowOf('carol@x.org').textContent).toMatch(/from a signed message ·/);
    expect(rowOf('dan@x.org').textContent).toMatch(/from a signed message, not verified/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove unverified certificates from signed mail' })); });
    expect(certs.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(screen.queryByRole('button', { name: 'Remove unverified certificates from signed mail' })).toBeNull();
  });
});

describe('trusted issuers and certificates', () => {
  const certDeps = (over = {}) => {
    const saved = [];
    return {
      saved,
      d: deps({
        listTrusted: async () => saved,
        saveTrusted: async (r) => { saved.push(r); },
        deleteTrusted: async () => {},
        generateUUID: () => `id-${saved.length}`,
        parseCertificatePemOrDer, extractCertificateInfo, issuerCapabilities, pemCertificates,
        ...over,
      }),
    };
  };
  // The import reads and checks the file asynchronously and ends with a toast either way;
  // assertions before that toast would race it (they lost on Linux).
  const pickFile = async (api, label, text) => {
    const input = screen.getByLabelText(label);
    Object.defineProperty(input, 'files', { value: [{ name: 'ca.pem', arrayBuffer: async () => new TextEncoder().encode(text).buffer }], configurable: true });
    await act(async () => { fireEvent.change(input); });
    await waitFor(() => expect(api.calls('toast.success').length + api.calls('toast.error').length).toBeGreaterThan(0));
  };

  it('forgets the answers about a recipient certificate when it is imported or removed', async () => {
    const bob = await makeLeaf(null, { emails: ['bob@example.org'] });
    const api = fakeApi();
    let certs = [];
    const forgotten = [];
    const { d } = certDeps({
      listPublicCerts: async () => certs,
      savePublicCert: async (c) => { certs = [...certs, c]; },
      deletePublicCert: async (id) => { certs = certs.filter((c) => c.id !== id); },
      forgetCertificateAnswers: async (fingerprint) => { forgotten.push(fingerprint); },
    });
    const { SettingsSection } = makeUi(api, d);
    await act(async () => { render(React.createElement(SettingsSection)); });
    await pickFile(api, 'Certificate file', pem(bob.der));
    const { fingerprint } = certs[0];
    expect(forgotten).toEqual([fingerprint]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove certificate' })); });
    await waitFor(() => expect(forgotten).toEqual([fingerprint, fingerprint]));
    expect(certs).toEqual([]);
  });

  it('imports everyone\'s certificate from a file with several, and leaves their issuers alone', async () => {
    const root = await makeCa('Example Root');
    const issuing = await makeCa('Example Mail CA', { issuer: root });
    const bob = await makeLeaf(issuing, { cn: 'Bob', emails: ['bob@example.org'] });
    const carol = await makeLeaf(null, { cn: 'Carol', emails: ['carol@example.org'] });
    const importing = async (file) => {
      const api = fakeApi();
      const certs = [];
      const { d } = certDeps({ savePublicCert: async (c) => { certs.push(c); } });
      const { SettingsSection } = makeUi(api, d);
      await act(async () => { render(React.createElement(SettingsSection)); });
      await pickFile(api, 'Certificate file', file);
      cleanup();
      return { api, emails: certs.map((c) => c.email) };
    };
    const chain = await importing([bob, issuing, root].map((c) => pem(c.der)).join('\n'));
    expect(chain.emails).toEqual(['bob@example.org']);
    const people = await importing([bob, carol, bob].map((c) => pem(c.der)).join('\n'));
    expect(people.emails).toEqual(['bob@example.org', 'carol@example.org']);
    expect(people.api.calls('toast.success')[0].args[0]).toBe('Imported certificate for bob@example.org, carol@example.org');
    const issuers = await importing([issuing, root].map((c) => pem(c.der)).join('\n'));
    expect(issuers.emails).toEqual([]);
    expect(issuers.api.calls('toast.error')[0].args[0]).toBe('Certificate import failed: The certificate has no email address');
    const addressed = await makeCa('Mail CA', { issuer: root, email: 'ca@example.org' });
    expect((await importing([addressed, root].map((c) => pem(c.der)).join('\n'))).emails).toEqual([]);
    const damaged = await importing([pem(bob.der), pem(new Uint8Array([1, 2, 3])), pem(carol.der)].join('\n'));
    expect(damaged.emails).toEqual(['bob@example.org', 'carol@example.org']);
    expect(damaged.api.calls('toast.error')[0].args[0]).toMatch(/^Certificate import failed: /);
  });

  it('imports a certificate authority from a PEM file as a trusted issuer', async () => {
    const ca = await makeCa('Example Corp Mail CA');
    const api = fakeApi();
    const { d, saved } = certDeps();
    const { SettingsSection } = makeUi(api, d);
    await act(async () => { render(React.createElement(SettingsSection)); });
    await pickFile(api, 'Issuer certificate file', pem(ca.der));
    expect(saved).toEqual([expect.objectContaining({ kind: 'issuer', subject: 'CN=Example Corp Mail CA' })]);
    expect(new Uint8Array(saved[0].certificate)).toEqual(ca.der);
    expect(api.calls('toast.success')[0].args[0]).toBe('Trusted issuer added: Example Corp Mail CA');
    expect(screen.getByText('Example Corp Mail CA')).toBeTruthy();
  });

  it('refuses a certificate that may not issue certificates', async () => {
    const leaf = await makeLeaf(null, { emails: ['bob@example.org'] });
    const api = fakeApi();
    const { d, saved } = certDeps();
    const { SettingsSection } = makeUi(api, d);
    await act(async () => { render(React.createElement(SettingsSection)); });
    await pickFile(api, 'Issuer certificate file', pem(leaf.der));
    expect(saved).toEqual([]);
    expect(api.calls('toast.error')[0].args[0]).toMatch(/^Couldn’t add the issuer: This certificate can’t issue certificates/);
  });

  it('refuses a certificate authority with name constraints, and says why', async () => {
    const ca = await makeCa('Corp Constrained CA', { nameConstraints: 'corp.example' });
    const api = fakeApi();
    const { d, saved } = certDeps();
    const { SettingsSection } = makeUi(api, d);
    await act(async () => { render(React.createElement(SettingsSection)); });
    await pickFile(api, 'Issuer certificate file', pem(ca.der));
    expect(saved).toEqual([]);
    expect(api.calls('toast.error')[0].args[0]).toMatch(/^Couldn’t add the issuer: This certificate authority limits which addresses it may vouch for \(name constraints\)/);
  });

  it('lists the issuers the admin set, without a way to remove them', async () => {
    const ca = await makeCa('Admin Root');
    const { d } = certDeps({ adminIssuers: async () => [ca.der.buffer.slice(0)] });
    const { SettingsSection } = makeUi(fakeApi(), d);
    await act(async () => { render(React.createElement(SettingsSection)); });
    const row = (await screen.findByText('Admin Root')).closest('[role=listitem]');
    expect(row.textContent).toMatch(/From your administrator/);
    expect(row.querySelector('button')).toBeNull();
  });

  it('keeps the certificate of a signature as trusted after the user confirms, and verifies again', async () => {
    const api = fakeApi({ handlers: { 'ui.confirm': async () => true } });
    const status = {
      isSigned: true, signatureValid: true, cryptoValid: true, signerEmailMatch: true, fromEmail: 'bob@example.org',
      signerVerified: false, trustReasons: ['issuer'],
      signerCert: { email: 'bob@example.org', emails: ['bob@example.org'], subject: 'CN=Bob', issuer: 'CN=Somebody', fingerprint: 'ab:cd', notAfter: '2999-01-01', notBefore: '2000-01-01' },
    };
    expect(noticesFor(status, t)[0].tone).toBe('warning');
    const rendered = [];
    const onResult = (value) => rendered.push(['closed', value]);
    const { d, saved } = certDeps({ renderAfresh: async (id) => { rendered.push(['render', id]); } });
    const { DetailsDialog } = makeUi(api, d);
    await act(async () => { render(React.createElement(DetailsDialog, { status, emailId: 'm5', onResult })); });
    expect(screen.getByText('Revocation is not checked')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trust this certificate' })); });
    expect(api.calls('ui.confirm')[0].args[0].message).toContain('ab:cd');
    expect(saved).toEqual([expect.objectContaining({ kind: 'signer', fingerprint: 'ab:cd', emails: ['bob@example.org'] })]);
    expect(rendered).toEqual([['render', 'm5'], ['closed', 'trusted']]);
  });

  it('keeps nothing when the user says no', async () => {
    const api = fakeApi({ handlers: { 'ui.confirm': async () => false } });
    const status = {
      isSigned: true, signatureValid: true, signerVerified: false, trustReasons: ['self'], fromEmail: 'bob@example.org', signerEmailMatch: true,
      signerCert: { email: 'bob@example.org', fingerprint: 'ab:cd', notAfter: '2999-01-01', notBefore: '2000-01-01' },
    };
    const { d, saved } = certDeps({ renderAfresh: async () => {} });
    const { DetailsDialog } = makeUi(api, d);
    await act(async () => { render(React.createElement(DetailsDialog, { status, emailId: 'm6' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trust this certificate' })); });
    expect(saved).toEqual([]);
  });
});
