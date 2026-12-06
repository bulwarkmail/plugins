// How much of one answer's work goes back to the model. Every round of
// lookups sends the whole conversation again, so it has a budget: when the
// messages grow past it, the oldest lookup results are replaced by one line
// that says so (the model can run the lookup again). The user's messages and
// the latest round are never shortened that way. When the AI service still
// says the request is too long, the conversation is cut harder, and the
// size that worked is remembered for that service and model.

import { contentParts } from './providers.js';

/** Characters of messages one request may carry (about 60,000 to 80,000 tokens). */
export const CONVERSATION_BUDGET = 240_000;
/** Shortening goes down to this share of the budget, so it doesn't happen again every round. */
export const TRIM_TO = 0.75;
/** What an image counts for, in characters. */
export const IMAGE_CHARS = 6000;
/** Longest result of one lookup, whatever the lookup allows itself. */
export const RESULT_CAP = 120_000;
/** A result this short stays: its one-line replacement would save nothing. */
const KEEP_BELOW = 400;
/** Fewest characters a result of the latest round keeps when the service refused the request. */
const MIN_KEPT = 2000;

/** The size of one message, in characters (images at IMAGE_CHARS). */
export function messageSize(m) {
  let size = 0;
  for (const part of contentParts(m.content)) size += part.type === 'image' ? IMAGE_CHARS : part.text.length;
  if (m.toolCalls?.length) size += JSON.stringify(m.toolCalls).length;
  if (m.raw?.length) size += JSON.stringify(m.raw).length;
  return size;
}

/** The size of a conversation, in characters. */
export function conversationSize(messages) {
  return messages.reduce((sum, m) => sum + messageSize(m), 0);
}

/** The arguments of the call a tool result answers, as short JSON. */
function argsOf(messages, at) {
  const id = messages[at].toolCallId;
  for (let i = at - 1; i >= 0; i--) {
    const call = messages[i].toolCalls?.find((c) => c.id === id);
    if (call) {
      const json = JSON.stringify(call.args ?? {});
      return json.length > 200 ? `${json.slice(0, 200)}…` : json;
    }
  }
  return '';
}

/** The line that stands in for a lookup result taken out to save room. */
export function shortenedNote(name, args) {
  return `[Shortened to save room: the result of this earlier lookup (${name}${args ? ` ${args}` : ''}) is no longer in the conversation. Run the lookup again if you still need it.]`;
}

/** Text cut to `max` characters, saying so. */
function cutTo(text, max) {
  return `${text.slice(0, max)}\n[Cut to fit the model: only the first ${max} of ${text.length} characters are here. Look up a narrower part if you need more.]`;
}

/**
 * Bring `messages` (changed in place) within `budget` characters: the
 * oldest lookup results become one line each, until the size is at most
 * TRIM_TO of the budget. Nothing happens while the conversation fits.
 * Never the user's or the model's messages, never the latest round (the
 * last turn that called tools, and its results). `hard` (the service
 * refused the request as too long): down to the budget itself, and when
 * the older results aren't enough, the results of the latest round are cut
 * too. Returns how many results were shortened.
 */
export function fitConversation(messages, budget, { hard = false } = {}) {
  let size = conversationSize(messages);
  if (size <= budget) return 0;
  const target = hard ? budget : Math.floor(budget * TRIM_TO);
  let latest = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant' && messages[i].toolCalls?.length) { latest = i; break; }
  }
  let changed = 0;
  for (let i = 0; i < latest && size > target; i++) {
    const m = messages[i];
    if (m.role !== 'tool' || m.shortened) continue;
    const before = messageSize(m);
    if (before <= KEEP_BELOW) continue;
    const note = shortenedNote(m.name, argsOf(messages, i));
    messages[i] = { ...m, content: note, shortened: true };
    size -= before - note.length;
    changed += 1;
  }
  if (!hard || size <= target || latest < 0) return changed;
  // Still too long for the service: the latest results share what is left.
  const late = [];
  for (let i = latest + 1; i < messages.length; i++) if (messages[i].role === 'tool') late.push(i);
  const lateSize = late.reduce((sum, i) => sum + messageSize(messages[i]), 0);
  const share = Math.max(MIN_KEPT, Math.floor((target - (size - lateSize)) / Math.max(1, late.length)));
  for (const i of late) {
    const m = messages[i];
    const parts = contentParts(m.content);
    const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
    const images = parts.some((p) => p.type === 'image');
    // Images go first: their text says what they were.
    if (!images && text.length <= share) continue;
    messages[i] = { ...m, content: text.length > share ? cutTo(text, share) : `${text}\n[The images of this result were left out to fit the model.]`, shortened: true };
    changed += 1;
  }
  return changed;
}

const learned = new Map();
const keyOf = (endpoint) => `${endpoint?.baseUrl ?? ''}|${endpoint?.model ?? ''}`;

/** The budget for a service and model: smaller than CONVERSATION_BUDGET once it refused a request as too long. */
export function budgetFor(endpoint) {
  return learned.get(keyOf(endpoint)) ?? CONVERSATION_BUDGET;
}

/** Remember that this service and model took no more than `budget` characters (until the page reloads). */
export function rememberBudget(endpoint, budget) {
  learned.set(keyOf(endpoint), Math.min(budgetFor(endpoint), Math.max(MIN_KEPT, Math.floor(budget))));
}

/** Forget what was learned (tests). */
export function forgetBudgets() {
  learned.clear();
}
