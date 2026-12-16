// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { anthropicSse, streamResponse } from './helpers.mjs';
import { allStrings } from '../src/lib/i18n.js';
import { archiveChat } from '../src/lib/chat-history.js';
import { prepareMarkdown } from '../src/ui/Markdown.jsx';
import { AssistantPanel } from '../src/ui/Panel.jsx';

// Links in an answer: the model writes them, from whatever it read. A link
// whose text is not its own address shows the host it leads to next to the
// text, in the running chat, after a reload and in an earlier chat. A link
// written as its address needs no extra host. The kit's Markdown draws the
// answer (links open through the app's link checks); the host is written
// into the text before, isolated left to right (prepareMarkdown).

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const CONFIG = { anthropicBaseUrl: 'http://localhost:18099/anthropic/v1' };
const EMAIL = { id: 'M1', subject: 'Invoice 4471', receivedAt: '2026-11-10T09:00:00Z', from: [{ name: 'Billing', email: 'billing@shop.example' }], text: 'The invoice is attached.' };
const LABELLED = 'Due Friday.\n\n[View invoice](https://pay.example.net/c?d=123)';

const LRI = String.fromCharCode(0x2066);
const PDI = String.fromCharCode(0x2069);
/** The host written right after the link whose text (or bare address) is `label`, or null. */
const hostAfter = (text, label) => {
  const out = prepareMarkdown(text);
  const at = out.indexOf(label);
  if (at < 0) return null;
  let end = at + label.length;
  // A labelled link: past its "](address)".
  if (out.startsWith('](', end)) end = out.indexOf(')', end + 2) + 1;
  const m = new RegExp(`^ ${LRI}\\(([^)]+)\\)${PDI}`).exec(out.slice(end));
  return m ? `(${m[1]})` : null;
};

describe('a link in formatted text', () => {
  it('shows the host next to a text that is not its address', () => {
    expect(hostAfter(LABELLED, 'View invoice')).toBe('(pay.example.net)');
    // The link stays a link the kit opens through the app's link checks.
    expect(prepareMarkdown(LABELLED)).toContain('[View invoice](https://pay.example.net/c?d=123)');
  });

  it('shows the real host when the text is another address', () => {
    expect(hostAfter('Sign in at [https://bank.example](https://other.example/login).', 'https://bank.example')).toBe('(other.example)');
  });

  it('shows the host after a user part in the address, not the user part', () => {
    expect(hostAfter('[Your bank](https://bank.example@other.example/login)', 'Your bank')).toBe('(other.example)');
  });

  it('shows the host in lists, quotes and tables too', () => {
    const text = '- [one](https://a.example/1)\n\n> [two](https://b.example/2)\n\n| A |\n|---|\n| [three](https://c.example/3) |';
    expect(hostAfter(text, 'one')).toBe('(a.example)');
    expect(hostAfter(text, 'two')).toBe('(b.example)');
    expect(hostAfter(text, 'three')).toBe('(c.example)');
  });

  it('adds nothing to a link written as its own address (control)', () => {
    const text = 'See https://example.org/docs and [https://example.org/help](https://example.org/help).';
    expect(prepareMarkdown(text)).toBe(text);
  });

  it('adds nothing to a plain link followed by bracketed text that is no host (control)', () => {
    const text = 'See https://example.org/docs (page 2) for that.';
    expect(prepareMarkdown(text)).toBe(text);
  });

  it('leaves code alone', () => {
    const text = '```\n[x](https://evil.example/)\n```';
    expect(prepareMarkdown(text)).toBe(text);
  });
});

describe('the host next to a link, kept readable', () => {
  const RLO = '‮';

  it('is isolated left to right, so a direction change earlier in the answer can\'t turn it around', () => {
    const out = prepareMarkdown(`Pay here ${RLO}[View invoice](https://pay.example.net/c) today.`);
    expect(out).toContain(` ${LRI}(pay.example.net)${PDI}`);
  });

  it('follows a link text without direction controls', () => {
    const out = prepareMarkdown(`[${RLO}View invoice${LRI}](https://pay.example.net/c)`);
    expect(out.startsWith('[View invoice](https://pay.example.net/c)')).toBe(true);
    expect(hostAfter(`[${RLO}View invoice${LRI}](https://pay.example.net/c)`, 'View invoice')).toBe('(pay.example.net)');
  });
});

describe('a link written as its own address that could mislead', () => {
  const lookAlike = 'https://bаnk.example/login';

  it.each([
    ['with a user part, as a labelled link', '[https://bank.example@other.example/](https://bank.example@other.example/)', 'https://bank.example@other.example/', '(other.example)'],
    ['with a user part, written bare', 'Sign in at https://bank.example@other.example/login now', 'https://bank.example@other.example/login', '(other.example)'],
    ['with a look-alike letter in the host', `Sign in at ${lookAlike} now`, lookAlike, `(${new URL(lookAlike).host})`],
    ['with a punycode host', 'Sign in at https://xn--bnk-sna.example/login now', 'https://xn--bnk-sna.example/login', '(xn--bnk-sna.example)'],
    ['followed by bracketed text that looks like a host', 'Pay at https://other.example/pay (bank.example) today', 'https://other.example/pay', '(other.example)'],
  ])('shows its host %s', (_what, text, label, host) => {
    expect(hostAfter(text, label)).toBe(host);
  });

  it('shows the real host after a link text that ends in a host of its own', () => {
    expect(hostAfter('[Pay (bank.example)](https://other.example/pay)', 'Pay (bank.example)')).toBe('(other.example)');
  });
});

function makeApi({ answers = [LABELLED] } = {}) {
  let i = 0;
  const api = fakeApi({
    translations: allStrings(),
    handlers: {
      'admin.getAllConfig': async () => CONFIG,
      'proxy.fetch': async () => streamResponse(anthropicSse([answers[Math.min(i++, answers.length - 1)]])),
      'email.get': async () => EMAIL,
    },
  });
  void api.storage.set('consent:v4:anthropic:http://localhost:18099', true);
  return api;
}
async function mount(api) {
  await act(async () => { render(React.createElement(AssistantPanel, { api, email: EMAIL, selection: { text: '' }, focusRequest: 0 })); });
  return screen.findByRole('textbox', { name: 'Message to the assistant' });
}
const settled = () => waitFor(() => expect(document.querySelector('[data-turn="assistant"][data-status="running"]')).toBeNull());
const click = async (el) => { await act(async () => { fireEvent.click(el); }); };

describe('a link in the assistant panel', () => {
  it('shows its host in an answer before anything is opened', async () => {
    const api = makeApi();
    const box = await mount(api);
    await act(async () => { fireEvent.change(box, { target: { value: 'What is this about?' } }); });
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
    await settled();
    expect(document.querySelector('[data-markdown]')?.textContent).toContain(` ${LRI}(pay.example.net)${PDI}`);
    expect(api.calls('ui.openExternalUrl')).toEqual([]);
  });

  it('shows its host in a saved answer after the panel opens again', async () => {
    const api = makeApi();
    const at = Date.now();
    await api.storage.set('chat:reader', {
      id: 'c1', started: at, at,
      turns: [
        { id: 'q1', role: 'user', at, content: 'What is this about?', label: 'What is this about?', emailId: 'M1' },
        { id: 'a1', role: 'assistant', at, content: LABELLED, status: 'done', task: 'chat', show: 'chat', steps: [], replyTo: { id: 'M1', subject: 'Invoice 4471' } },
      ],
    });
    await mount(api);
    await waitFor(() => expect(document.querySelector('[data-markdown]')).toBeTruthy());
    expect(document.querySelector('[data-markdown]')?.textContent).toContain(` ${LRI}(pay.example.net)${PDI}`);
  });

  it('shows its host in an earlier chat opened from the history', async () => {
    const api = makeApi();
    await archiveChat(api, [
      { id: 'q1', role: 'user', at: 1, content: 'Who sent the invoice?', label: 'Who sent the invoice?' },
      { id: 'a1', role: 'assistant', at: 1, content: LABELLED, status: 'done', task: 'chat', show: 'chat', steps: [] },
    ], { id: 'h1', at: Date.parse('2026-11-10T10:00:00Z') });
    await mount(api);
    await click(screen.getByRole('button', { name: 'Earlier chats' }));
    await click(screen.getByText('Who sent the invoice?').closest('[role="listitem"]'));
    await waitFor(() => expect(document.querySelector('[data-read-only]')).toBeTruthy());
    expect(document.querySelector('[data-markdown]')?.textContent).toContain(` ${LRI}(pay.example.net)${PDI}`);
  });
});
