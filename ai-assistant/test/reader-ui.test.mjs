// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { anthropicSse, streamResponse } from './helpers.mjs';
import { ActionItems, Replies, ThreadSummary } from '../src/ui/Reader.jsx';
import { NOTICE_SURFACE, createBackground, pendingKey } from '../src/lib/background.js';
import { allStrings } from '../src/lib/i18n.js';
import plugin from '../src/index.js';

// The reader: on a phone a notice offers the quick actions and their
// answers open in the panel (no bar of its own any more); the summary of a
// whole conversation; the answer parts the panel shows for a message.

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const EMAIL = { id: 'M1', subject: 'Thursday', receivedAt: '2026-10-12T09:00:00Z', from: [{ name: 'Carol', email: 'carol@example.org' }], text: 'Can we meet on Thursday?' };
const CONFIG = { anthropicBaseUrl: 'http://localhost:18099/anthropic/v1' };

async function makeApi(answer, { consent = true, confirm = true, reply, handlers = {} } = {}) {
  const api = fakeApi({
    translations: allStrings(),
    handlers: {
      'config.get': async () => CONFIG,
      'proxy.fetch': async () => streamResponse(anthropicSse([answer])),
      'ui.confirm': async () => confirm,
      'compose.reply': reply ?? (async () => true),
      'email.get': async (id) => ({ ...EMAIL, id, text: `Text of ${id}` }),
      ...handlers,
    },
  });
  if (consent) await api.storage.set('consent:v4:anthropic:http://localhost:18099', true);
  return api;
}

const click = async (el) => { await act(async () => { fireEvent.click(el); }); };

describe('the phone reader notice', () => {
  it('offers Summarize, To-dos and dates, and Reply ideas on a phone only, and nothing while no service is set up', async () => {
    const api = await makeApi('');
    const bg = createBackground(api);
    await bg.activate();
    expect(plugin.slots['email-banner']).toBeUndefined();
    expect(bg.hooks.onReaderNotices([], { email: EMAIL, deviceType: 'desktop' })).toEqual([]);
    expect(bg.hooks.onReaderNotices([], { email: EMAIL, deviceType: 'tablet' })).toEqual([]);
    const [notice] = bg.hooks.onReaderNotices([], { email: EMAIL, deviceType: 'mobile' });
    // A line and three buttons: no label that only repeats the icon's name in a box of its own.
    expect(notice).toMatchObject({ id: 'assistant', icon: 'sparkles', title: 'AI assistant', dismissible: true });
    expect(notice.actions).toEqual([
      { id: 'summary', label: 'Summarize', primary: true },
      { id: 'actions', label: 'To-dos and dates' },
      { id: 'replies', label: 'Reply ideas' },
    ]);
    const off = createBackground(fakeApi({ translations: allStrings(), handlers: { 'config.get': async () => ({}) } }));
    await off.activate();
    expect(off.hooks.onReaderNotices([], { email: EMAIL, deviceType: 'mobile' })).toEqual([]);
  });

  it('opens the panel (full screen on a phone) with the quick action waiting for it', async () => {
    const api = await makeApi('', { handlers: { 'ui.openPanel': async () => true } });
    const bg = createBackground(api);
    await bg.activate();
    bg.hooks.onAction({ surface: NOTICE_SURFACE, actionId: 'replies', context: { emailId: 'M1', noticeId: 'assistant' } });
    await waitFor(() => expect(api.calls('ui.openPanel')).toHaveLength(1));
    expect(api.calls('ui.openPanel')[0].args).toEqual(['email-detail-sidebar']);
    expect(await api.storage.get(pendingKey('reader', 'M1'))).toMatchObject({ action: 'replies' });
    // Closing the notice asks for nothing.
    bg.hooks.onAction({ surface: NOTICE_SURFACE, actionId: 'dismiss', context: { emailId: 'M1', noticeId: 'assistant' } });
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls('ui.openPanel')).toHaveLength(1);
  });
});

describe('the conversation summary', () => {
  const IDS = ['a', 'b', 'c'];

  it('is one button until asked, then the summary as formatted text with Copy and Close', async () => {
    const api = await makeApi('- Carol wants to meet on Thursday.\n- No time given.', { handlers: { 'ui.copyText': async () => true } });
    await act(async () => { render(React.createElement(ThreadSummary, { api, emailIds: IDS })); });
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Summarize this conversation (3 messages)']);
    // The old eyebrow named the icon: gone.
    expect(document.body.textContent).not.toContain('AI assistant');
    await click(screen.getByRole('button', { name: 'Summarize this conversation (3 messages)' }));
    await waitFor(() => expect(document.querySelector('[data-markdown]')?.textContent).toBe('- Carol wants to meet on Thursday.\n- No time given.'));
    await click(screen.getByRole('button', { name: 'Copy' }));
    // The host's clipboard, with its own "Copied" note.
    expect(api.calls('ui.copyText').map((c) => c.args[0])).toEqual(['- Carol wants to meet on Thursday.\n- No time given.']);
    await click(screen.getByRole('button', { name: 'Close' }));
    expect(document.querySelector('[data-markdown]')).toBeNull();
  });

  it('stays with its conversation when another one is opened while the messages are read', async () => {
    const reads = [];
    const api = await makeApi('Summary', { handlers: { 'email.get': () => new Promise((resolve) => { reads.push(resolve); }) } });
    let view;
    await act(async () => { view = render(React.createElement(ThreadSummary, { api, emailIds: ['a', 'b'] })); });
    await click(screen.getByRole('button', { name: 'Summarize this conversation (2 messages)' }));
    await act(async () => { view.rerender(React.createElement(ThreadSummary, { api, emailIds: IDS })); });
    await act(async () => { for (const answer of reads) answer(EMAIL); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(api.calls('proxy.fetch')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Summarize this conversation (3 messages)' }).disabled).toBe(false);
  });

  it('asks with the host\'s confirm before the first request, and sends nothing when declined', async () => {
    const api = await makeApi('Summary', { consent: false, confirm: false });
    await act(async () => { render(React.createElement(ThreadSummary, { api, emailIds: IDS })); });
    await click(screen.getByRole('button', { name: 'Summarize this conversation (3 messages)' }));
    await waitFor(() => expect(api.calls('ui.confirm')).toHaveLength(1));
    expect(api.calls('ui.confirm')[0].args[0].title).toBe('Send text to the AI service?');
    expect(api.calls('proxy.fetch')).toHaveLength(0);
  });
});

describe('the answer parts', () => {
  it('opens a reply that already says the chosen idea', async () => {
    const api = await makeApi('');
    await act(async () => { render(React.createElement(Replies, { api, email: EMAIL, answer: '["Yes, Thursday works.", "Could we do Friday instead?", "Sorry, I can\'t this week."]' })); });
    const buttons = screen.getAllByRole('button', { name: 'Reply' });
    expect(buttons).toHaveLength(3);
    await click(buttons[1]);
    expect(api.calls('compose.reply').map((c) => c.args)).toEqual([['M1', { text: 'Could we do Friday instead?' }]]);
  });

  it('tells the user when the reply could not be opened', async () => {
    const api = await makeApi('', { reply: async () => { throw new Error('compose.reply: the message is not open in the reader'); } });
    await act(async () => { render(React.createElement(Replies, { api, email: EMAIL, answer: '["Yes."]' })); });
    await click(screen.getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(api.calls('toast.error')).toHaveLength(1));
    expect(api.calls('toast.error')[0].args[0]).toMatch(/Couldn't open the reply/);
  });

  it('lists to-dos and dates as a list, without hand-made bullets or middle dots', async () => {
    const api = await makeApi('');
    const answer = '{"tasks":[{"text":"Send the slides","due":"2026-10-14"}],"dates":[{"text":"Meeting","date":"2026-10-15","time":"14:00"}]}';
    await act(async () => { render(React.createElement(ActionItems, { api, answer })); });
    const [tasks, dates] = [...document.querySelectorAll('[data-markdown]')].map((el) => el.textContent);
    expect(tasks).toMatch(/^- Send the slides, .*14/);
    expect(dates).toMatch(/^- .*15.*: Meeting$/);
    expect(document.body.textContent).not.toMatch(/[•·]/);
    expect(screen.getByRole('button', { name: 'Copy list' })).toBeTruthy();
  });
});
