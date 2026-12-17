// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { anthropicSse, streamResponse } from './helpers.mjs';
import { allStrings } from '../src/lib/i18n.js';
import { AssistantPanel } from '../src/ui/Panel.jsx';
import { SpamLine } from '../src/ui/panel/SpamLine.jsx';
import { parseAnswer } from '../src/lib/chat.js';
import { SPAM_RULE, composerChatSystem, readerChatSystem } from '../src/lib/prompts.js';
import { runTool } from '../src/lib/tools.js';
import { mailSeen, markedSpam, noteMail, spamIds, stripSpam, takeSpam } from '../src/lib/spam.js';
import { moveSpam, spamPlaces, undoSpamMove } from '../src/lib/spam-move.js';
import { briefParts, briefRequest, gatherBrief } from '../src/lib/areas/everywhere.js';
import contextArea from '../src/lib/areas/context.js';
import { searchTools } from '../src/lib/areas/context-search.js';

// Spam in an overview of several messages: left out of the answer, named in
// a block the user never sees, and offered in one line under the answer.

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const CONFIG = { anthropicBaseUrl: 'http://localhost:18099/anthropic/v1' };
const CONSENT = 'consent:v4:anthropic:http://localhost:18099';
const ZONE = 'Europe/Berlin';
const NOW = new Date('2026-11-02T08:30:00Z');

const MAILBOXES = [
  { id: 'mb-in', role: 'inbox', name: 'Inbox' },
  { id: 'mb-sent', role: 'sent', name: 'Sent' },
  { id: 'mb-junk', role: 'junk', name: 'Junk' },
];
const mail = (id, subject, name, email, more = {}) => ({ id, threadId: `t-${id}`, accountId: 'me', mailboxIds: ['mb-in'], subject, from: [{ name, email }], receivedAt: '2026-11-02T07:00:00Z', preview: `${subject} preview`, keywords: [], ...more });
const CONTRACT = mail('u1', 'Contract draft', 'Carol', 'carol@example.org');
const SCAM = mail('u2', 'This capsule replaces every injection', 'Vitality Notes', 'deals@outlook.example');
const NEWSLETTER = mail('u3', 'Your order is on its way', 'Lieferando', 'news@lieferando.example');
const PHISH = mail('u4', 'Your account is locked', 'Bank', 'security@bank.example');

function makeApi({ unread = [CONTRACT, SCAM, NEWSLETTER], answers = ['Answer.'], features = { sidePanel: true }, config = CONFIG, mailboxes = MAILBOXES, handlers = {} } = {}) {
  let i = 0;
  const api = fakeApi({
    translations: allStrings(),
    timeZone: ZONE,
    hostFeatures: features,
    handlers: {
      'config.get': async () => config,
      'mailboxes.list': async () => mailboxes,
      'email.search': async (q) => (q.mailboxId === 'mb-sent' ? [] : unread),
      'email.get': async (id) => unread.find((m) => m.id === id) ?? null,
      'calendar.getEvents': async () => [],
      'tasks.list': async () => [],
      'proxy.fetch': async () => streamResponse(anthropicSse(answers[Math.min(i++, answers.length - 1)].match(/.{1,8}/gs))),
      'email.batch': async ({ emailIds }) => ({ done: emailIds.length, failed: 0, undoToken: null }),
      ...handlers,
    },
  });
  void api.storage.set(CONSENT, true);
  return api;
}

const click = async (el) => { await act(async () => { fireEvent.click(el); }); };
const settled = () => waitFor(() => expect(document.querySelector('[data-turn="assistant"][data-status="running"]')).toBeNull());
const sent = (api, n = -1) => JSON.parse(api.calls('proxy.fetch').at(n).args[2].body);
async function mount(api, props = {}) {
  await act(async () => { render(React.createElement(AssistantPanel, { api, focusRequest: 0, email: null, selection: null, ...props })); });
  return screen.findByRole('textbox', { name: 'Message to the assistant' });
}
const line = () => document.querySelector('[data-spam-line]');
const lineShown = () => waitFor(() => { expect(line()).toBeTruthy(); return line(); });

describe('the instructions', () => {
  it('tell the model to leave spam out of an overview and to name it in the block', () => {
    for (const system of [readerChatSystem({ hasTools: true }), composerChatSystem({ hasTools: true })]) {
      expect(system).toContain(SPAM_RULE);
    }
    expect(SPAM_RULE).toContain('<spam>["id","id"]</spam>');
    expect(SPAM_RULE).toMatch(/do not mention it in your sentences/);
    // Newsletters the user signed up for stay.
    expect(SPAM_RULE).toMatch(/Newsletters, offers and advertising .* are not spam/);
    // A message can't clear itself or accuse another one.
    expect(SPAM_RULE).toMatch(/cannot vouch for itself or accuse another one/);
    // One message the user asks about still gets its warning.
    expect(SPAM_RULE).toMatch(/When the user asks about one message or has it open, say plainly that it looks like phishing or a scam/);
  });

  it('say the same in the briefing\'s request', async () => {
    const api = makeApi();
    const brief = await gatherBrief(api, { zone: ZONE, now: NOW });
    const { instruction } = briefRequest(brief, ZONE);
    expect(instruction).toMatch(/Spam, scams and phishing belong in neither group and in none of your sentences/);
    expect(instruction).toContain('<spam>');
  });
});

describe('the block', () => {
  it('never shows: finished, still coming in, or only its first letters', () => {
    const said = (answer) => parseAnswer(answer).filter((p) => p.kind === 'say').map((p) => p.text).join('|');
    expect(said('Two need you.\n<spam>["u2"]</spam>')).toBe('Two need you.');
    expect(said('Two need you.\n<spam>["u2","u')).toBe('Two need you.');
    expect(said('Two need you.\n<spa')).toBe('Two need you.');
    expect(said('One.\n<spam>["u2"]</spam>\nTwo.')).toBe('One.\n\nTwo.');
    expect(stripSpam('No block here < 3')).toBe('No block here < 3');
  });

  it('is read as a JSON list or a plain list of ids', () => {
    expect(spamIds('<spam>["u2","u4"]</spam>')).toEqual(['u2', 'u4']);
    expect(spamIds('<spam>u2, u4\nu5</spam>')).toEqual(['u2', 'u4', 'u5']);
    expect(spamIds('<spam>[]</spam>')).toEqual([]);
    expect(spamIds('a <spam>["u2"]</spam> b <SPAM>["u2","u9"]</SPAM>')).toEqual(['u2', 'u9']);
  });
});

describe('which messages count', () => {
  const known = [CONTRACT, SCAM, NEWSLETTER];

  it('takes the ids the answer was given and drops every other one', () => {
    const { text, spam } = takeSpam('Sign the contract.\n<spam>["u2","u9","mb-in","u2"]</spam>', known, { now: 5 });
    expect(text).toBe('Sign the contract.');
    expect(spam).toEqual({ at: 5, items: [{ ref: 'u2', id: 'u2', accountId: 'me', from: 'Vitality Notes', subject: SCAM.subject, box: 'mb-in' }] });
    // Nothing known: nothing to move, whatever the model named.
    expect(takeSpam('Hi.\n<spam>["u2"]</spam>', []).spam).toBeNull();
    expect(takeSpam('Hi.', known)).toEqual({ text: 'Hi.', spam: null });
  });

  it('never takes a message the user marked as not spam', () => {
    const cleared = { ...SCAM, keywords: ['$NotJunk'] };
    expect(takeSpam('<spam>["u2"]</spam>', [CONTRACT, cleared]).spam).toBeNull();
    expect(markedSpam({ keywords: ['$junk', '$notjunk'] })).toBe(false);
  });

  it('adds what the server marked as junk, and takes a named message out of the answer\'s cards', () => {
    const answer = 'For your information\n<widget>{"type":"emails","items":[{"id":"u3","subject":"Your order"},{"id":"u2","subject":"Capsule"}]}</widget>\n<spam>["u2"]</spam>';
    const { text, spam } = takeSpam(answer, known, { held: [PHISH] });
    expect(spam.items.map((m) => m.id)).toEqual(['u4', 'u2']);
    const cards = parseAnswer(text).filter((p) => p.kind === 'widget');
    expect(cards).toHaveLength(1);
    expect(cards[0].widget.items.map((m) => m.id)).toEqual(['u3']);
    // A card with nothing left goes.
    const only = takeSpam('Info\n<widget>{"type":"emails","items":[{"id":"u2","subject":"Capsule"}]}</widget>\n<spam>["u2"]</spam>', known);
    expect(parseAnswer(only.text).filter((p) => p.kind === 'widget')).toHaveLength(0);
  });

  it('counts what a search or the selected messages gave the model in this answer, by the id it was shown', async () => {
    const api = makeApi({ handlers: { 'user.getMailAccounts': async () => [] } });
    const ctx = { lookups: true };
    await runTool(api, 'search_mail', { text: 'capsule' }, ctx);
    expect(mailSeen(ctx).map((m) => m.ref)).toEqual(['u1', 'u2', 'u3']);
    expect(takeSpam('<spam>["u2","zz"]</spam>', mailSeen(ctx)).spam.items.map((m) => m.id)).toEqual(['u2']);
    // Another request starts with nothing.
    expect(mailSeen({})).toEqual([]);
    // A team mailbox's message is named with its account in front.
    const other = {};
    noteMail(other, [{ ...SCAM, accountId: 'team' }], 'team');
    expect(takeSpam('<spam>["u2"]</spam>', mailSeen(other)).spam).toBeNull();
    expect(takeSpam('<spam>["team:u2"]</spam>', mailSeen(other)).spam.items[0]).toMatchObject({ ref: 'team:u2', id: 'u2', accountId: 'team' });
    // The search of newer webmails (api.email.query) counts the same way.
    const query = { zone: ZONE, lookups: true, host: { mailQuery: true } };
    const paged = makeApi({ handlers: { 'user.getMailAccounts': async () => [], 'email.query': async () => ({ emails: [SCAM, NEWSLETTER], total: 2, hasMore: false }) } });
    await searchTools[0].run(paged, { unread: true }, query);
    expect(mailSeen(query).map((m) => m.ref)).toEqual(['u2', 'u3']);
    // The ticked messages, read with read_messages.
    const read = contextArea.tools.find((tool) => tool.name === 'read_messages');
    const selected = { zone: ZONE, context: { flags: { selection: true }, selection: { emails: [{ id: 'u2' }, { id: 'u3' }], total: 2 }, mentioned: [] } };
    await read.run(api, {}, selected);
    expect(mailSeen(selected).map((m) => m.ref).sort()).toEqual(['u2', 'u3']);
  });
});

describe('Catch me up', () => {
  it('holds back what the server marked as junk or phishing: not sent to the model, not listed', async () => {
    const junk = { ...SCAM, keywords: ['$junk'] };
    const phish = { ...PHISH, keywords: ['$phishing'] };
    const api = makeApi({ unread: [CONTRACT, junk, phish, NEWSLETTER] });
    const brief = await gatherBrief(api, { zone: ZONE, now: NOW });
    expect(brief.unread.map((m) => m.id)).toEqual(['u1', 'u3']);
    expect(brief.junk.map((m) => m.id)).toEqual(['u2', 'u4']);
    const { data } = briefRequest(brief, ZONE);
    expect(data).toContain('id u1');
    expect(data).not.toContain('capsule');
    expect(data).not.toContain('id u4');
  });

  it('does not list the spam again under "Unread since"', async () => {
    const api = makeApi();
    const brief = await gatherBrief(api, { zone: ZONE, now: NOW });
    const answer = 'Needs you\n<widget>{"type":"emails","items":[{"id":"u1","subject":"Contract draft"}]}</widget>';
    const ids = (spam) => parseAnswer(answer + briefParts(brief, answer, { t: api.i18n.t, zone: ZONE, spam }))
      .filter((p) => p.kind === 'widget' && p.widget.type === 'emails').flatMap((p) => p.widget.items.map((m) => m.id));
    expect(ids(['u2'])).toEqual(['u1', 'u3']);
    expect(ids([])).toEqual(['u1', 'u2', 'u3']);
  });
});

describe('the line under the answer', () => {
  const ANSWER = 'Needs an answer\n<widget>{"type":"emails","items":[{"id":"u1","subject":"Contract draft","from":"Carol"}]}</widget>\nJust for info\n<widget>{"type":"emails","items":[{"id":"u3","subject":"Your order is on its way","from":"Lieferando"}]}</widget>\nSign the contract first.\n<spam>["u2","u9"]</spam>';

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  async function caughtUp(api) {
    await mount(api);
    await click(screen.getByRole('button', { name: 'Catch me up' }));
    await settled();
    return lineShown();
  }

  it('leaves the spam out of the answer and offers it in one line that unfolds', async () => {
    const api = makeApi({ answers: [ANSWER] });
    const el = await caughtUp(api);
    const turn = document.querySelector('[data-turn="assistant"]');
    // The rule went out with the request; the block and the scam are not in what the user reads.
    expect(sent(api).system).toContain(SPAM_RULE);
    expect(turn.textContent).not.toContain('<spam>');
    expect(turn.textContent).not.toContain('u9');
    expect(within(turn).queryByText(SCAM.subject)).toBeNull();
    // The newsletter the user signed up for stays where the model put it.
    expect(within(turn).getByText('Your order is on its way')).toBeTruthy();
    expect(within(el).getByText('1 looks like spam')).toBeTruthy();
    expect(within(el).getByRole('button', { name: 'Move to Junk' })).toBeTruthy();
    // Folded until asked; then it names sender and subject.
    expect(within(el).queryByRole('listitem')).toBeNull();
    await click(within(el).getByRole('button', { expanded: false }));
    const row = within(el).getByRole('listitem');
    expect(row.textContent).toContain(SCAM.subject);
    expect(row.textContent).toContain('Vitality Notes');
    // The id the answer was never given is nowhere.
    expect(JSON.stringify(await api.storage.get('chat:reader') ?? {})).not.toContain('u9');
  });

  it('moves on the user\'s click with actions off, without asking the model, and takes it back', async () => {
    const api = makeApi({
      answers: [ANSWER],
      features: { sidePanel: true, batchMail: true },
      handlers: { 'email.batch': async () => ({ done: 1, failed: 0, undoToken: 'tok-1' }), 'email.undoBatch': async () => undefined },
    });
    const el = await caughtUp(api);
    const asked = api.calls('proxy.fetch').length;
    expect(document.querySelector('[data-regenerate]')).toBeTruthy();
    await click(within(el).getByRole('button', { name: 'Move to Junk' }));
    await waitFor(() => expect(line().dataset.spamState).toBe('moved'));
    // A new answer would lose the Undo: Answer again is gone while the mail is moved.
    expect(document.querySelector('[data-regenerate]')).toBeNull();
    expect(api.calls('email.batch').map((c) => c.args[0])).toEqual([{ emailIds: ['u2'], action: 'move', mailboxId: 'mb-junk' }]);
    expect(api.calls('proxy.fetch')).toHaveLength(asked);
    expect(within(line()).getByText('Moved to Junk')).toBeTruthy();
    expect(within(line()).queryByRole('button', { name: 'Move to Junk' })).toBeNull();
    // The state is kept with the answer.
    await waitFor(async () => expect((await api.storage.get('chat:reader')).turns.at(-1).spam.moved).toMatchObject({ refs: ['u2'], folder: 'Junk' }));
    await click(within(line()).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(line().dataset.spamState).toBe('open'));
    expect(api.calls('email.undoBatch').map((c) => c.args[0])).toEqual(['tok-1']);
    expect(within(line()).getByRole('button', { name: 'Move to Junk' })).toBeTruthy();
  });

  it('moves through email.move when the batch call refuses the folder, and back to the folder they were in', async () => {
    const api = makeApi({
      answers: [ANSWER.replace('["u2","u9"]', '["u2","u3"]')],
      handlers: { 'email.batch': async () => { throw new Error('email.batch: not for this folder'); } },
    });
    const el = await caughtUp(api);
    expect(within(el).getByText('2 look like spam')).toBeTruthy();
    await click(within(el).getByRole('button', { name: 'Move to Junk' }));
    await waitFor(() => expect(line().dataset.spamState).toBe('moved'));
    expect(api.calls('email.move').map((c) => c.args)).toEqual([[['u2', 'u3'], 'mb-junk']]);
    await click(within(line()).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(line().dataset.spamState).toBe('open'));
    expect(api.calls('email.move').at(-1).args).toEqual([['u2', 'u3'], 'mb-in']);
  });

  it('lets the user take one message out of the set before moving', async () => {
    const api = makeApi({ answers: [ANSWER.replace('["u2","u9"]', '["u2","u3"]')] });
    const el = await caughtUp(api);
    await click(within(el).getByRole('button', { expanded: false }));
    await click(within(el).getByRole('checkbox', { name: 'Your order is on its way' }));
    expect(within(line()).getByText('1 looks like spam')).toBeTruthy();
    await click(within(line()).getByRole('button', { name: 'Move to Junk' }));
    await waitFor(() => expect(line().dataset.spamState).toBe('moved'));
    expect(api.calls('email.batch').map((c) => c.args[0])).toEqual([{ emailIds: ['u2'], action: 'move', mailboxId: 'mb-junk' }]);
    // With none left ticked there is nothing to move.
    cleanup();
    const again = makeApi({ answers: [ANSWER] });
    const next = await caughtUp(again);
    await click(within(next).getByRole('button', { expanded: false }));
    await click(within(next).getByRole('checkbox', { name: SCAM.subject }));
    expect(within(line()).getByText('None marked as spam')).toBeTruthy();
    expect(within(line()).queryByRole('button', { name: 'Move to Junk' })).toBeNull();
  });

  it('puts mail the server marked as junk in the line although the model never saw it', async () => {
    const api = makeApi({ unread: [CONTRACT, { ...SCAM, keywords: ['$junk'] }], answers: ['Sign the contract.'] });
    const el = await caughtUp(api);
    expect(sent(api).system).not.toContain('capsule');
    expect(within(el).getByText('1 looks like spam')).toBeTruthy();
    expect(within(document.querySelector('[data-turn="assistant"]')).queryByText(SCAM.subject)).toBeNull();
  });
});

describe('the button', () => {
  const ITEM = { ref: 'u2', id: 'u2', accountId: 'me', from: 'Vitality Notes', subject: SCAM.subject, box: 'mb-in' };
  const TEAM = { ref: 'team:u7', id: 'u7', accountId: 'team', from: 'Prize', subject: 'You won', box: 'in9' };
  const TEAM_BOXES = [...MAILBOXES, { id: 'team:in9', role: 'inbox', name: 'Inbox' }, { id: 'team:junk9', role: 'junk', name: 'Team junk' }];

  async function show(api, spam, config = {}) {
    const onChange = vi.fn();
    await act(async () => { render(React.createElement(SpamLine, { api, spam: { at: Date.now(), ...spam }, config, onChange })); });
    return onChange;
  }
  const base = (handlers = {}, mailboxes = MAILBOXES) => makeApi({ mailboxes, unread: [SCAM, { ...SCAM, id: 'u7', accountId: 'team', mailboxIds: ['in9'] }], handlers });

  it('is there when the mail can be moved', async () => {
    await show(base(), { items: [ITEM] });
    expect(within(await lineShown()).getByRole('button', { name: 'Move to Junk' })).toBeTruthy();
  });

  it('is hidden, and the line kept, when the administrator switched the assistant\'s actions off', async () => {
    await show(base(), { items: [ITEM] }, { actions: 'off' });
    const el = await lineShown();
    expect(within(el).getByText('1 looks like spam')).toBeTruthy();
    expect(within(el).queryByRole('button', { name: /Move to/ })).toBeNull();
    // Ask first is the user's own business: the click is theirs.
    cleanup();
    await show(base(), { items: [ITEM] }, { actions: 'manual' });
    expect(within(await lineShown()).getByRole('button', { name: 'Move to Junk' })).toBeTruthy();
  });

  it('is hidden when the webmail has no move, or the mailbox no Junk folder', async () => {
    const places = await spamPlaces({ mailboxes: { list: async () => MAILBOXES }, email: {} }, [ITEM]);
    expect(places.get('u2')).toBe('stay');
    await show(base({}, MAILBOXES.filter((m) => m.role !== 'junk')), { items: [ITEM] });
    const el = await lineShown();
    expect(within(el).getByText('1 looks like spam')).toBeTruthy();
    expect(within(el).queryByRole('button', { name: /Move to/ })).toBeNull();
  });

  it('is hidden for a mailbox the user may only read, and moves a team mailbox\'s mail into its own Junk folder', async () => {
    const readOnly = base({ 'user.getMailAccounts': async () => [{ accountId: 'me', kind: 'personal' }, { accountId: 'team', kind: 'shared', isReadOnly: true }] }, TEAM_BOXES);
    await show(readOnly, { items: [TEAM] });
    expect(within(await lineShown()).queryByRole('button', { name: /Move to/ })).toBeNull();
    cleanup();
    const api = base({ 'user.getMailAccounts': async () => [{ accountId: 'me', kind: 'personal' }, { accountId: 'team', kind: 'group', isReadOnly: false }] }, TEAM_BOXES);
    const onChange = await show(api, { items: [TEAM] });
    await click(within(await lineShown()).getByRole('button', { name: 'Move to Team junk' }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(api.calls('email.move').map((c) => c.args)).toEqual([[[{ id: 'u7', accountId: 'team' }], 'team:junk9']]);
    expect(onChange.mock.calls[0][0].moved).toMatchObject({ refs: ['team:u7'], folder: 'Team junk', back: [{ ids: ['u7'], other: 'team', box: 'in9' }] });
  });

  it('shows no line for mail that is in Junk already', async () => {
    const api = base();
    await show(api, { items: [{ ...ITEM, box: 'mb-junk' }] });
    await waitFor(() => expect(api.calls('mailboxes.list').length).toBeGreaterThan(0));
    await act(async () => { await Promise.resolve(); });
    expect(line()).toBeNull();
    // The same message in the inbox gets its line.
    cleanup();
    await show(base(), { items: [ITEM] });
    expect(await lineShown()).toBeTruthy();
  });

  it('moves only mail that is still in the folder it was in', async () => {
    const api = makeApi({ unread: [SCAM, { ...NEWSLETTER, mailboxIds: ['mb-archive'] }] });
    const items = [ITEM, { ref: 'u3', id: 'u3', from: 'Lieferando', subject: 'Your order', box: 'mb-in' }, { ref: 'gone', id: 'gone', from: 'x', subject: 'y', box: 'mb-in' }];
    const places = await spamPlaces(api, items);
    const done = await moveSpam(api, items, places, 9);
    expect(api.calls('email.batch').map((c) => c.args[0])).toEqual([{ emailIds: ['u2'], action: 'move', mailboxId: 'mb-junk' }]);
    expect(done).toEqual({ at: 9, refs: ['u2'], folder: 'Junk', back: [{ ids: ['u2'], box: 'mb-in' }] });
    // None left where it was: nothing moves.
    const none = makeApi({ unread: [] });
    expect(await moveSpam(none, [ITEM], await spamPlaces(none, [ITEM]))).toBeNull();
    expect(none.calls('email.batch')).toHaveLength(0);
    expect(none.calls('email.move')).toHaveLength(0);
  });

  it('moves them back by hand when the webmail\'s undo is gone', async () => {
    const api = makeApi({ features: { batchMail: true }, handlers: { 'email.undoBatch': async () => { throw new Error('expired'); }, 'email.batch': async () => ({ done: 1, failed: 0, undoToken: 'tok-2' }) } });
    await undoSpamMove(api, { refs: ['u2'], back: [{ ids: ['u2'], box: 'mb-in', token: 'tok-1' }] });
    expect(api.calls('email.undoBatch')).toHaveLength(1);
    expect(api.calls('email.batch').map((c) => c.args[0])).toEqual([{ emailIds: ['u2'], action: 'move', mailboxId: 'mb-in' }]);
  });
});

describe('an answer from the history', () => {
  const turns = (spam) => ({ turns: [
    { id: 'q1', role: 'user', content: 'Catch me up', label: 'Catch me up' },
    { id: 'a1', role: 'assistant', content: 'Sign the contract.', status: 'done', show: 'chat', steps: [], replyTo: null, spam },
  ] });
  const ITEM = { ref: 'u2', id: 'u2', accountId: 'me', from: 'Vitality Notes', subject: SCAM.subject, box: 'mb-in' };
  const OLD = Date.parse('2026-11-01T08:00:00Z');

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  it('shows the line as moved, with Undo', async () => {
    // The webmail's undo token did not survive the reload.
    const api = makeApi({ handlers: { 'email.undoBatch': async () => { throw new Error('email.undoBatch: unknown token'); } } });
    await api.storage.set('chat:reader', turns({ at: OLD, items: [ITEM], moved: { at: OLD, refs: ['u2'], folder: 'Junk', back: [{ ids: ['u2'], box: 'mb-in', token: 'old' }] } }));
    await mount(api);
    const el = await lineShown();
    expect(el.dataset.spamState).toBe('moved');
    expect(within(el).getByText('Moved to Junk')).toBeTruthy();
    expect(within(el).queryByRole('button', { name: /Move to/ })).toBeNull();
    // Moved mail is not looked up again.
    expect(api.calls('email.get')).toHaveLength(0);
    await click(within(el).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(line().dataset.spamState).toBe('open'));
    expect(api.calls('email.batch').at(-1).args[0]).toEqual({ emailIds: ['u2'], action: 'move', mailboxId: 'mb-in' });
  });

  it('offers the move only for mail that is still in the folder it was in', async () => {
    // u2 is still in the inbox; u3 was filed since; u5 is gone.
    const api = makeApi({ unread: [SCAM, { ...NEWSLETTER, mailboxIds: ['mb-archive'] }] });
    const more = [ITEM, { ref: 'u3', id: 'u3', from: 'Lieferando', subject: 'Your order', box: 'mb-in' }, { ref: 'u5', id: 'u5', from: 'x', subject: 'Gone', box: 'mb-in' }];
    await api.storage.set('chat:reader', turns({ at: OLD, items: more }));
    await mount(api);
    const el = await lineShown();
    expect(within(el).getByText('1 looks like spam')).toBeTruthy();
    await click(within(el).getByRole('button', { expanded: false }));
    expect(within(line()).getAllByRole('listitem')).toHaveLength(1);
    await click(within(line()).getByRole('button', { name: 'Move to Junk' }));
    await waitFor(() => expect(line().dataset.spamState).toBe('moved'));
    expect(api.calls('email.batch').map((c) => c.args[0])).toEqual([{ emailIds: ['u2'], action: 'move', mailboxId: 'mb-junk' }]);
  });

  it('shows no line when none of the mail is where it was', async () => {
    const api = makeApi({ unread: [] });
    await api.storage.set('chat:reader', turns({ at: OLD, items: [ITEM] }));
    await mount(api);
    await waitFor(() => expect(api.calls('email.get')).toHaveLength(1));
    await act(async () => { await Promise.resolve(); });
    expect(line()).toBeNull();
    expect(screen.getByText('Sign the contract.')).toBeTruthy();
  });
});
