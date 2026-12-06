// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { ANTHROPIC_EP, OPENAI_EP, RESPONSES_EP, anthropicSse, openaiSse, responsesSse, streamResponse } from './helpers.mjs';
import { LIMIT_NOTE, runChat } from '../src/lib/chat.js';
import { DEFAULT_TOOL_ROUNDS, toolRounds } from '../src/lib/config.js';
import { allStrings } from '../src/lib/i18n.js';
import { AssistantPanel } from '../src/ui/Panel.jsx';

// The loop of one answer: how many rounds of lookups it may take, several
// lookups in one round, what goes back to the model and what the panel shows.

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const ev = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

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
  void api.storage.set('consent:v3:anthropic:http://localhost:18099', true);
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
      expect(sent[1].messages.at(-1).content).toEqual(results.map((content, i) => ({ type: 'tool_result', tool_use_id: 'abc'[i], content })));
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
