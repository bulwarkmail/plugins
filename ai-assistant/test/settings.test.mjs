// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { SettingsPanel } from '../src/ui/SettingsPanel.jsx';
import { allStrings } from '../src/lib/i18n.js';
import { DEFAULT_MODELS, resolveEndpoint } from '../src/lib/config.js';

// The plugin's settings: the Actions choice, within what the administrator allows.

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const CONFIG = { anthropicBaseUrl: 'http://localhost:18099/anthropic/v1' };

async function show(config) {
  const api = fakeApi({ translations: allStrings(), handlers: { 'config.get': async () => config } });
  await act(async () => { render(React.createElement(SettingsPanel, { api })); });
  await screen.findByText('Let the assistant look things up');
  return api;
}
const options = () => [...screen.getByRole('combobox', { name: 'Actions' }).options].map((o) => o.textContent);

describe('the Actions setting', () => {
  it('is off until the user picks a mode, and saves the choice', async () => {
    const api = await show(CONFIG);
    const select = screen.getByRole('combobox', { name: 'Actions' });
    expect(select.value).toBe('off');
    expect(options()).toEqual(['Off', 'Ask me first', 'Automatic']);
    await act(async () => { fireEvent.change(select, { target: { value: 'manual' } }); });
    expect((await api.storage.get('prefs')).actions).toBe('manual');
    expect(screen.getByRole('combobox', { name: 'Actions' }).value).toBe('manual');
  });

  it('offers only what the administrator allows', async () => {
    await show({ ...CONFIG, actions: 'manual' });
    expect(options()).toEqual(['Off', 'Ask me first']);
    cleanup();
    await show({ ...CONFIG, actions: 'off' });
    expect(screen.queryByRole('combobox', { name: 'Actions' })).toBeNull();
  });
});

describe('the text fields', () => {
  it('keep what is being typed when another choice on the page is saved', async () => {
    const api = await show(CONFIG);
    const mine = () => screen.getByRole('textbox', { name: 'Your instructions' });
    await act(async () => { fireEvent.change(mine(), { target: { value: 'Keep it short.' } }); });
    await act(async () => { fireEvent.change(document.getElementById('ai-model'), { target: { value: 'my-mod' } }); });
    await act(async () => { fireEvent.change(screen.getByRole('combobox', { name: 'Actions' }), { target: { value: 'manual' } }); });
    expect((await api.storage.get('prefs')).actions).toBe('manual');
    expect(mine().value).toBe('Keep it short.');
    expect(document.getElementById('ai-model').value).toBe('my-mod');
  });
});

describe('the model', () => {
  it('stays with the service it was typed for when the user switches to the other one', async () => {
    const api = await show({ ...CONFIG, openaiBaseUrl: 'http://localhost:18099/openai/v1', defaultProvider: 'openai' });
    const field = () => document.getElementById('ai-model');
    await act(async () => { fireEvent.change(field(), { target: { value: 'my-gpt' } }); });
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]); });
    const pick = async (value) => { await act(async () => { fireEvent.change(document.getElementById('ai-provider'), { target: { value } }); }); };
    await pick('anthropic');
    expect(field().value).toBe('');
    expect(resolveEndpoint({ config: { ...CONFIG, openaiBaseUrl: 'http://localhost:18099/openai/v1' }, prefs: await api.storage.get('prefs') }).model).toBe(DEFAULT_MODELS.anthropic);
    await pick('openai');
    expect(field().value).toBe('my-gpt');
  });
});
