// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { anthropicSse, openaiSse, streamResponse } from './helpers.mjs';
import { AssistantPanel } from '../src/ui/Panel.jsx';
import { Dialog } from '../src/ui/Dialog.jsx';
import { READER_CHAT_KEY } from '../src/lib/background.js';
import { PREFS_KEY, consentKey } from '../src/lib/assistant.js';
import { allStrings } from '../src/lib/i18n.js';
import { adminSessionOpen, connectOwnKey, isKeyError, keyChoices, openAdminSettings, ownDefaults } from '../src/lib/key-help.js';

// "Change key" on the error card of an answer the AI service refused the
// key for. The key is the administrator's (for everyone, in the admin area)
// or the user's own (when the admin allows that); the admin is a separate
// login, so the webmail says whether its session is open in this browser.

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  cleanup();
  setVisibility('visible');
});

const ADMIN_URL = 'http://localhost:18099/anthropic/v1';
const OWN_URL = 'http://localhost:18099/openai/v1';
const EMAIL = { id: 'M1', subject: 'Thursday', receivedAt: '2026-10-12T09:00:00Z', from: [{ name: 'Carol', email: 'carol@example.org' }], text: 'Can we meet on Thursday at 3?' };
const REFUSED = { status: 401, ok: false, headers: {}, body: JSON.stringify({ error: { type: 'invalid_api_key', message: 'Incorrect API key provided.' } }) };
const ASK_ADMIN = 'Ask your administrator to change the key.';

function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
}
/** The user comes back to the mail tab. */
async function comeBack() {
  setVisibility('hidden');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  setVisibility('visible');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
}

/**
 * A webmail whose AI service refuses the key until `fixed()` is called.
 * allowOwn: the admin allows own keys. session: an admin session is open
 * in this browser (null: a webmail without api.admin.hasSession).
 * dialog: what the user chooses in the "Change key" dialog.
 */
function makeApi({ allowOwn = false, session = false, dialog = null, connect = { connected: true, origin: 'http://localhost:18099' }, config = {}, prefs, refuse = () => REFUSED } = {}) {
  const state = { good: false, ownConnected: !!prefs?.useOwn, config: { anthropicBaseUrl: ADMIN_URL, anthropicModel: 'admin-model', allowUserKeys: allowOwn, ...config }, dialog, session };
  const api = fakeApi({
    translations: allStrings(),
    ...(session === null ? {} : { hostFeatures: { adminSession: true } }),
    handlers: {
      'admin.getAllConfig': async () => ({ ...state.config }),
      'admin.hasSession': async () => state.session === true,
      'admin.openConfigPage': async () => true,
      'proxy.accounts': async () => (state.ownConnected ? [{ credentialId: 'own-openai', scope: 'user', origin: 'http://localhost:18099', connected: true }] : []),
      'proxy.connect': async () => { if (connect?.connected) state.ownConnected = true; return connect; },
      'proxy.disconnect': async () => { state.ownConnected = false; return true; },
      // The user's own service here speaks the OpenAI format, the administrator's Anthropic's.
      'proxy.fetch': async (credentialId) => (state.good ? streamResponse((credentialId === 'own-openai' ? openaiSse : anthropicSse)(['It works ', 'again.'])) : refuse()),
      'ui.openDialog': async () => (typeof state.dialog === 'function' ? state.dialog() : state.dialog),
    },
  });
  // The privacy notice was answered for both services.
  for (const provider of ['anthropic', 'openai']) void api.storage.set(consentKey({ provider, origin: 'http://localhost:18099' }), true);
  if (prefs) void api.storage.set(PREFS_KEY, prefs);
  return Object.assign(api, { state, fixed: () => { state.good = true; } });
}

const click = async (el) => { await act(async () => { fireEvent.click(el); }); };
const settled = () => waitFor(() => expect(document.querySelector('[data-turn="assistant"][data-status="running"]')).toBeNull());
const card = () => document.querySelector('[data-key-error]');
const changeButton = () => document.querySelector('[data-change-key]');
const requests = (api) => api.calls('proxy.fetch');
const sentModel = (api, n = -1) => JSON.parse(requests(api).at(n).args[2].body).model;

/** The reader's panel with one question the service refused the key for. */
async function failedQuestion(api) {
  await act(async () => { render(React.createElement(AssistantPanel, { api, email: EMAIL })); });
  const input = await screen.findByRole('textbox', { name: 'Message to the assistant' });
  await act(async () => { fireEvent.change(input, { target: { value: 'When is the meeting?' } }); });
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
  await settled();
  await waitFor(() => expect(card()).not.toBeNull());
}

describe('what a key error offers', () => {
  const setup = (allowOwn, own = false) => ({ config: { allowUserKeys: allowOwn }, endpoint: { provider: 'openai', own } });

  it('is offered for the errors another key fixes, and for no other', () => {
    for (const code of ['bad_key', 'forbidden', 'quota', 'not_configured']) expect(isKeyError(code), code).toBe(true);
    for (const code of ['rate_limit', 'busy', 'timeout', 'too_long', 'not_found', 'bad_request', 'blocked', 'unreachable', 'server', 'needs_responses']) {
      expect(isKeyError(code), code).toBe(false);
      expect(keyChoices({ code, setup: setup(true), adminSession: true })).toBeNull();
    }
  });

  it('has the four states: both choices, own keys only, the admin area only, neither', () => {
    expect(keyChoices({ code: 'bad_key', setup: setup(true), adminSession: true })).toMatchObject({ whose: 'admin', own: true, everyone: true, ask: false, dialog: true });
    expect(keyChoices({ code: 'bad_key', setup: setup(true), adminSession: false })).toMatchObject({ whose: 'admin', own: true, everyone: false, ask: true, dialog: true });
    expect(keyChoices({ code: 'bad_key', setup: setup(false), adminSession: true })).toMatchObject({ whose: 'admin', own: false, everyone: true, ask: false, dialog: true });
    expect(keyChoices({ code: 'bad_key', setup: setup(false), adminSession: false })).toMatchObject({ whose: 'admin', own: false, everyone: false, ask: true, dialog: false });
  });

  it("says whose key the request used, from the request and not from what is in use now", () => {
    expect(keyChoices({ code: 'bad_key', error: { own: true }, setup: setup(true, false) }).whose).toBe('own');
    expect(keyChoices({ code: 'bad_key', error: { own: false }, setup: setup(true, true) }).whose).toBe('admin');
    // An error saved before the request's key was kept: what is in use now.
    expect(keyChoices({ code: 'bad_key', error: {}, setup: setup(true, true) }).whose).toBe('own');
  });

  it("offers the user's own key first and not the admin area when their own key was refused", () => {
    // A new key for everyone would change nothing for a user who uses their own.
    expect(keyChoices({ code: 'bad_key', error: { own: true }, setup: setup(true, true), adminSession: true }))
      .toMatchObject({ whose: 'own', own: true, everyone: false, ask: false, dialog: true });
  });

  it('names no key when nothing is set up, and says "Set up a key"', () => {
    expect(keyChoices({ code: 'not_configured', setup: { config: { allowUserKeys: true }, endpoint: null } })).toMatchObject({ named: false, setUp: true, own: true });
    expect(keyChoices({ code: 'quota', setup: setup(false) })).toMatchObject({ named: true, setUp: false });
  });

  it('starts the fields with what is in use, and never with a key', () => {
    // The user's own service.
    const own = { provider: 'anthropic', baseUrl: 'https://gateway.example/v1/', model: 'my-model' };
    expect(ownDefaults({ prefs: { own }, endpoint: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-x' } }))
      .toEqual({ provider: 'anthropic', baseUrl: 'https://gateway.example/v1', model: 'my-model' });
    // The administrator's service at the official address: its service and model, the official address.
    expect(ownDefaults({ prefs: {}, endpoint: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-x' } }))
      .toEqual({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-x' });
    // A model of the administrator's own server means nothing elsewhere.
    expect(ownDefaults({ prefs: {}, endpoint: { provider: 'openai', baseUrl: 'http://ollama:11434/v1', model: 'qwen2.5:7b' } }))
      .toEqual({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: '' });
    // Nothing set up: the first service the administrator has, else OpenAI-compatible.
    expect(ownDefaults({ config: { anthropicBaseUrl: 'https://api.anthropic.com/v1' }, prefs: {}, endpoint: null }).provider).toBe('anthropic');
    expect(ownDefaults(null)).toEqual({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: '' });
    for (const defaults of [ownDefaults({ prefs: { own: { ...own, key: 'k', secret: 's' } } })]) expect(Object.keys(defaults).sort()).toEqual(['baseUrl', 'model', 'provider']);
  });
});

describe('the admin session, as the webmail tells it', () => {
  it('is yes only when the webmail says so', async () => {
    expect(await adminSessionOpen(makeApi({ session: true }))).toBe(true);
    expect(await adminSessionOpen(makeApi({ session: false }))).toBe(false);
    // Anything but a plain yes is a no.
    const odd = fakeApi({ hostFeatures: { adminSession: true }, handlers: { 'admin.hasSession': async () => ({ open: true }) } });
    expect(await adminSessionOpen(odd)).toBe(false);
    const broken = fakeApi({ hostFeatures: { adminSession: true }, handlers: { 'admin.hasSession': async () => { throw new Error('at most 30 a minute'); } } });
    expect(await adminSessionOpen(broken)).toBe(false);
  });

  it('is no on a webmail without the call, which is never made', async () => {
    const old = makeApi({ session: null });
    expect(await adminSessionOpen(old)).toBe(false);
    expect(await openAdminSettings(old)).toBe(false);
    expect(old.calls('admin.hasSession')).toEqual([]);
    expect(old.calls('admin.openConfigPage')).toEqual([]);
    // The flag is there but switched off.
    const off = fakeApi({ hostFeatures: { adminSession: false }, handlers: { 'admin.hasSession': async () => true } });
    expect(await adminSessionOpen(off)).toBe(false);
    expect(off.calls('admin.hasSession')).toEqual([]);
  });

  it("opens the plugin's admin page without handing the webmail an address", async () => {
    const api = makeApi({ session: true });
    expect(await openAdminSettings(api)).toBe(true);
    expect(api.calls('admin.openConfigPage').map((c) => c.args)).toEqual([[]]);
  });
});

describe('saving an own key', () => {
  it('asks the webmail for the key and saves the choice with the account', async () => {
    const api = makeApi({ allowOwn: true });
    const done = await connectOwnKey(api, { provider: 'openai', baseUrl: OWN_URL, model: '  gpt-x ' });
    expect(done).toEqual({ connected: true, origin: 'http://localhost:18099' });
    // The key is typed in the webmail's own dialog: the assistant passes none.
    expect(api.calls('proxy.connect').map((c) => c.args)).toEqual([['own-openai', { mode: 'password', server: OWN_URL }]]);
    expect(await api.storage.get(PREFS_KEY)).toEqual({ useOwn: true, own: { provider: 'openai', baseUrl: OWN_URL, model: 'gpt-x' } });
  });

  it('changes nothing when the user closes the dialog', async () => {
    const api = makeApi({ allowOwn: true, connect: { connected: false } });
    expect(await connectOwnKey(api, { provider: 'openai', baseUrl: OWN_URL })).toEqual({ connected: false });
    expect(await api.storage.get(PREFS_KEY)).toBeNull();
  });
});

describe('the Change key dialog', () => {
  const DEFAULTS = { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-x' };
  function open(keyDialog, api = makeApi({ session: true })) {
    const results = [];
    render(React.createElement(Dialog, { api, keyDialog: { defaults: DEFAULTS, ...keyDialog }, onResult: (r) => results.push(r) }));
    return { api, results };
  }
  const choices = () => [...document.querySelectorAll('[data-key-choice]')].map((el) => el.getAttribute('data-key-choice'));

  it('offers both choices with own keys allowed and an admin session, the administrator\'s key first', () => {
    open({ whose: 'admin', own: true, everyone: true, ask: false });
    expect(choices()).toEqual(['everyone', 'own']);
    expect(screen.getByRole('heading', { name: 'Only for me' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'For everyone' })).toBeTruthy();
    expect(screen.queryByText(ASK_ADMIN)).toBeNull();
  });

  it('offers the own key and the line about the administrator without an admin session', () => {
    open({ whose: 'admin', own: true, everyone: false, ask: true });
    expect(choices()).toEqual(['own', 'ask']);
    expect(screen.getByText(ASK_ADMIN)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open admin settings' })).toBeNull();
  });

  it('offers only the admin area when own keys are not allowed', () => {
    open({ whose: 'admin', own: false, everyone: true, ask: false });
    expect(choices()).toEqual(['everyone']);
    expect(screen.queryByRole('heading', { name: 'Only for me' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open admin settings' }));
  });

  it("puts the user's own key first when that was the refused one, with nothing of the stored key", () => {
    open({ whose: 'own', own: true, everyone: false, ask: false, canStop: true, defaults: { provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: '' } });
    expect(choices()).toEqual(['own']);
    // The key is typed in the webmail's dialog after this one: no field here holds or takes one.
    expect(document.querySelector('input[type="password"]')).toBeNull();
    const values = [...document.querySelectorAll('input')].map((el) => el.value);
    expect(values).toEqual(['https://api.anthropic.com/v1', '']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Enter key' }));
    expect(screen.getByRole('button', { name: 'Stop using my key' })).toBeTruthy();
  });

  it('labels its fields and starts them with what is in use', () => {
    open({ whose: 'admin', own: true, everyone: false, ask: true });
    expect(screen.getByLabelText('Service').value).toBe('openai');
    expect(screen.getByLabelText('API address').value).toBe('https://api.openai.com/v1');
    expect(screen.getByLabelText('Model').value).toBe('gpt-x');
    // Another service brings its own address.
    fireEvent.change(screen.getByLabelText('Service'), { target: { value: 'anthropic' } });
    expect(screen.getByLabelText('API address').value).toBe('https://api.anthropic.com/v1');
  });

  it('answers with the service to connect, on the button and on Enter in a field', async () => {
    const { results } = open({ whose: 'admin', own: true, everyone: false, ask: true });
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: ' gpt-y ' } });
    await click(screen.getByRole('button', { name: 'Enter key' }));
    fireEvent.keyDown(screen.getByLabelText('Model'), { key: 'Enter' });
    const own = { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-y' };
    expect(results).toEqual([{ action: 'own', own }, { action: 'own', own }]);
  });

  it('keeps the dialog open on an address that is none', async () => {
    const { results } = open({ whose: 'admin', own: true, everyone: false, ask: true });
    fireEvent.change(screen.getByLabelText('API address'), { target: { value: 'not an address' } });
    await click(screen.getByRole('button', { name: 'Enter key' }));
    expect(results).toEqual([]);
    expect(screen.getByRole('alert').textContent).toBe('Enter an address starting with https://');
  });

  it("opens the plugin's admin page from the click and says so", async () => {
    const { api, results } = open({ whose: 'admin', own: true, everyone: true, ask: false });
    await click(screen.getByRole('button', { name: 'Open admin settings' }));
    expect(api.calls('admin.openConfigPage').map((c) => c.args)).toEqual([[]]);
    expect(results).toEqual([{ action: 'everyone', opened: true }]);
  });

  it('closes with nothing on Cancel, and goes back to the administrator\'s key on request', async () => {
    const { results } = open({ whose: 'own', own: true, everyone: false, ask: false, canStop: true });
    await click(screen.getByRole('button', { name: 'Stop using my key' }));
    await click(screen.getByRole('button', { name: 'Cancel' }));
    expect(results).toEqual([{ action: 'stop' }, null]);
  });
});

describe('the error card of a refused key', () => {
  it("says it was the administrator's key and to ask them, with no button, when the user can change nothing", async () => {
    const api = makeApi({ allowOwn: false, session: false });
    await failedQuestion(api);
    expect(card().textContent).toContain("The AI service didn't accept the API key. It may be wrong or expired. This is the key your administrator set up. " + ASK_ADMIN);
    expect(card().getAttribute('data-key-error')).toBe('admin');
    expect(changeButton()).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(api.calls('ui.openDialog')).toEqual([]);
  });

  it('has Change key next to Try again when own keys are allowed', async () => {
    const api = makeApi({ allowOwn: true, session: false });
    await failedQuestion(api);
    expect(changeButton().textContent).toBe('Change key');
    // The line about the administrator is in the dialog then.
    expect(card().textContent).not.toContain(ASK_ADMIN);
    await click(changeButton());
    const [opened] = api.calls('ui.openDialog').map((c) => c.args[0]);
    expect(opened).toMatchObject({
      title: 'Change the API key', slot: 'plugin-dialog',
      extraProps: { keyDialog: { whose: 'admin', own: true, everyone: false, ask: true, canStop: false, defaults: { provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: '' } } },
    });
  });

  it('has Change key with an admin session in this browser, and asks the webmail for it', async () => {
    const api = makeApi({ allowOwn: false, session: true });
    await failedQuestion(api);
    await waitFor(() => expect(changeButton()).not.toBeNull());
    expect(api.calls('admin.hasSession').length).toBeGreaterThan(0);
    await click(changeButton());
    expect(api.calls('ui.openDialog')[0].args[0].extraProps.keyDialog).toMatchObject({ own: false, everyone: true, ask: false });
  });

  it('acts as without an admin session on a webmail that can not say', async () => {
    const api = makeApi({ allowOwn: false, session: null });
    await failedQuestion(api);
    expect(card().textContent).toContain(ASK_ADMIN);
    expect(changeButton()).toBeNull();
    expect(api.calls('admin.hasSession')).toEqual([]);
  });

  it("says it was the user's own key when that was refused", async () => {
    const api = makeApi({ allowOwn: true, session: true, prefs: { useOwn: true, own: { provider: 'openai', baseUrl: OWN_URL, model: 'mine' } } });
    await failedQuestion(api);
    expect(requests(api)[0].args[0]).toBe('own-openai');
    expect(card().getAttribute('data-key-error')).toBe('own');
    expect(card().textContent).toContain('This is your own key.');
    await click(changeButton());
    // Only for me, with the way back to the administrator's key; the admin area would change nothing for this user.
    expect(api.calls('ui.openDialog')[0].args[0].extraProps.keyDialog).toMatchObject({ whose: 'own', own: true, everyone: false, ask: false, canStop: true, defaults: { provider: 'openai', baseUrl: OWN_URL, model: 'mine' } });
  });

  it('offers it for a key without credit or without the right to the model too, and not for other errors', async () => {
    for (const [refuse, text] of [
      [() => ({ status: 403, ok: false, headers: {}, body: '{}' }), "The API key isn't allowed to use this model or service."],
      [() => ({ status: 429, ok: false, headers: {}, body: JSON.stringify({ error: { type: 'insufficient_quota', message: 'You exceeded your current quota.' } }) }), 'The AI account has no credit or quota left.'],
    ]) {
      const api = makeApi({ allowOwn: true, refuse });
      await failedQuestion(api);
      expect(card().textContent).toContain(`${text} This is the key your administrator set up.`);
      expect(changeButton()).not.toBeNull();
      cleanup();
    }
    const api = makeApi({ allowOwn: true, session: true, refuse: () => ({ status: 500, ok: false, headers: {}, body: '{}' }) });
    await act(async () => { render(React.createElement(AssistantPanel, { api, email: EMAIL })); });
    const input = await screen.findByRole('textbox', { name: 'Message to the assistant' });
    await act(async () => { fireEvent.change(input, { target: { value: 'Hello?' } }); });
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
    await settled();
    await screen.findByRole('button', { name: 'Try again' });
    expect(card()).toBeNull();
    expect(changeButton()).toBeNull();
    expect(api.calls('admin.hasSession')).toEqual([]);
  });
});

describe('after the user chose', () => {
  it('saves the own key as the settings page does and asks the question again by itself', async () => {
    const own = { provider: 'openai', baseUrl: OWN_URL, model: 'my-model' };
    const api = makeApi({ allowOwn: true, dialog: { action: 'own', own } });
    await failedQuestion(api);
    expect(requests(api)).toHaveLength(1);
    expect(requests(api)[0].args[0]).toBe('anthropic');
    api.fixed();
    await click(changeButton());
    await waitFor(() => expect(requests(api)).toHaveLength(2));
    await settled();
    expect(api.calls('proxy.connect').map((c) => c.args)).toEqual([['own-openai', { mode: 'password', server: OWN_URL }]]);
    expect(await api.storage.get(PREFS_KEY)).toMatchObject({ useOwn: true, own });
    // The same question, now with the user's key and model.
    expect(requests(api)[1].args[0]).toBe('own-openai');
    expect(sentModel(api)).toBe('my-model');
    expect(JSON.stringify(JSON.parse(requests(api)[1].args[2].body))).toContain('When is the meeting?');
    expect(document.querySelectorAll('[data-turn="user"]')).toHaveLength(1);
    expect(document.querySelector('[data-turn="assistant"]').textContent).toContain('It works again.');
    expect(card()).toBeNull();
  });

  it('leaves everything as it was when the user closes the key dialog of the webmail', async () => {
    const api = makeApi({ allowOwn: true, dialog: { action: 'own', own: { provider: 'openai', baseUrl: OWN_URL, model: '' } }, connect: { connected: false } });
    await failedQuestion(api);
    api.fixed();
    await click(changeButton());
    await waitFor(() => expect(api.calls('proxy.connect')).toHaveLength(1));
    await act(async () => {});
    expect(requests(api)).toHaveLength(1);
    expect(await api.storage.get(PREFS_KEY)).toBeNull();
    expect(card()).not.toBeNull();
  });

  it('does nothing when the dialog is closed', async () => {
    const api = makeApi({ allowOwn: true, dialog: null });
    await failedQuestion(api);
    api.fixed();
    await click(changeButton());
    await act(async () => {});
    expect(api.calls('proxy.connect')).toEqual([]);
    expect(requests(api)).toHaveLength(1);
  });

  it('asks again by itself when the user comes back from the admin area, with what is set up now', async () => {
    const api = makeApi({ session: true, dialog: { action: 'everyone', opened: true } });
    await failedQuestion(api);
    await waitFor(() => expect(changeButton()).not.toBeNull());
    await click(changeButton());
    await act(async () => {});
    // Nothing yet: the user is in the other tab.
    expect(requests(api)).toHaveLength(1);
    // There they change the key, and the model with it.
    api.fixed();
    api.state.config.anthropicModel = 'new-model';
    await comeBack();
    await waitFor(() => expect(requests(api)).toHaveLength(2));
    await settled();
    expect(sentModel(api)).toBe('new-model');
    expect(document.querySelector('[data-turn="assistant"]').textContent).toContain('It works again.');
    // Once: coming back a second time asks nothing.
    await comeBack();
    await act(async () => {});
    expect(requests(api)).toHaveLength(2);
  });

  it('does not ask by itself without the user having gone to the admin area', async () => {
    const api = makeApi({ session: true });
    await failedQuestion(api);
    api.fixed();
    await comeBack();
    await act(async () => {});
    expect(requests(api)).toHaveLength(1);
  });

  it('leaves Try again to the user when the failed answer already did something', async () => {
    const api = makeApi({ session: true, dialog: { action: 'everyone', opened: true } });
    await api.storage.set(READER_CHAT_KEY, { at: Date.now(), turns: [
      { id: 'u1', role: 'user', at: Date.now(), content: 'Archive it and tell me why.', label: 'Archive it and tell me why.', typed: true },
      { id: 'a1', role: 'assistant', at: Date.now(), content: '', status: 'error', task: 'chat', show: 'chat', error: { code: 'bad_key', own: false },
        steps: [{ id: 's1', name: 'archive_message', status: 'done', action: { summary: 'Archive "Thursday"', state: 'done', undo: null } }] },
    ] });
    await act(async () => { render(React.createElement(AssistantPanel, { api, email: EMAIL })); });
    await waitFor(() => expect(changeButton()).not.toBeNull());
    await click(changeButton());
    await act(async () => {});
    api.fixed();
    await comeBack();
    await act(async () => {});
    // Asking again by itself would archive a second time.
    expect(requests(api)).toEqual([]);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('goes back to the administrator\'s key and asks again', async () => {
    const api = makeApi({ allowOwn: true, dialog: { action: 'stop' }, prefs: { useOwn: true, own: { provider: 'openai', baseUrl: OWN_URL, model: 'mine' } } });
    await failedQuestion(api);
    api.fixed();
    await click(changeButton());
    await waitFor(() => expect(requests(api)).toHaveLength(2));
    await settled();
    expect(api.calls('proxy.disconnect').map((c) => c.args)).toEqual([['own-openai']]);
    expect((await api.storage.get(PREFS_KEY)).useOwn).toBe(false);
    expect(requests(api)[1].args[0]).toBe('anthropic');
    expect(sentModel(api)).toBe('admin-model');
  });
});

describe('Try again', () => {
  it('reads the setup fresh: a model the administrator changed meanwhile is used', async () => {
    const api = makeApi();
    await failedQuestion(api);
    expect(sentModel(api)).toBe('admin-model');
    api.fixed();
    api.state.config.anthropicModel = 'changed-model';
    await click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(requests(api)).toHaveLength(2));
    await settled();
    expect(sentModel(api)).toBe('changed-model');
    expect(document.querySelectorAll('[data-turn="user"]')).toHaveLength(1);
  });

  it('asks once on a double click', async () => {
    const api = makeApi();
    await failedQuestion(api);
    api.fixed();
    const retry = screen.getByRole('button', { name: 'Try again' });
    await act(async () => { fireEvent.click(retry); fireEvent.click(retry); });
    await settled();
    await act(async () => {});
    expect(requests(api)).toHaveLength(2);
    expect(document.querySelectorAll('[data-turn="user"]')).toHaveLength(1);
  });
});

describe('nothing set up yet', () => {
  const NOTHING = { config: { anthropicBaseUrl: '' } };

  it('offers to set up a key where the user can, and takes the panel to the chat once one is there', async () => {
    const own = { provider: 'openai', baseUrl: OWN_URL, model: '' };
    const api = makeApi({ ...NOTHING, allowOwn: true, dialog: { action: 'own', own } });
    await act(async () => { render(React.createElement(AssistantPanel, { api, email: EMAIL })); });
    await screen.findByText(/The assistant is not set up yet\./);
    expect(changeButton().textContent).toBe('Set up a key');
    await click(changeButton());
    expect(api.calls('ui.openDialog')[0].args[0]).toMatchObject({ title: 'Set up an API key', extraProps: { keyDialog: { setUp: true, own: true } } });
    await screen.findByRole('textbox', { name: 'Message to the assistant' });
    expect(await api.storage.get(PREFS_KEY)).toMatchObject({ useOwn: true, own });
  });

  it('offers nothing where the user can change nothing', async () => {
    const api = makeApi({ ...NOTHING, allowOwn: false, session: false });
    await act(async () => { render(React.createElement(AssistantPanel, { api, email: EMAIL })); });
    await screen.findByText(/The assistant is not set up yet\./);
    await act(async () => {});
    expect(changeButton()).toBeNull();
  });

  it('looks again when the admin comes back from the admin area', async () => {
    const api = makeApi({ ...NOTHING, session: true, dialog: { action: 'everyone', opened: true } });
    await act(async () => { render(React.createElement(AssistantPanel, { api, email: EMAIL })); });
    await waitFor(() => expect(changeButton()).not.toBeNull());
    await click(changeButton());
    await act(async () => {});
    api.state.config.anthropicBaseUrl = ADMIN_URL;
    await comeBack();
    await screen.findByRole('textbox', { name: 'Message to the assistant' });
  });
});

describe('a panel that is itself in a dialog', () => {
  it('says whose key it was and offers no second dialog', async () => {
    const api = makeApi({ allowOwn: true, session: true });
    await act(async () => { render(React.createElement(AssistantPanel, { api, email: EMAIL, onResult: () => {} })); });
    const input = await screen.findByRole('textbox', { name: 'Message to the assistant' });
    await act(async () => { fireEvent.change(input, { target: { value: 'Hello?' } }); });
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
    await settled();
    await waitFor(() => expect(card()).not.toBeNull());
    expect(card().textContent).toContain('This is the key your administrator set up.');
    expect(changeButton()).toBeNull();
  });
});
