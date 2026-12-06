// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { ANTHROPIC_EP, OPENAI_EP, RESPONSES_EP, anthropicSse, openaiSse, responsesSse, streamResponse } from './helpers.mjs';
import { LIMIT_NOTE, forgetCacheRefusals, runChat } from '../src/lib/chat.js';
import { buildRequest } from '../src/lib/providers.js';
import { DEFAULT_TOOL_ROUNDS, toolRounds } from '../src/lib/config.js';
import { allStrings } from '../src/lib/i18n.js';
import { CONVERSATION_BUDGET, budgetFor, conversationSize, fitConversation, forgetBudgets } from '../src/lib/budget.js';
import { MAX_TOOL_RESULT, runTool as runLookup } from '../src/lib/tools.js';
import { CONTEXT_BUDGET, newRound } from '../src/lib/areas/context.js';
import { AssistantPanel } from '../src/ui/Panel.jsx';

// The loop of one answer: how many rounds of lookups it may take, several
// lookups in one round, what goes back to the model and what the panel shows.

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);
afterEach(forgetBudgets);
afterEach(forgetCacheRefusals);

const ev = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** A request body without Anthropic's cache marks (they move from round to round). */
export function unmarked(body) {
  return JSON.parse(JSON.stringify(body), (key, value) => (key === 'cache_control' ? undefined : value));
}

/** An Anthropic turn that calls tools: `calls` are [{ id, name, input }]. */
export function anthropicCalls(calls, text = '') {
  let out = ev('message_start', { type: 'message_start' });
  let index = 0;
  if (text) {
    out += ev('content_block_start', { type: 'content_block_start', index, content_block: { type: 'text' } });
    out += ev('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text } });
    out += ev('content_block_stop', { type: 'content_block_stop', index });
    index += 1;
  }
  for (const call of calls) {
    out += ev('content_block_start', { type: 'content_block_start', index, content_block: { type: 'tool_use', id: call.id, name: call.name } });
    out += ev('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.input ?? {}) } });
    out += ev('content_block_stop', { type: 'content_block_stop', index });
    index += 1;
  }
  out += ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' } });
  return out + ev('message_stop', { type: 'message_stop' });
}

/** A Chat Completions turn that calls tools, each call in two pieces. */
export function openaiCalls(calls) {
  const chunk = (delta, finish = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`;
  let out = chunk({ role: 'assistant' });
  calls.forEach((call, index) => {
    const json = JSON.stringify(call.input ?? {});
    out += chunk({ tool_calls: [{ index, id: call.id, type: 'function', function: { name: call.name, arguments: json.slice(0, 3) } }] });
    out += chunk({ tool_calls: [{ index, function: { arguments: json.slice(3) } }] });
  });
  return `${out}${chunk({}, 'tool_calls')}data: [DONE]\n\n`;
}

/** A Responses API turn that calls tools. */
export function responsesCalls(calls) {
  return responsesSse([], { output: calls.map((call, i) => ({ type: 'function_call', id: `fc_${i}`, call_id: call.id, name: call.name, arguments: JSON.stringify(call.input ?? {}), status: 'completed' })) });
}

/** A model that answers each request in turn from `answers` (SSE bodies); the last one repeats. */
export function modelApi(answers, { sent = [], handlers = {} } = {}) {
  let i = 0;
  return fakeApi({
    handlers: {
      'proxy.fetch': async (_id, _url, init) => {
        sent.push(JSON.parse(init.body));
        return streamResponse(answers[Math.min(i++, answers.length - 1)]);
      },
      ...handlers,
    },
  });
}

const TOOLS = [
  { name: 'search_mail', description: 'd', parameters: { type: 'object', properties: {} } },
  { name: 'read_message', description: 'd', parameters: { type: 'object', properties: {} } },
];
const ASK = { system: 's', messages: [{ role: 'user', content: 'x' }], tools: TOOLS };
/** A call with arguments of its own, so no two are the same lookup. */
let serial = 0;
const call = (name = 'search_mail', input) => ({ id: `c${++serial}`, name, input: input ?? { text: `q${serial}` } });

describe('the round limit', () => {
  it('is 30 unless the administrator set another number, within 1 to 100', () => {
    expect(DEFAULT_TOOL_ROUNDS).toBe(30);
    expect(toolRounds({})).toBe(30);
    expect(toolRounds({ maxToolRounds: 12 })).toBe(12);
    expect(toolRounds({ maxToolRounds: '8' })).toBe(8);
    expect(toolRounds({ maxToolRounds: 7.9 })).toBe(7);
    expect(toolRounds({ maxToolRounds: 500 })).toBe(100);
    expect(toolRounds({ maxToolRounds: 0 })).toBe(30);
    expect(toolRounds({ maxToolRounds: 'many' })).toBe(30);
  });

  it('lets the model look things up 30 times by default, then makes it answer', async () => {
    const sent = [];
    // The model asks for a lookup as long as it may.
    const turns = Array.from({ length: 30 }, () => anthropicCalls([call()]));
    let ran = 0;
    const out = await runChat(modelApi([...turns, anthropicSse(['Done.'])], { sent }), ANTHROPIC_EP, { ...ASK, runTool: async () => { ran += 1; return 'r'; } });
    // 30 rounds with tools, then one request that may only answer.
    expect(ran).toBe(30);
    expect(sent).toHaveLength(31);
    expect(sent[29].tool_choice).toBeUndefined();
    expect(sent[30].tool_choice).toEqual({ type: 'none' });
    expect(out.limited).toBe('rounds');
  });

  it.each([
    ['Anthropic', ANTHROPIC_EP, anthropicCalls, anthropicSse],
    ['Chat Completions', OPENAI_EP, openaiCalls, openaiSse],
    ['Responses', RESPONSES_EP, responsesCalls, responsesSse],
  ])('takes the limit it is given and tells the model to answer from what it has (%s)', async (_name, endpoint, calls, answer) => {
    const sent = [];
    const api = modelApi([calls([call()]), calls([call()]), answer(['From what I found.'])], { sent });
    const out = await runChat(api, endpoint, { ...ASK, runTool: async () => 'found', maxRounds: 2 });
    expect(out.text).toBe('From what I found.');
    expect(out.limited).toBe('rounds');
    expect(out.steps).toHaveLength(2);
    expect(sent).toHaveLength(3);
    // The first two requests may call tools; the third may not, and carries the note after the last results.
    const body = JSON.stringify(sent[2]);
    expect(JSON.stringify(sent[1])).not.toContain('lookups for this answer are used up');
    expect(body).toContain('lookups for this answer are used up');
    if (endpoint === ANTHROPIC_EP) {
      expect(sent[2].tool_choice).toEqual({ type: 'none' });
      // One user message: the results, then the note.
      expect(sent[2].messages.at(-1).content.map((b) => b.type)).toEqual(['tool_result', 'text']);
      expect(sent[2].messages.at(-1).content.at(-1).text).toBe(LIMIT_NOTE);
    } else if (endpoint === OPENAI_EP) {
      expect(sent[2].tool_choice).toBe('none');
      expect(sent[2].messages.at(-1)).toEqual({ role: 'user', content: LIMIT_NOTE });
    } else {
      expect(sent[2].tool_choice).toBe('none');
      expect(sent[2].input.at(-1)).toEqual({ role: 'user', content: LIMIT_NOTE });
    }
  });

  it('says nothing of a limit when the model answered before it', async () => {
    const sent = [];
    const out = await runChat(modelApi([anthropicCalls([call()]), anthropicSse(['Here.'])], { sent }), ANTHROPIC_EP, { ...ASK, runTool: async () => 'found', maxRounds: 2 });
    expect(out).not.toHaveProperty('limited');
    expect(JSON.stringify(sent)).not.toContain('used up');
  });
});

// ─── In the panel ───

const CONFIG = { anthropicBaseUrl: 'http://localhost:18099/anthropic/v1' };
const OPEN = { id: 'M1', subject: 'Invoice 4471', receivedAt: '2026-11-10T09:00:00Z', from: [{ name: 'Billing', email: 'billing@shop.example' }], to: [{ email: 'me@example.org' }], mailboxIds: ['inbox'], text: 'The invoice is attached.' };

export function panelApi({ turns = [], config = CONFIG, handlers = {}, sent = [] } = {}) {
  let i = 0;
  const api = fakeApi({
    translations: allStrings(),
    handlers: {
      'admin.getAllConfig': async () => config,
      'proxy.fetch': async (_id, _url, init) => {
        sent.push(JSON.parse(init.body));
        return streamResponse(i < turns.length ? turns[i++] : anthropicSse(['Done.']));
      },
      'email.get': async () => OPEN,
      'email.search': async () => [OPEN],
      'mailboxes.list': async () => [{ id: 'inbox', name: 'Inbox', role: 'inbox' }],
      ...handlers,
    },
  });
  void api.storage.set('consent:v2:anthropic:http://localhost:18099', true);
  return api;
}
export async function mount(api, props = { email: OPEN, selection: { text: '' } }) {
  await act(async () => { render(React.createElement(AssistantPanel, { api, focusRequest: 0, ...props })); });
  return screen.findByRole('textbox', { name: 'Message to the assistant' });
}
export async function ask(box, text = 'What is this about?') {
  await act(async () => { fireEvent.change(box, { target: { value: text } }); });
  await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
}

describe('the round limit in the panel', () => {
  it('comes from the administrator\'s setting, and the answer says in one line that it stopped looking', async () => {
    const sent = [];
    const api = panelApi({
      config: { ...CONFIG, maxToolRounds: 2 },
      turns: [anthropicCalls([call('search_mail', { text: 'a' })]), anthropicCalls([call('search_mail', { text: 'b' })]), anthropicSse(['Two invoices so far.'])],
      sent,
    });
    await ask(await mount(api));
    await waitFor(() => expect(screen.getByText('Two invoices so far.')).toBeTruthy());
    expect(sent).toHaveLength(3);
    expect(api.calls('email.search')).toHaveLength(2);
    const line = document.querySelector('[data-limit]');
    expect(line?.textContent).toBe('Stopped looking things up at the limit for one answer. Ask to continue if something is missing.');
  });

  it('shows no such line under an answer that finished looking', async () => {
    const api = panelApi({ turns: [anthropicCalls([call('search_mail', { text: 'a' })]), anthropicSse(['One invoice.'])] });
    await ask(await mount(api));
    await waitFor(() => expect(screen.getByText('One invoice.')).toBeTruthy());
    expect(document.querySelector('[data-limit]')).toBeNull();
  });
});

// ─── Several lookups in one round ───

/** Resolvable by hand, to decide which lookup finishes first. */
function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('several lookups in one round', () => {
  const three = () => [
    { id: 'a', name: 'search_mail', input: { text: 'one' } },
    { id: 'b', name: 'search_mail', input: { text: 'two' } },
    { id: 'c', name: 'read_message', input: { id: 'M3' } },
  ];

  it.each([
    ['Anthropic', ANTHROPIC_EP, anthropicCalls, anthropicSse],
    ['Chat Completions', OPENAI_EP, openaiCalls, openaiSse],
    ['Responses', RESPONSES_EP, responsesCalls, responsesSse],
  ])('run at the same time, and the results go back in the order asked (%s)', async (_name, endpoint, calls, answer) => {
    const sent = [];
    const api = modelApi([calls(three()), answer(['All three.'])], { sent });
    const gates = { one: deferred(), two: deferred(), M3: deferred() };
    const started = [];
    const runTool = async (_tool, args) => {
      const key = args.text ?? args.id;
      started.push(key);
      await gates[key].promise;
      return `result ${key}`;
    };
    const steps = [];
    const done = runChat(api, endpoint, { ...ASK, runTool }, { onStep: (s) => steps.push(`${s.id}:${s.status}`) });
    await waitFor(() => expect(started).toEqual(['one', 'two', 'M3']));
    // All three are running before any has finished.
    expect(steps).toEqual(['a:running', 'b:running', 'c:running']);
    // They finish in the opposite order.
    gates.M3.resolve(); await tick();
    gates.two.resolve(); await tick();
    gates.one.resolve();
    const out = await done;
    expect(steps.slice(3)).toEqual(['c:done', 'b:done', 'a:done']);
    expect(out.steps.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    const results = ['result one', 'result two', 'result M3'];
    if (endpoint === ANTHROPIC_EP) {
      // One assistant message with the three calls, one user message with the three results.
      expect(sent[1].messages.at(-2).content.map((b) => b.id)).toEqual(['a', 'b', 'c']);
      expect(unmarked(sent[1]).messages.at(-1).content).toEqual(results.map((content, i) => ({ type: 'tool_result', tool_use_id: 'abc'[i], content })));
    } else if (endpoint === OPENAI_EP) {
      expect(sent[1].messages.at(-4).tool_calls.map((c) => c.id)).toEqual(['a', 'b', 'c']);
      expect(sent[1].messages.slice(-3)).toEqual(results.map((content, i) => ({ role: 'tool', tool_call_id: 'abc'[i], content })));
    } else {
      expect(sent[1].input.slice(-6, -3).map((item) => item.call_id)).toEqual(['a', 'b', 'c']);
      expect(sent[1].input.slice(-3)).toEqual(results.map((output, i) => ({ type: 'function_call_output', call_id: 'abc'[i], output })));
    }
  });

  it('runs at most six at a time', async () => {
    const calls = Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, name: 'read_message', input: { id: `M${i}` } }));
    let running = 0;
    let most = 0;
    const runTool = async () => {
      running += 1;
      most = Math.max(most, running);
      await tick();
      running -= 1;
      return 'r';
    };
    const out = await runChat(modelApi([anthropicCalls(calls), anthropicSse(['ok'])]), ANTHROPIC_EP, { ...ASK, runTool });
    expect(out.steps).toHaveLength(9);
    expect(most).toBe(6);
  });

  it('keeps an action in its place: it waits for the lookups before it and runs alone', async () => {
    const calls = [
      { id: 'l1', name: 'search_mail', input: { text: 'a' } },
      { id: 'l2', name: 'search_mail', input: { text: 'b' } },
      { id: 'act', name: 'archive_message', input: { id: 'M1' } },
      { id: 'l3', name: 'read_message', input: { id: 'M2' } },
    ];
    const sent = [];
    const log = [];
    const runTool = async (name, _args, { id }) => {
      log.push(`start ${id}`);
      await tick();
      log.push(`end ${id}`);
      return name;
    };
    await runChat(modelApi([anthropicCalls(calls), anthropicSse(['ok'])], { sent }), ANTHROPIC_EP, { ...ASK, runTool, sequential: (name) => name === 'archive_message' });
    expect(log).toEqual(['start l1', 'start l2', 'end l1', 'end l2', 'start act', 'end act', 'start l3', 'end l3']);
    expect(sent[1].messages.at(-1).content.map((b) => b.tool_use_id)).toEqual(['l1', 'l2', 'act', 'l3']);
  });

  it('takes calls apart that a server sends under one index, each whole in a piece', async () => {
    const chunk = (delta, finish = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`;
    // As Gemini's and some local servers' OpenAI endpoints stream parallel calls.
    const body = chunk({ role: 'assistant' })
      + chunk({ tool_calls: [{ index: 0, id: 'x1', type: 'function', function: { name: 'search_mail', arguments: '{"text":"one"}' } }] })
      + chunk({ tool_calls: [{ index: 0, id: 'x2', type: 'function', function: { name: 'search_mail', arguments: '{"text":"two"}' } }] })
      + chunk({ tool_calls: [{ type: 'function', function: { name: 'read_message', arguments: '{"id":"M3"}' } }] })
      + chunk({ tool_calls: [{ type: 'function', function: { name: 'read_message', arguments: '{"id":"M4"}' } }] })
      + chunk({}, 'tool_calls') + 'data: [DONE]\n\n';
    const seen = [];
    const out = await runChat(modelApi([body, openaiSse(['ok'])]), OPENAI_EP, { ...ASK, runTool: async (name, args) => { seen.push([name, args]); return 'r'; } });
    expect(seen).toEqual([
      ['search_mail', { text: 'one' }],
      ['search_mail', { text: 'two' }],
      ['read_message', { id: 'M3' }],
      ['read_message', { id: 'M4' }],
    ]);
    expect(out.steps).toHaveLength(4);
    expect(new Set(out.steps.map((s) => s.id)).size).toBe(4);
  });

  it('keeps the steps of two rounds apart when a server gives both calls the same id', async () => {
    const steps = new Map();
    const ids = [];
    const api = modelApi([openaiCalls([{ id: 'call_0', name: 'search_mail', input: { text: 'a' } }]), openaiCalls([{ id: 'call_0', name: 'search_mail', input: { text: 'b' } }]), openaiSse(['ok'])]);
    const out = await runChat(api, OPENAI_EP, { ...ASK, runTool: async (_n, _a, { id }) => { ids.push(id); return 'r'; } }, { onStep: (s) => steps.set(s.id, s) });
    // Two steps for the panel, each with the id its tool run got.
    expect(out.steps.map((s) => s.id)).toEqual(['call_0', 'call_0~2']);
    expect(ids).toEqual(['call_0', 'call_0~2']);
    expect([...steps.values()].map((s) => s.args.text)).toEqual(['a', 'b']);
  });
});

// ─── The budget of the conversation ───

/** A conversation of `rounds` rounds with one lookup each, every result `size` characters. */
function conversation(rounds, size) {
  const out = [{ role: 'user', content: 'An earlier question' }, { role: 'assistant', content: 'An earlier answer' }, { role: 'user', content: `The question ${'q'.repeat(size)}` }];
  for (let i = 0; i < rounds; i++) {
    out.push({ role: 'assistant', content: '', toolCalls: [{ id: `t${i}`, name: 'read_message', args: { id: `M${i}` } }] });
    out.push({ role: 'tool', toolCallId: `t${i}`, name: 'read_message', content: `${i}`.repeat(size) });
  }
  return out;
}

describe('the budget of the conversation', () => {
  it('leaves a conversation alone that fits', () => {
    const messages = conversation(4, 1000);
    const before = [...messages];
    expect(fitConversation(messages, 10_000)).toBe(0);
    expect(messages.every((m, i) => m === before[i])).toBe(true);
  });

  it('shortens the oldest lookup results to one line, never the user\'s messages or the latest round', () => {
    const messages = conversation(6, 1000);
    const before = [...messages];
    const size = conversationSize(messages);
    // About 7,300 characters in a budget of 6,000: down to 4,500.
    expect(size).toBeGreaterThan(6000);
    const changed = fitConversation(messages, 6000);
    expect(conversationSize(messages)).toBeLessThanOrEqual(4500);
    // The oldest results went, in order, and no more than needed.
    const results = messages.filter((m) => m.role === 'tool');
    expect(results.map((m) => !!m.shortened)).toEqual([true, true, true, true, false, false]);
    expect(changed).toBe(4);
    expect(results[0].content).toBe('[Shortened to save room: the result of this earlier lookup (read_message {"id":"M0"}) is no longer in the conversation. Run the lookup again if you still need it.]');
    expect(results[0].content).not.toContain('\n');
    expect(results[0].toolCallId).toBe('t0');
    // Everything else is the very same message.
    messages.forEach((m, i) => { if (!m.shortened) expect(m).toBe(before[i]); });
    expect(messages[2].content).toHaveLength(1013);
    // Again with the same budget: nothing more to do.
    expect(fitConversation(messages, 6000)).toBe(0);
  });

  it('keeps the latest round whole even when it alone is over the budget', () => {
    const messages = conversation(3, 1000);
    messages.at(-1).content = 'z'.repeat(9000);
    fitConversation(messages, 3000);
    expect(messages.filter((m) => m.role === 'tool').map((m) => !!m.shortened)).toEqual([true, true, false]);
    expect(messages.at(-1).content).toHaveLength(9000);
  });

  it('cuts the latest round too once the service refused the request, and says so in the result', () => {
    const messages = conversation(3, 1000);
    messages.at(-1).content = 'z'.repeat(9000);
    expect(fitConversation(messages, 5000, { hard: true })).toBe(3);
    const last = messages.at(-1).content;
    expect(last.length).toBeLessThan(4500);
    expect(last).toMatch(/^z{2000,}\n\[Cut to fit the model: only the first \d+ of 9000 characters are here\. Look up a narrower part if you need more\.\]$/);
    expect(messages[2].content).toHaveLength(1013);
  });

  it('counts an image, and shortens a result with images like any other', () => {
    const messages = conversation(2, 500);
    messages[4] = { ...messages[4], content: [{ type: 'text', text: 'A photo' }, { type: 'image', data: 'AAAA', mediaType: 'image/png' }] };
    expect(conversationSize(messages)).toBeGreaterThan(6000);
    fitConversation(messages, 3000);
    expect(messages[4].content).toMatch(/^\[Shortened to save room/);
  });

  it('sends the older results shortened, the latest and the user\'s words whole', async () => {
    const sent = [];
    const turns = [1, 2, 3, 4].map(() => anthropicCalls([call('read_message')]));
    const api = modelApi([...turns, anthropicSse(['Read them all.'])], { sent });
    let n = 0;
    const out = await runChat(api, ANTHROPIC_EP, {
      system: 's', messages: [{ role: 'user', content: `Compare these ${'w'.repeat(300)}` }], tools: TOOLS,
      runTool: async () => `${++n}`.repeat(3000), budget: 8000,
    });
    expect(out.text).toBe('Read them all.');
    const results = (body) => body.messages.filter((m) => m.role === 'user' && m.content[0]?.type === 'tool_result').map((m) => m.content[0].content);
    // Two results fit. With the third the conversation is over 8,000: down to 6,000, which takes the two older ones.
    expect(results(sent[2]).map((r) => r.length)).toEqual([3000, 3000]);
    expect(results(sent[3]).map((r) => r.startsWith('[Shortened'))).toEqual([true, true, false]);
    // The fourth fits again, so nothing else changes: what was sent before is sent the same.
    expect(results(sent[4]).map((r) => r.startsWith('[Shortened'))).toEqual([true, true, false, false]);
    expect(results(sent[4]).at(-1)).toBe('4'.repeat(3000));
    for (const body of sent) expect(JSON.stringify(body.messages[0].content)).toContain(`Compare these ${'w'.repeat(300)}`);
    // The steps the panel shows keep what was found.
    expect(out.steps.map((s) => s.result.length)).toEqual([3000, 3000, 3000, 3000]);
  });

  it('has room for 240,000 characters unless the service said otherwise', () => {
    expect(CONVERSATION_BUDGET).toBe(240_000);
    expect(budgetFor(ANTHROPIC_EP)).toBe(240_000);
  });
});

describe('a request the service finds too long', () => {
  const tooLong = () => ({ status: 400, ok: false, headers: {}, body: JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'prompt is too long: 210000 tokens > 200000 maximum' } }) });
  /** A service that refuses requests longer than `max` characters of messages. */
  function pickyApi(answers, max, sent) {
    let i = 0;
    return fakeApi({ handlers: { 'proxy.fetch': async (_id, _url, init) => {
      const body = JSON.parse(init.body);
      sent.push(body);
      if (JSON.stringify(body.messages).length > max) return tooLong();
      return streamResponse(answers[Math.min(i++, answers.length - 1)]);
    } } });
  }

  it('is shortened and sent once more before the error shows', async () => {
    const sent = [];
    const api = pickyApi([anthropicCalls([call('read_message')]), anthropicCalls([call('read_message')]), anthropicSse(['Got it.'])], 9000, sent);
    const out = await runChat(api, ANTHROPIC_EP, { ...ASK, runTool: async () => 'r'.repeat(6000) });
    expect(out.text).toBe('Got it.');
    // Round 1, round 2, round 3 refused (two results of 6,000), round 3 again with half.
    expect(sent).toHaveLength(4);
    const sizes = sent.map((b) => JSON.stringify(b.messages).length);
    expect(sizes[2]).toBeGreaterThan(9000);
    expect(sizes[3]).toBeLessThan(9000);
    expect(JSON.stringify(sent[3].messages)).toContain('[Shortened to save room');
    // The size that worked is remembered for this service and model.
    expect(budgetFor(ANTHROPIC_EP)).toBeLessThan(7000);
    expect(budgetFor(OPENAI_EP)).toBe(CONVERSATION_BUDGET);
  });

  it('shows the error when the shorter request is refused too, after one more try', async () => {
    const sent = [];
    const api = pickyApi([anthropicCalls([call('read_message')])], 100, sent);
    await expect(runChat(api, ANTHROPIC_EP, { ...ASK, runTool: async () => 'r'.repeat(6000) })).rejects.toMatchObject({ code: 'too_long' });
    expect(sent).toHaveLength(3);
  });

  it('is not sent again when there is nothing to shorten', async () => {
    const sent = [];
    const api = pickyApi([anthropicSse(['x'])], 5, sent);
    await expect(runChat(api, ANTHROPIC_EP, { ...ASK, runTool: async () => 'r' })).rejects.toMatchObject({ code: 'too_long' });
    expect(sent).toHaveLength(1);
  });

  it('starts the next answer with the size the service took', async () => {
    const sent = [];
    const api = pickyApi([anthropicCalls([call('read_message')]), anthropicCalls([call('read_message')]), anthropicSse(['Got it.'])], 9000, sent);
    await runChat(api, ANTHROPIC_EP, { ...ASK, runTool: async () => 'r'.repeat(6000) });
    sent.length = 0;
    const again = pickyApi([anthropicCalls([call('read_message')]), anthropicCalls([call('read_message')]), anthropicSse(['Again.'])], 9000, sent);
    await runChat(again, ANTHROPIC_EP, { ...ASK, runTool: async () => 'r'.repeat(6000) });
    // No refusal this time: the first result was shortened before the third request.
    expect(sent).toHaveLength(3);
  });
});

describe('what one lookup may return', () => {
  it('hands a long message over whole', async () => {
    expect(MAX_TOOL_RESULT).toBe(30_000);
    const text = 'A long report. '.repeat(1500);
    const api = fakeApi({ handlers: { 'email.get': async () => ({ id: 'M1', subject: 'Report', from: [{ email: 'a@b.example' }], receivedAt: '2026-11-10T09:00:00Z', text }) } });
    const out = await runLookup(api, 'read_message', { id: 'M1' }, { zone: 'UTC' });
    expect(out).toContain(text.trim());
    expect(out).not.toContain('[…]');
  });

  it('is cut at 120,000 characters, whatever the lookup says', async () => {
    const sent = [];
    const out = await runChat(modelApi([anthropicCalls([call()]), anthropicSse(['ok'])], { sent }), ANTHROPIC_EP, { ...ASK, runTool: async () => 'x'.repeat(200_000) });
    expect(out.steps[0].result.length).toBeLessThan(120_010);
    expect(sent[1].messages.at(-1).content[0].content.length).toBeLessThan(120_010);
  });

  it('reads within a full budget again in each round of lookups', async () => {
    const asked = [];
    const api = fakeApi({ handlers: { 'email.getAttachmentText': async (_e, _b, opts) => { asked.push(opts.maxChars); return { name: 'x', status: 'ok', format: 'text', text: 'y'.repeat(opts.maxChars), truncated: true }; } } });
    const ctx = { lookups: true, context: { flags: { on: true, attachments: true, text: true }, email: { id: 'M1', attachments: [{ index: 1, blobId: 'b1', name: 'a.pdf', type: 'application/pdf', size: 10 }] } } };
    await runLookup(api, 'read_attachment', { index: 1, maxChars: CONTEXT_BUDGET }, ctx);
    expect(await runLookup(api, 'read_attachment', { index: 1 }, ctx)).toMatch(/reading budget is used up/);
    newRound(ctx);
    await runLookup(api, 'read_attachment', { index: 1 }, ctx);
    expect(asked).toEqual([CONTEXT_BUDGET, 20_000]);
  });

  it('shares the reading budget between reads that run at the same time', async () => {
    const asked = [];
    const api = fakeApi({ handlers: { 'email.getAttachmentText': async (_e, _b, opts) => { asked.push(opts.maxChars); await tick(); return { name: 'x', status: 'ok', format: 'text', text: 'y'.repeat(opts.maxChars), truncated: true }; } } });
    const ctx = { lookups: true, context: { flags: { on: true, attachments: true, text: true }, email: { id: 'M1', attachments: [{ index: 1, blobId: 'b1', name: 'a.pdf', type: 'application/pdf', size: 10 }] } } };
    const reads = await Promise.all([1, 2, 3].map(() => runLookup(api, 'read_attachment', { index: 1, maxChars: 40_000 }, ctx)));
    // 60,000 in all: 40,000, the 20,000 left, and nothing for the third.
    expect(asked).toEqual([40_000, CONTEXT_BUDGET - 40_000]);
    expect(reads[2]).toMatch(/reading budget is used up/);
  });
});

// ─── What 30 rounds cost: the cache, and a beginning that stays the same ───

const MARK = { type: 'ephemeral' };
/** Where a request body carries cache marks, as paths. */
function marks(body) {
  const out = [];
  const walk = (value, path) => {
    if (!value || typeof value !== 'object') return;
    if (value.cache_control) out.push(path);
    for (const [key, child] of Object.entries(value)) if (key !== 'cache_control') walk(child, path ? `${path}.${key}` : key);
  };
  walk(body, '');
  return out.sort();
}

describe('Anthropic prompt caching', () => {
  const twoTools = () => [call('search_mail'), call('read_message')];
  const HISTORY = [{ role: 'user', content: 'Earlier' }, { role: 'assistant', content: 'Sure' }, { role: 'user', content: 'Find it' }];

  it('asks for automatic caching and marks the last tool, and changes nothing else of the request', async () => {
    const sent = [];
    const api = modelApi([anthropicCalls(twoTools()), anthropicCalls([call()]), anthropicSse(['Done.'])], { sent });
    await runChat(api, ANTHROPIC_EP, { system: 'You help.', messages: HISTORY, tools: TOOLS, runTool: async () => 'found' });
    expect(sent).toHaveLength(3);
    for (const body of sent) {
      // One field on the request: Anthropic puts the mark at the end of the conversation and moves it on.
      expect(body.cache_control).toEqual(MARK);
      expect(body.tools.map((t) => t.cache_control)).toEqual([undefined, MARK]);
      expect(marks(body)).toEqual(['', 'tools.1']);
      // The system prompt and the messages are as they were.
      expect(body.system).toBe('You help.');
      expect(body.messages.slice(0, 3)).toEqual(HISTORY);
    }
    expect(sent[1].messages[4].content.map((b) => b.type)).toEqual(['tool_result', 'tool_result']);
  });

  it('is left out of requests that are sent once: quick actions, and other services', async () => {
    const quick = buildRequest(ANTHROPIC_EP, { system: 'Summarise.', messages: [{ role: 'user', content: 'A mail' }] });
    expect(marks(quick.body)).toEqual([]);
    for (const [endpoint, calls, answer] of [[OPENAI_EP, openaiCalls, openaiSse], [RESPONSES_EP, responsesCalls, responsesSse]]) {
      const sent = [];
      await runChat(modelApi([calls([call()]), answer(['Done.'])], { sent }), endpoint, { ...ASK, runTool: async () => 'found' });
      expect(JSON.stringify(sent)).not.toContain('cache_control');
    }
  });

  it('keeps the administrator\'s extra headers and address', async () => {
    const endpoint = { ...ANTHROPIC_EP, baseUrl: 'https://gateway.example/anthropic/v1', headers: { 'x-team': 'sales', 'x-session': '{{CHAT_ID}}' } };
    const request = buildRequest(endpoint, { system: 's', messages: [{ role: 'user', content: 'Hi' }], tools: TOOLS, cache: 'auto', session: 'chat1' });
    expect(request.url).toBe('https://gateway.example/anthropic/v1/messages');
    expect(request.headers).toEqual({ 'x-team': 'sales', 'x-session': 'chat1', 'content-type': 'application/json', 'anthropic-version': '2023-06-01', accept: 'text/event-stream' });
    expect(marks(request.body)).toEqual(['', 'tools.1']);
  });

  it('writes the marks out for a server that refuses the field: the first message, and the end of the conversation in every round', async () => {
    const sent = [];
    const api = modelApi([anthropicCalls(twoTools()), anthropicCalls([call()]), anthropicSse(['Done.'])], { sent });
    // As the chat does after such a refusal.
    const ask = (body) => buildRequest(ANTHROPIC_EP, { system: 'You help.', messages: body, tools: TOOLS, cache: 'blocks' }).body;
    const first = ask(HISTORY);
    expect(first).not.toHaveProperty('cache_control');
    expect(first.system).toBe('You help.');
    expect(marks(first)).toEqual(['messages.0.content.0', 'messages.2.content.0', 'tools.1']);
    expect(first.messages[0]).toEqual({ role: 'user', content: [{ type: 'text', text: 'Earlier', cache_control: MARK }] });
    expect(first.messages[2]).toEqual({ role: 'user', content: [{ type: 'text', text: 'Find it', cache_control: MARK }] });
    const later = ask([...HISTORY, { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'search_mail', args: {} }, { id: 'b', name: 'read_message', args: {} }] }, { role: 'tool', toolCallId: 'a', name: 'search_mail', content: 'one' }, { role: 'tool', toolCallId: 'b', name: 'read_message', content: 'two' }]);
    // The mark moved on to the last result; the question reads as before, without it.
    expect(marks(later)).toEqual(['messages.0.content.0', 'messages.4.content.1', 'tools.1']);
    expect(later.messages[2]).toEqual({ role: 'user', content: [{ type: 'text', text: 'Find it' }] });
    expect(JSON.stringify(unmarked(later).messages).startsWith(JSON.stringify(unmarked(first).messages).slice(0, -1))).toBe(true);
    expect(api.calls('proxy.fetch')).toHaveLength(0);
  });

  const refusal = (message) => ({ status: 400, ok: false, headers: {}, body: JSON.stringify({ error: { type: 'invalid_request_error', message } }) });
  /** A gateway that speaks the Messages API but refuses what `refuses(body text, body)` says. */
  function gatewayApi(answers, sent, refuses) {
    let i = 0;
    return fakeApi({ handlers: { 'proxy.fetch': async (_id, _url, init) => {
      const body = JSON.parse(init.body);
      sent.push(body);
      const why = refuses(init.body, body);
      if (why) return refusal(why);
      return streamResponse(answers[Math.min(i++, answers.length - 1)]);
    } } });
  }
  const how = (body) => (body.cache_control ? 'auto' : marks(body).length ? 'blocks' : 'off');

  it('falls back to written-out marks for a gateway that refuses the field, and stays with them', async () => {
    const endpoint = { ...ANTHROPIC_EP, baseUrl: 'https://bedrock-gateway.example/v1' };
    const noTopLevel = (_text, body) => (body.cache_control ? 'cache_control: Extra inputs are not permitted' : '');
    const sent = [];
    const out = await runChat(gatewayApi([anthropicCalls([call()]), anthropicSse(['Done.'])], sent, noTopLevel), endpoint, { ...ASK, runTool: async () => 'found' });
    expect(out.text).toBe('Done.');
    expect(sent.map(how)).toEqual(['auto', 'blocks', 'blocks']);
    // The next answer to that gateway starts that way.
    sent.length = 0;
    await runChat(gatewayApi([anthropicSse(['Again.'])], sent, noTopLevel), endpoint, { ...ASK, runTool: async () => 'found' });
    expect(sent.map(how)).toEqual(['blocks']);
  });

  it('goes without caching for a gateway that refuses every mark, and none after that', async () => {
    const endpoint = { ...ANTHROPIC_EP, baseUrl: 'https://gateway.example/v1' };
    const noMarks = (text) => (text.includes('cache_control') ? 'tools.1.cache_control: Extra inputs are not permitted' : '');
    const sent = [];
    const out = await runChat(gatewayApi([anthropicCalls([call()]), anthropicSse(['Done.'])], sent, noMarks), endpoint, { ...ASK, runTool: async () => 'found' });
    expect(out.text).toBe('Done.');
    expect(sent.map(how)).toEqual(['auto', 'blocks', 'off', 'off']);
    // Without caching the request is the plain one.
    expect(sent[2]).toEqual(unmarked(sent[0]));
    sent.length = 0;
    await runChat(gatewayApi([anthropicSse(['Again.'])], sent, noMarks), endpoint, { ...ASK, runTool: async () => 'found' });
    expect(sent.map(how)).toEqual(['off']);
    // Another server still gets it.
    const other = [];
    await runChat(modelApi([anthropicSse(['Hi.'])], { sent: other }), ANTHROPIC_EP, { ...ASK, runTool: async () => 'found' });
    expect(how(other[0])).toBe('auto');
  });

  it('does not ask Anthropic\'s own service twice, and keeps caching when the request is bad for another reason', async () => {
    let asked = 0;
    const official = fakeApi({ handlers: { 'proxy.fetch': async () => { asked += 1; return refusal('model: unknown model'); } } });
    await expect(runChat(official, { ...ANTHROPIC_EP, baseUrl: 'https://api.anthropic.com/v1' }, { ...ASK, runTool: async () => 'r' })).rejects.toMatchObject({ code: 'bad_request' });
    expect(asked).toBe(1);
    // A gateway that refuses the request whatever its caching: the error shows, and caching stays for next time.
    const endpoint = { ...ANTHROPIC_EP, baseUrl: 'https://other-gateway.example/v1' };
    const sent = [];
    const gateway = gatewayApi([anthropicSse(['Fine.'])], sent, () => (sent.length <= 3 ? 'model: unknown model' : ''));
    await expect(runChat(gateway, endpoint, { ...ASK, runTool: async () => 'r' })).rejects.toMatchObject({ code: 'bad_request' });
    expect(sent.map(how)).toEqual(['auto', 'blocks', 'off']);
    await runChat(gateway, endpoint, { ...ASK, runTool: async () => 'r' });
    expect(how(sent[3])).toBe('auto');
  });

  it('keeps caching for a gateway that refused the request for its image, not for the marks', async () => {
    const endpoint = { ...ANTHROPIC_EP, baseUrl: 'https://text-only.example/v1' };
    const sent = [];
    const api = gatewayApi([anthropicSse(['It is a chart.'])], sent, (text) => (text.includes('"type":"image"') ? 'This model does not support image input' : ''));
    const picture = [{ type: 'text', text: 'What is this?' }, { type: 'image', mediaType: 'image/png', data: 'AAAA', name: 'chart.png' }];
    const out = await runChat(api, endpoint, { system: 's', messages: [{ role: 'user', content: picture }], tools: TOOLS, runTool: async () => 'r' });
    expect(out.text).toBe('It is a chart.');
    // Less and less caching didn't help, so it comes back, and the image goes as its name.
    expect(sent.map(how)).toEqual(['auto', 'blocks', 'off', 'auto']);
    expect(JSON.stringify(sent[3])).not.toContain('"type":"image"');
  });

  it('reads the token counts of a request from the stream', async () => {
    const usage = { input_tokens: 12, cache_read_input_tokens: 9000, cache_creation_input_tokens: 300, output_tokens: 1 };
    const body = ev('message_start', { type: 'message_start', message: { id: 'm', usage } }) + anthropicSse(['Hi.']).replace('"delta":{"stop_reason":"end_turn"}', '"delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":42}');
    const lines = [];
    const debug = console.debug;
    console.debug = (line) => lines.push(line);
    try {
      await runChat(modelApi([body]), ANTHROPIC_EP, { ...ASK, runTool: async () => 'r' });
    } finally {
      console.debug = debug;
    }
    expect(lines).toEqual(['[ai-assistant] request 1: 12 input tokens at full price, 9000 read from the cache, 300 written to it, 42 out']);
  });
});

describe('the beginning of every request stays the same from round to round', () => {
  const PNG = { mediaType: 'image/png', data: 'AAAA', name: 'chart.png' };
  /** Five rounds: several lookups at once, one with an image, one that fails, then the limit. */
  async function fiveRounds(endpoint, calls, answer) {
    const sent = [];
    const api = modelApi([
      calls([call('search_mail'), call('read_message'), call('search_mail')]),
      calls([call('read_message')]),
      calls([call('search_mail'), call('read_message')]),
      calls([call('read_message')]),
      answer(['Done.']),
    ], { sent });
    let n = 0;
    const runTool = async (name) => {
      n += 1;
      if (n === 4) return { text: 'A chart', images: [PNG] };
      if (n === 6) throw new Error('no message with that id');
      return `${name} result ${n}`;
    };
    const out = await runChat(api, endpoint, { system: 'You help. Now it is Monday.', messages: [{ role: 'user', content: 'Earlier' }, { role: 'assistant', content: 'Sure' }, { role: 'user', content: 'Find it' }], tools: TOOLS, runTool, maxRounds: 4 });
    expect(out.limited).toBe('rounds');
    expect(sent).toHaveLength(5);
    return sent.map(unmarked);
  }
  /** Whether the JSON of `list` begins with the JSON of `shorter` (all but its closing bracket). */
  const beginsWith = (list, shorter) => JSON.stringify(list).startsWith(JSON.stringify(shorter).slice(0, -1));

  it('with Anthropic: the same tools and system prompt, and each conversation begins with the one before', async () => {
    const sent = await fiveRounds(ANTHROPIC_EP, anthropicCalls, anthropicSse);
    for (let i = 1; i < sent.length; i++) {
      expect(JSON.stringify(sent[i].tools)).toBe(JSON.stringify(sent[0].tools));
      expect(JSON.stringify(sent[i].system)).toBe(JSON.stringify(sent[0].system));
      expect(sent[i].model).toBe(sent[0].model);
      // The last request adds its note to the last message, after everything sent before.
      const before = sent[i - 1].messages;
      expect(sent[i].messages.length).toBeGreaterThan(before.length);
      expect(beginsWith(sent[i].messages, before)).toBe(true);
    }
  });

  it('with Chat Completions: the same tools, and each list of messages begins with the one before', async () => {
    const sent = await fiveRounds(OPENAI_EP, openaiCalls, openaiSse);
    for (let i = 1; i < sent.length; i++) {
      expect(JSON.stringify(sent[i].tools)).toBe(JSON.stringify(sent[0].tools));
      expect(beginsWith(sent[i].messages, sent[i - 1].messages)).toBe(true);
    }
    // The body itself is the same text up to where the new round starts (what OpenAI's automatic cache needs).
    const text = sent.map((b) => JSON.stringify({ model: b.model, tools: b.tools, messages: b.messages }));
    for (let i = 1; i < 4; i++) expect(text[i].startsWith(text[i - 1].slice(0, -2))).toBe(true);
  });

  it('with the Responses API: the same tools and instructions, and each input begins with the one before', async () => {
    const sent = await fiveRounds(RESPONSES_EP, responsesCalls, responsesSse);
    for (let i = 1; i < sent.length; i++) {
      expect(JSON.stringify(sent[i].tools)).toBe(JSON.stringify(sent[0].tools));
      expect(sent[i].instructions).toBe(sent[0].instructions);
      expect(beginsWith(sent[i].input, sent[i - 1].input)).toBe(true);
    }
  });

  it('puts the tools in the same order whatever the model did', async () => {
    const order = (body) => body.tools.map((t) => t.name ?? t.function?.name);
    for (const [endpoint, calls, answer] of [[ANTHROPIC_EP, anthropicCalls, anthropicSse], [OPENAI_EP, openaiCalls, openaiSse], [RESPONSES_EP, responsesCalls, responsesSse]]) {
      const sent = await fiveRounds(endpoint, calls, answer);
      for (const body of sent) expect(order(body)).toEqual(['search_mail', 'read_message']);
    }
  });
});
