// The chat: a conversation with the model about the message the user writes
// or reads, with tools it may call (tools.js), proposals it makes and
// widgets it adds.
//
// A proposal is text meant for the email, marked by the model with
// <text></text> tags; a widget is a card the panel draws, marked with
// <widget></widget> around JSON (prompts.js tells it both). The panel shows
// a proposal as a marked change with Replace and Insert buttons, a widget
// as its card, and everything outside the tags as the model talking to the
// user, in Markdown. All of it is parsed while the answer is still coming
// in, so the preview grows word by word.

import { streamTurn } from './client.js';
import { AiError, failureReason } from './errors.js';
import { clip } from './prompts.js';
import { parseWidgetJson } from './widgets.js';
import { withoutImages } from './providers.js';
import { DEFAULT_TOOL_ROUNDS, isOfficialAnthropic } from './config.js';
import { RESULT_CAP, budgetFor, conversationSize, fitConversation, rememberBudget } from './budget.js';
import { stripSpam } from './spam.js';

/** How many turns of the conversation go back to the model. */
export const HISTORY_TURNS = 12;
/** Longest message of the history sent back, in characters. */
export const HISTORY_CHARS = 6000;
/**
 * Longest turn of the model in the chat, in tokens (Anthropic counts what
 * it thinks too): room for an answer or for several tool calls with their
 * arguments, and within what every Claude model may write.
 */
export const CHAT_MAX_TOKENS = 4096;
// Anthropic-compatible servers that refused a request with prompt caching
// and took it another way (a gateway that doesn't know the fields): the
// way that worked, 'blocks' or 'off' (providers.js).
const cacheModes = new Map();
const lowerCache = (mode) => (mode === 'auto' ? 'blocks' : 'off');
/** Forget which servers refused prompt caching (tests). */
export function forgetCacheRefusals() {
  cacheModes.clear();
}

/** One line per request for the browser's console (level Verbose): what it cost and what the cache saved. */
function logUsage(round, usage) {
  try {
    console.debug(`[ai-assistant] request ${round + 1}: ${usage.input_tokens ?? 0} input tokens at full price, ${usage.cache_read_input_tokens ?? 0} read from the cache, ${usage.cache_creation_input_tokens ?? 0} written to it, ${usage.output_tokens ?? 0} out`);
  } catch { /* no console */ }
}

/** Most lookups of one round that run at the same time. */
export const MAX_PARALLEL = 6;

/** Run `work(item)` for every item, at most `limit` at a time. */
async function inParallel(items, limit, work) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * What the model hears with its last request when it used every round of
 * lookups: answer now. The panel tells the user that it stopped looking.
 */
export const LIMIT_NOTE = '(The lookups for this answer are used up. Answer now from what you found, without announcing more lookups. Do not mention this limit: the app tells the user that you stopped looking. If something the user asked for is still missing, say in one sentence what.)';

// A new email (no message to reply to) names its recipients and subject:
// <text to="anna@example.org, bo@example.org" subject="Our call">.
const TAGS = { text: /<text((?:\s+[a-z]+\s*=\s*"[^"]*")*)\s*>\s*/i, widget: /<widget>\s*/i };
const ADDRESS = /^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]+$/;

/** The to and subject of a <text> tag; addresses only, at most 20. */
function draftHeaders(attrs) {
  const out = {};
  for (const [, name, value] of String(attrs ?? '').matchAll(/([a-z]+)\s*=\s*"([^"]*)"/gi)) {
    const key = name.toLowerCase();
    if (key === 'to') {
      // "Anna <anna@example.org>" is taken as its address.
      const to = value.split(/[,;]/).map((a) => (/<([^<>]+)>/.exec(a)?.[1] ?? a).trim()).filter((a) => ADDRESS.test(a)).slice(0, 20);
      if (to.length) out.to = to;
    } else if (key === 'subject' && value.trim()) {
      out.subject = value.trim().slice(0, 200);
    }
  }
  return out;
}
const CLOSE = { text: /\s*<\/text>/i, widget: /\s*<\/widget>/i };

function stripFence(text) {
  const fenced = /^\s*```[a-z]*\n([\s\S]*?)\n?```\s*$/i.exec(text);
  return fenced ? fenced[1] : text;
}

/** The earliest opening tag in `rest`: { kind, index, length } or null. */
function nextTag(rest) {
  let best = null;
  for (const kind of Object.keys(TAGS)) {
    const m = TAGS[kind].exec(rest);
    if (m && (!best || m.index < best.index)) best = { kind, index: m.index, length: m[0].length, attrs: m[1] };
  }
  return best;
}

/**
 * Split an answer into what the model says and what it adds:
 * [{ kind: 'say', text } | { kind: 'proposal', text, open } | { kind: 'widget', widget, open }].
 * `open` marks a block still coming in (no closing tag yet); an unfinished
 * widget has no `widget` yet. Empty pieces and unreadable widgets are dropped.
 */
export function parseAnswer(answer) {
  const out = [];
  // The block that names an overview's spam (lib/spam.js) is never shown, also while it comes in.
  let rest = stripSpam(answer);
  const say = (text) => { if (text.trim()) out.push({ kind: 'say', text: text.trim() }); };
  for (;;) {
    const open = nextTag(rest);
    if (!open) {
      // An opening tag still coming in (its attributes take a while) is not talk.
      say(rest.replace(/<text\s[^>]*$/i, ''));
      break;
    }
    say(rest.slice(0, open.index));
    const after = rest.slice(open.index + open.length);
    const close = CLOSE[open.kind].exec(after);
    const headers = open.kind === 'text' ? draftHeaders(open.attrs) : {};
    if (!close) {
      // Still streaming, or the model forgot the closing tag.
      const body = after.replace(/<\/?(?:te?x?t?|wi?d?g?e?t?)$/i, '');
      if (open.kind === 'text') out.push({ kind: 'proposal', text: stripFence(body).replace(/^\n+/, ''), open: true, ...headers });
      else out.push({ kind: 'widget', widget: null, open: true });
      break;
    }
    const body = after.slice(0, close.index);
    if (open.kind === 'text') out.push({ kind: 'proposal', text: stripFence(body).trim(), open: false, ...headers });
    else {
      const widget = parseWidgetJson(stripFence(body));
      if (widget) out.push({ kind: 'widget', widget, open: false });
    }
    rest = after.slice(close.index + close[0].length);
  }
  return out;
}

/** The first proposal of an answer, finished or not; null without one. */
export function proposalOf(answer) {
  return parseAnswer(answer).find((p) => p.kind === 'proposal') ?? null;
}

/**
 * The transcript's turns as messages for the model: the last turns, each
 * clipped, assistant answers as they were (tags included), tool steps left
 * out.
 */
export function historyMessages(turns, { limit = HISTORY_TURNS, chars = HISTORY_CHARS } = {}) {
  return turns
    .filter((t) => (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string' && t.content.trim())
    .slice(-limit)
    .map((t) => ({ role: t.role, content: clip(t.content, chars) }));
}

/**
 * One exchange: send the conversation, let the model call tools (each
 * result goes back to it), and stream its final answer.
 *
 * onText(fullAnswer): the answer so far. What the model says before it
 * calls tools ("let me check your calendar") is shown while it streams and
 * dropped once the tools ran; the answer is the final round's text.
 * onStep({ id, name, args, status, result, widget }): a tool call starting
 * ('running') and finishing ('done' | 'failed'). `runTool` resolves to the
 * text for the model, or { text, widget, action } with a card for the panel
 * or the state of an action; it gets the call's { id, round, imagesRefused }
 * as third argument (round: which round of lookups, from 0; imagesRefused:
 * the service refused images in this chat,
 * so hand over names only). The lookups of one round run at the same time
 * and their results go back in the order the model asked; a tool
 * `sequential(name)` says yes to (an action) waits for the ones before it
 * and runs alone. `images: false`: the model can't see images, so
 * every image goes as its name. `session`: the conversation's id, for the
 * admin's {{CHAT_ID}} header. `maxRounds`: how often the model may call
 * tools (config.js toolRounds); after that it gets one request without
 * them to answer from what it has. `budget`: characters of messages one
 * request may carry (budget.js); past it the oldest lookup results are
 * shortened, and once more when the service says the request is too long.
 * Resolves to { text, steps }, with
 * `limited: 'rounds'` when it had to stop looking. Rejects with AiError
 * like streamTurn.
 */
export async function runChat(api, endpoint, { system, messages, tools = [], runTool, maxTokens = CHAT_MAX_TOKENS, images = true, session, maxRounds = DEFAULT_TOOL_ROUNDS, sequential = () => false, budget = budgetFor(endpoint) }, {
  onText = () => {},
  onStep = () => {},
  signal,
  timeouts = {},
} = {}) {
  const history = [...messages];
  const steps = [];
  let lastSaid = '';
  let imagesRefused = false;
  // Anthropic prompt caching: every round sends the rounds before it again.
  // A server other than Anthropic's own that refuses a request gets it
  // again with the marks written out, then without caching; what it took is
  // how it is asked from then on.
  const cacheFrom = endpoint?.provider === 'anthropic' && tools.length > 0 && typeof runTool === 'function' ? (cacheModes.get(endpoint.baseUrl) ?? 'auto') : 'off';
  let cache = cacheFrom;
  // A request with less caching is on its way after a refusal.
  let cacheTrial = false;
  let cacheTried = false;
  // A step's id is the call's, unless the service gave that id before in this answer.
  const stepIds = new Set();
  const stepId = (id) => {
    let out = id;
    for (let n = 2; stepIds.has(out); n++) out = `${id}~${n}`;
    stepIds.add(out);
    return out;
  };
  for (let round = 0; ; round++) {
    const canUseTools = tools.length > 0 && typeof runTool === 'function';
    const allowTools = canUseTools && round < maxRounds;
    // Out of rounds with lookups behind it: the model is told to answer now.
    const limited = canUseTools && !allowTools && steps.length > 0;
    if (limited) history.push({ role: 'user', content: LIMIT_NOTE });
    // Every request carries the whole conversation: keep it within the budget.
    fitConversation(history, budget);
    // After the last round the tools stay in the request (the history holds
    // tool calls, and Anthropic refuses those without tools), but the model
    // may not call them any more: it has to answer.
    const ask = () => streamTurn(api, endpoint, {
      system,
      // Once refused, every later request of this chat goes without images too.
      messages: imagesRefused ? withoutImages(history, IMAGE_REFUSED) : history,
      maxTokens,
      ...(session ? { session } : {}),
      ...(images === false ? { images: false } : {}),
      ...(cache !== 'off' ? { cache } : {}),
      ...(canUseTools ? { tools, ...(allowTools ? {} : { toolChoice: 'none' }) } : {}),
    }, {
      signal,
      ...timeouts,
      onText: (full) => onText(full),
    });
    let turn;
    let shrunk = false;
    for (;;) {
      try {
        turn = await ask();
        if (cacheTrial) cacheModes.set(endpoint.baseUrl, cache);
        break;
      } catch (err) {
        const refused = err instanceof AiError && err.code === 'bad_request' && cache !== 'off' && !isOfficialAnthropic(endpoint.baseUrl);
        // Refused without caching too: it wasn't the reason, so it stays.
        if (cacheTrial && !refused) { cacheTrial = false; cache = cacheFrom; }
        if (refused && (cacheTrial || !cacheTried)) {
          // A gateway that may not know the caching fields: once more with less of them.
          cache = lowerCache(cache);
          cacheTrial = true;
          cacheTried = true;
        } else if (!imagesRefused && isImageRefusal(err) && history.some((m) => Array.isArray(m.content))) {
          // A model that can't see images: once more with their names only, and the model says so.
          imagesRefused = true;
        } else if (!shrunk && err instanceof AiError && err.code === 'too_long' && !signal?.aborted) {
          // Too long for this model after all: half of it, once, and the same for the rest of the answer.
          const half = Math.floor(conversationSize(history) / 2);
          if (!fitConversation(history, half, { hard: true })) throw err;
          shrunk = true;
          budget = Math.min(budget, half);
          rememberBudget(endpoint, half);
        } else {
          throw err;
        }
      }
    }
    if (turn.usage) logUsage(round, turn.usage);
    if (!turn.toolCalls.length || !allowTools) {
      // The answer. A model that only narrated before its last lookup and
      // then fell silent keeps that narration rather than nothing.
      const text = turn.text.trim() ? turn.text : lastSaid;
      if (!text.trim()) throw new AiError('empty');
      onText(text);
      return { text, steps, ...(limited ? { limited: 'rounds' } : {}) };
    }
    if (turn.text.trim()) lastSaid = turn.text;
    onText('');
    // `raw` (Responses API): the model's own items, reasoning included, go back with the results.
    history.push({ role: 'assistant', content: turn.text, toolCalls: turn.toolCalls, ...(turn.raw ? { raw: turn.raw } : {}) });
    const jobs = turn.toolCalls.map((call) => ({ call, step: null, content: '' }));
    const start = (job) => {
      const { call } = job;
      job.step = { id: stepId(call.id), name: call.name, args: call.args, status: 'running', result: '', widget: null };
      steps.push(job.step);
      onStep({ ...job.step });
    };
    const run = async (job) => {
      const { call, step } = job;
      let result;
      // Images a lookup returned go to the model with its text, never into the step (it is stored).
      let images = [];
      try {
        const out = await runTool(call.name, call.args ?? {}, { id: step.id, round, ...(imagesRefused ? { imagesRefused: true } : {}) });
        if (out && typeof out === 'object') {
          result = String(out.text ?? '');
          step.widget = out.widget ?? null;
          if (out.action) step.action = out.action;
          if (Array.isArray(out.images)) images = out.images.filter((img) => img && img.data);
        } else {
          result = String(out);
        }
        step.status = 'done';
      } catch (err) {
        result = `The tool failed: ${err?.message ?? 'unknown error'}`;
        step.status = 'failed';
        step.reason = failureReason(err);
      }
      // No lookup hands the model more than this, whatever it allows itself.
      if (result.length > RESULT_CAP) result = clip(result, RESULT_CAP);
      step.result = result;
      onStep({ ...step });
      job.content = images.length ? [{ type: 'text', text: result }, ...images.map((img) => ({ type: 'image', ...img }))] : result;
    };
    // Lookups that follow each other run together; an action runs alone, in its place.
    for (let i = 0; i < jobs.length;) {
      if (signal?.aborted) throw new AiError('cancelled', { partial: lastSaid });
      let end = i + 1;
      if (!sequential(jobs[i].call.name)) while (end < jobs.length && !sequential(jobs[end].call.name)) end += 1;
      const batch = jobs.slice(i, end);
      batch.forEach(start);
      await inParallel(batch, MAX_PARALLEL, run);
      i = end;
    }
    // The results go back in the order the model asked, whichever finished first.
    for (const { call, content } of jobs) history.push({ role: 'tool', toolCallId: call.id, name: call.name, content });
  }
}

/** Whether the service refused a request because of its images (a model that can't see them). */
export function isImageRefusal(err) {
  if (!(err instanceof AiError) || !['bad_request', 'server', 'not_found'].includes(err.code)) return false;
  const text = String(err.detail ?? '');
  return /image|vision|multimodal/i.test(text) && /not support|unsupported|invalid|does not|doesn't|cannot|can't/i.test(text);
}

/** Why the model only hears an image's name after the service refused it. */
export const IMAGE_REFUSED = 'The AI service refused the image, so you only have its name: tell the user so.';
