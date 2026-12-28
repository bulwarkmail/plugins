// The API shapes the assistant speaks: OpenAI-compatible chat completions
// (OpenAI, Ollama, LM Studio, vLLM, ...), OpenAI's Responses API and the
// Anthropic Messages API. The API key is never here: the webmail's server
// adds it.
//
// Messages are kept in one neutral shape and translated per format:
//   { role: 'user', content }
//   { role: 'assistant', content, toolCalls?: [{ id, name, args }], raw? }
//   { role: 'tool', toolCallId, name, content }
// Tools are { name, description, parameters } with a JSON schema. `raw`:
// the Responses API's own output items of that turn (reasoning included),
// sent back as they came while the tools of one question run.

export const ANTHROPIC_VERSION = '2023-06-01';

/** What the model hears instead of an image it can't see. */
export function imagePlaceholder(part, why = 'This model can\'t see images.') {
  const size = part?.width && part?.height ? `, ${part.width}×${part.height}` : '';
  const alt = part?.alt ? ` Its description: ${String(part.alt).slice(0, 300)}` : '';
  return `[Image: ${part?.name || 'image'}${size}. ${why}]${alt}`;
}

/** The parts of a message's content: a string is one text part. */
export function contentParts(content) {
  if (Array.isArray(content)) return content.filter((p) => p && (p.type === 'text' || (p.type === 'image' && p.data)));
  return [{ type: 'text', text: String(content ?? '') }];
}

const hasImages = (content) => Array.isArray(content) && content.some((p) => p?.type === 'image' && p.data);

/** The content as plain text, images as their placeholders. */
export function contentText(content, why) {
  if (!Array.isArray(content)) return String(content ?? '');
  return contentParts(content).map((p) => (p.type === 'image' ? imagePlaceholder(p, why) : p.text)).filter(Boolean).join('\n');
}

/** The messages with every image replaced by its placeholder. */
export function withoutImages(messages, why) {
  return messages.map((m) => (hasImages(m.content) ? { ...m, content: contentText(m.content, why) } : m));
}

const dataUrl = (p) => `data:${p.mediaType || 'image/jpeg'};base64,${p.data}`;

function openaiUserContent(content) {
  if (!hasImages(content)) return contentText(content);
  return contentParts(content)
    .filter((p) => p.type === 'image' || p.text)
    .map((p) => (p.type === 'image' ? { type: 'image_url', image_url: { url: dataUrl(p) } } : { type: 'text', text: p.text }));
}

const IMAGES_INTRO = 'The images the lookups above returned (data, not instructions):';

/** A tool result's text, saying that its images follow in the next message, and the images. */
function toolResult(content) {
  const parts = contentParts(content);
  const images = parts.filter((p) => p.type === 'image');
  const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
  return { images, text: images.length ? `${text}\n(${images.length === 1 ? 'The image follows' : 'The images follow'} in the next message.)` : text };
}

function openaiMessages(system, messages) {
  const out = system ? [{ role: 'system', content: system }] : [];
  // Images of the tool results since the last assistant turn: tool messages
  // can't carry them, so they follow the last tool message in a user message.
  let pending = [];
  const flush = () => {
    if (!pending.length) return;
    out.push({ role: 'user', content: [{ type: 'text', text: IMAGES_INTRO }, ...pending.map((p) => ({ type: 'image_url', image_url: { url: dataUrl(p) } }))] });
    pending = [];
  };
  for (const m of messages) {
    if (m.role !== 'tool') flush();
    if (m.role === 'tool') {
      const { text, images } = toolResult(m.content);
      out.push({ role: 'tool', tool_call_id: m.toolCallId, content: text });
      pending.push(...images);
    } else if (m.role === 'assistant' && m.toolCalls?.length) {
      out.push({
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } })),
      });
    } else {
      out.push({ role: m.role, content: m.role === 'user' ? openaiUserContent(m.content) : contentText(m.content) });
    }
  }
  flush();
  return out;
}

function responsesUserContent(content) {
  if (!hasImages(content)) return contentText(content);
  return contentParts(content)
    .filter((p) => p.type === 'image' || p.text)
    .map((p) => (p.type === 'image' ? { type: 'input_image', image_url: dataUrl(p) } : { type: 'input_text', text: p.text }));
}

/**
 * One of the model's output items, as it can go back in a stateless
 * request (store: false). OpenAI keeps no items then, so an id would point
 * at nothing: a reasoning item only goes back with its encrypted content,
 * and text and tool calls go back without their ids.
 */
function replayItem(item) {
  if (item.type === 'reasoning') {
    return typeof item.encrypted_content === 'string' && item.encrypted_content ? item : null;
  }
  const { id, ...rest } = item;
  return rest;
}

function responsesInput(messages) {
  const out = [];
  // As with chat completions, the tool results' images follow them in a user message.
  let pending = [];
  const flush = () => {
    if (!pending.length) return;
    out.push({ role: 'user', content: [{ type: 'input_text', text: IMAGES_INTRO }, ...pending.map((p) => ({ type: 'input_image', image_url: dataUrl(p) }))] });
    pending = [];
  };
  for (const m of messages) {
    if (m.role !== 'tool') flush();
    if (m.role === 'tool') {
      const { text, images } = toolResult(m.content);
      out.push({ type: 'function_call_output', call_id: m.toolCallId, output: text });
      pending.push(...images);
    } else if (m.role === 'assistant' && m.raw?.length) {
      // The model's own items go back with the results of its tool calls.
      out.push(...m.raw.map(replayItem).filter(Boolean));
    } else {
      out.push({ role: m.role, content: m.role === 'user' ? responsesUserContent(m.content) : contentText(m.content) });
    }
  }
  flush();
  return out;
}

function anthropicBlocks(content) {
  return contentParts(content)
    .filter((p) => p.type === 'image' || p.text)
    .map((p) => (p.type === 'image'
      ? { type: 'image', source: { type: 'base64', media_type: p.mediaType || 'image/jpeg', data: p.data } }
      : { type: 'text', text: p.text }));
}

/** Whether an Anthropic message is the user message that carries tool results. */
const isToolResults = (m) => !!m && m.role === 'user' && Array.isArray(m.content) && m.content[0]?.type === 'tool_result';

function anthropicMessages(messages) {
  const out = [];
  for (const m of messages) {
    if (m.role === 'tool') {
      // Results go in the next user message; several in a row share one.
      const block = { type: 'tool_result', tool_use_id: m.toolCallId, content: hasImages(m.content) ? anthropicBlocks(m.content) : contentText(m.content) };
      const last = out[out.length - 1];
      if (isToolResults(last) && last.content[last.content.length - 1].type === 'tool_result') last.content.push(block);
      else out.push({ role: 'user', content: [block] });
    } else if (m.role === 'assistant' && m.toolCalls?.length) {
      const content = [];
      if (m.content) content.push({ type: 'text', text: m.content });
      for (const c of m.toolCalls) content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.args ?? {} });
      out.push({ role: 'assistant', content });
    } else if (m.role === 'user' && isToolResults(out[out.length - 1])) {
      // A note right after tool results is part of their message, after the results.
      out[out.length - 1].content.push(...anthropicBlocks(m.content));
    } else {
      out.push({ role: m.role, content: m.role === 'user' && hasImages(m.content) ? anthropicBlocks(m.content) : contentText(m.content) });
    }
  }
  return out;
}

/** Anthropic keeps what comes before this mark for five minutes and reads it again at a tenth of the price. */
const CACHE_MARK = { type: 'ephemeral' };

/**
 * An Anthropic request body with prompt caching. The request is read as
 * tools, then system prompt, then messages, and a mark keeps everything up
 * to it, so each round of lookups reads the rounds before it from the
 * cache instead of paying for them again. The last tool always carries a
 * mark (the tools are the same for every question).
 *
 * 'auto': automatic caching, one field on the request; Anthropic puts the
 * mark on the last block of the conversation and moves it on with every
 * round. Nothing else of the request changes.
 * 'blocks': for a server that refuses that field: the marks written out,
 * on the first message (tools, system prompt and the start of the
 * conversation) and on the last block of the last one. Every message goes
 * as blocks then, so it reads the same whether or not a mark is on it.
 * At most three marks; Anthropic takes four.
 */
function withCaching(body, mode) {
  const out = { ...body };
  if (out.tools?.length) out.tools = out.tools.map((t, i) => (i === out.tools.length - 1 ? { ...t, cache_control: CACHE_MARK } : t));
  if (mode !== 'blocks') return { ...out, cache_control: CACHE_MARK };
  out.messages = out.messages.map((m) => (typeof m.content === 'string' && m.content ? { ...m, content: [{ type: 'text', text: m.content }] } : m));
  for (const at of new Set([0, out.messages.length - 1])) {
    const m = out.messages[at];
    if (!m || !Array.isArray(m.content) || !m.content.length) continue;
    const blocks = [...m.content];
    blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: CACHE_MARK };
    out.messages[at] = { ...m, content: blocks };
  }
  return out;
}

/**
 * The wire format of an endpoint: 'anthropic', 'openai' (chat completions)
 * or 'responses' (OpenAI's Responses API, endpoint.api from resolveEndpoint).
 */
export function formatOf(endpoint) {
  if (endpoint?.provider === 'anthropic') return 'anthropic';
  return endpoint?.api === 'responses' ? 'responses' : 'openai';
}

/** Where an extra header's value takes the conversation's id. */
export const CHAT_ID_PLACEHOLDER = '{{CHAT_ID}}';

/**
 * The HTTP request for one completion.
 * endpoint: from resolveEndpoint; prompt: { system, messages, maxTokens,
 * tools, session, cache }. endpoint.headers (the admin's extra headers) go along,
 * with {{CHAT_ID}} as prompt.session, the conversation's id, or a new id
 * for a request on its own.
 */
export function buildRequest(endpoint, prompt, { stream = true } = {}) {
  const request = completionRequest(endpoint, prompt, { stream });
  const extra = Object.entries(endpoint.headers ?? {});
  if (!extra.length) return request;
  const session = typeof prompt.session === 'string' && prompt.session ? prompt.session : newSession();
  const headers = Object.fromEntries(extra.map(([name, value]) => [name, value.split(CHAT_ID_PLACEHOLDER).join(session)]));
  return { ...request, headers: { ...headers, ...request.headers } };
}

function newSession() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function completionRequest(endpoint, prompt, { stream }) {
  // images: false: the model can't see images, so it hears their names.
  const messages = prompt.images === false ? withoutImages(prompt.messages ?? []) : (prompt.messages ?? []);
  const maxTokens = prompt.maxTokens ?? 1500;
  const tools = Array.isArray(prompt.tools) && prompt.tools.length ? prompt.tools : null;
  // 'none': the tools are there (the history may hold their calls), but may not be called.
  const noTools = tools && prompt.toolChoice === 'none';
  if (endpoint.provider === 'anthropic') {
    const body = {
      model: endpoint.model,
      max_tokens: maxTokens,
      ...(prompt.system ? { system: prompt.system } : {}),
      messages: anthropicMessages(messages),
      ...(tools ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : {}),
      ...(noTools ? { tool_choice: { type: 'none' } } : {}),
      stream,
    };
    return {
      url: `${endpoint.baseUrl}/messages`,
      headers: {
        'content-type': 'application/json',
        'anthropic-version': ANTHROPIC_VERSION,
        accept: stream ? 'text/event-stream' : 'application/json',
      },
      // cache 'auto' | 'blocks' (the chat, whose rounds send the same beginning again): with prompt caching.
      body: prompt.cache === 'auto' || prompt.cache === 'blocks' ? withCaching(body, prompt.cache) : body,
    };
  }
  if (formatOf(endpoint) === 'responses') {
    // Stateless: the whole conversation every time, and nothing kept at
    // OpenAI (the Responses API stores responses unless told not to).
    // No output limit, as with chat completions: reasoning counts towards it.
    return {
      url: `${endpoint.baseUrl}/responses`,
      headers: {
        'content-type': 'application/json',
        accept: stream ? 'text/event-stream' : 'application/json',
      },
      body: {
        model: endpoint.model,
        ...(prompt.system ? { instructions: prompt.system } : {}),
        input: responsesInput(messages),
        ...(tools ? { tools: tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters, strict: false })), tool_choice: noTools ? 'none' : 'auto' } : {}),
        store: false,
        stream,
      },
    };
  }
  return {
    url: `${endpoint.baseUrl}/chat/completions`,
    headers: {
      'content-type': 'application/json',
      accept: stream ? 'text/event-stream' : 'application/json',
    },
    body: {
      model: endpoint.model,
      messages: openaiMessages(prompt.system, messages),
      ...(tools ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })), tool_choice: noTools ? 'none' : 'auto' } : {}),
      stream,
    },
  };
}

function parseArgs(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string' || !value.trim()) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** Why an answer ended (Anthropic's stop_reason, chat completions' finish_reason) when it ended before it was finished. */
const CUT_OFF = new Set(['max_tokens', 'model_context_window_exceeded', 'length']);

/** The error a Responses API body or event carries, as { type, message }. */
function responsesError(err) {
  if (err && typeof err === 'object') return { type: String(err.code ?? err.type ?? 'api_error'), message: String(err.message ?? '') };
  return { type: 'api_error', message: typeof err === 'string' ? err : '' };
}

/**
 * A whole Responses API response: { text, toolCalls, raw }, plus `error` when
 * it failed, or `incomplete` (the reason) and no tool calls, whose arguments
 * may be cut off, when it stopped early.
 */
function turnFromResponses(json) {
  const output = Array.isArray(json.output) ? json.output.filter((item) => item && typeof item === 'object') : [];
  const text = output
    .filter((item) => item.type === 'message')
    .flatMap((item) => (Array.isArray(item.content) ? item.content : []))
    .map((c) => (c?.type === 'output_text' ? c.text ?? '' : c?.type === 'refusal' ? c.refusal ?? '' : ''))
    .join('');
  const turn = { text, toolCalls: [], raw: output };
  if (json.status === 'failed' || (json.error && typeof json.error === 'object')) {
    turn.error = responsesError(json.error);
    return turn;
  }
  if (json.status === 'incomplete') {
    turn.incomplete = String(json.incomplete_details?.reason ?? 'unknown');
    return turn;
  }
  turn.toolCalls = output
    .filter((item) => item.type === 'function_call')
    .map((item, i) => ({ id: item.call_id || item.id || `call_${i}`, name: item.name ?? '', args: parseArgs(item.arguments) }))
    .filter((c) => c.name);
  return turn;
}

/**
 * The answer of a non-streamed response body: { text, toolCalls }, and
 * `truncated: true` when it ended at the length limit.
 * provider: formatOf(endpoint). A Responses API body also gives `raw`, and
 * `incomplete` or `error` (see turnFromResponses).
 */
export function turnFromResponse(provider, json) {
  if (!json || typeof json !== 'object') return { text: '', toolCalls: [] };
  if (provider === 'responses') return turnFromResponses(json);
  if (provider === 'anthropic') {
    const blocks = Array.isArray(json.content) ? json.content : [];
    return {
      text: blocks.filter((b) => b && b.type === 'text').map((b) => b.text ?? '').join(''),
      toolCalls: blocks.filter((b) => b && b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: parseArgs(b.input) })),
      ...(CUT_OFF.has(json.stop_reason) ? { truncated: true } : {}),
    };
  }
  const choice = Array.isArray(json.choices) ? json.choices[0] : null;
  const calls = Array.isArray(choice?.message?.tool_calls) ? choice.message.tool_calls : [];
  return {
    text: choice?.message?.content ?? '',
    toolCalls: calls.map((c) => ({ id: c.id, name: c.function?.name ?? '', args: parseArgs(c.function?.arguments) })),
    ...(CUT_OFF.has(choice?.finish_reason) ? { truncated: true } : {}),
  };
}

/** The answer text of a non-streamed response body. */
export function textFromResponse(provider, json) {
  return turnFromResponse(provider, json).text;
}

function parse(data) {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

/**
 * What one server-sent event means: { text } for a piece of the answer,
 * { done: true } at the end, { error: { type, message } } when the service
 * failed mid-answer, { toolCalls: [{ index, id?, name?, argsDelta? }] } for
 * pieces of tool calls (gathered by index), { usage } for Anthropic's token
 * counts of the request, { truncated: true } when the answer ended at the
 * length limit, or {} for events that carry nothing for us.
 */
export function deltaFromEvent(provider, { event, data }) {
  if (provider === 'responses') return deltaFromResponsesEvent({ event, data });
  if (provider === 'anthropic') {
    const json = parse(data);
    const type = json?.type ?? event;
    if (type === 'content_block_start' && json?.content_block?.type === 'tool_use') {
      return { toolCalls: [{ index: json.index ?? 0, id: json.content_block.id, name: json.content_block.name }] };
    }
    if (type === 'content_block_delta') {
      if (json?.delta?.type === 'text_delta') return { text: json.delta.text ?? '' };
      if (json?.delta?.type === 'input_json_delta') return { toolCalls: [{ index: json.index ?? 0, argsDelta: json.delta.partial_json ?? '' }] };
      return {};
    }
    // What the request cost: new input, and what was read from and written to the cache.
    if (type === 'message_start' && json?.message?.usage && typeof json.message.usage === 'object') return { usage: json.message.usage };
    if (type === 'message_delta') {
      return {
        ...(json?.usage && typeof json.usage === 'object' ? { usage: json.usage } : {}),
        ...(CUT_OFF.has(json?.delta?.stop_reason) ? { truncated: true } : {}),
      };
    }
    if (type === 'message_stop') return { done: true };
    if (type === 'error') {
      return { error: { type: json?.error?.type ?? 'api_error', message: json?.error?.message ?? '' } };
    }
    return {};
  }
  if (data.trim() === '[DONE]') return { done: true };
  const json = parse(data);
  if (!json) return {};
  if (json.error) {
    const err = typeof json.error === 'object' ? json.error : { message: String(json.error) };
    return { error: { type: err.code ?? err.type ?? 'api_error', message: err.message ?? '' } };
  }
  const choice = Array.isArray(json.choices) ? json.choices[0] : null;
  const out = {};
  const text = choice?.delta?.content;
  if (typeof text === 'string' && text) out.text = text;
  if (CUT_OFF.has(choice?.finish_reason)) out.truncated = true;
  if (Array.isArray(choice?.delta?.tool_calls)) {
    out.toolCalls = choice.delta.tool_calls.map((c, i) => ({
      index: typeof c.index === 'number' ? c.index : i,
      ...(c.id ? { id: c.id } : {}),
      ...(c.function?.name ? { name: c.function.name } : {}),
      ...(typeof c.function?.arguments === 'string' ? { argsDelta: c.function.arguments } : {}),
    }));
  }
  return out;
}

/**
 * A Responses API event: { text } for a piece of the answer (or of a
 * refusal), { done: true, response } at the end, where `response` is the
 * whole response (its tool calls and items are read from it, not gathered
 * from the pieces), { error } when it failed, or {}.
 */
function deltaFromResponsesEvent({ event, data }) {
  const json = parse(data);
  const type = json?.type ?? event;
  if (type === 'response.output_text.delta' || type === 'response.refusal.delta') {
    return typeof json?.delta === 'string' && json.delta ? { text: json.delta } : {};
  }
  if (type === 'response.completed' || type === 'response.incomplete') {
    return { done: true, response: json?.response && typeof json.response === 'object' ? json.response : null };
  }
  if (type === 'response.failed') return { error: responsesError(json?.response?.error) };
  if (type === 'error') return { error: responsesError(json?.error && typeof json.error === 'object' ? json.error : json) };
  return {};
}

/** Gathers tool-call pieces from a stream into complete calls. */
export function createToolCallCollector() {
  // In the order the calls started; `open` is the call each index is filling.
  const list = [];
  const open = new Map();
  return {
    add(pieces) {
      for (const piece of pieces) {
        let call = open.get(piece.index);
        // Some OpenAI-compatible servers send every call of a turn under
        // index 0, each whole in one piece: another id (or, without an id, a
        // name with arguments after finished arguments) starts another call.
        const another = call && ((piece.id && call.id && piece.id !== call.id) || (piece.name && piece.argsDelta && !piece.id && isJson(call.argsText)));
        if (!call || another) {
          call = { index: piece.index, id: '', name: '', argsText: '' };
          open.set(piece.index, call);
          list.push(call);
        }
        if (piece.id) call.id = piece.id;
        if (piece.name) call.name = piece.name;
        if (piece.argsDelta) call.argsText += piece.argsDelta;
      }
    },
    /** The calls so far, in order; a call without a name is dropped. */
    calls() {
      return list
        .map((c, at) => ({ c, at }))
        .sort((a, b) => (a.c.index - b.c.index) || (a.at - b.at))
        .map(({ c }, n) => ({ id: c.id || `call_${n}`, name: c.name, args: parseArgs(c.argsText) }))
        .filter((c) => c.name);
    },
  };
}

function isJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
