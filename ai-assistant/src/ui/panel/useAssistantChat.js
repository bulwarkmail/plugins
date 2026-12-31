// The assistant panel's state and what it does: loading the service and the
// saved transcript, sending quick actions and typed requests, the lookups
// and actions of an answer, applying proposals. The parts of the panel only
// render what this hook returns.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApi } from '../common.jsx';
import { actionLabel } from './ActionsMenu.jsx';
import { useAreas } from './areas/index.js';
import { useKeyHelp } from './useKeyHelp.js';
import { emailForPrompt } from '../Reader.jsx';
import { keepEdges, sameText, subjectOf } from '../../lib/draft.js';
import { PREFS_KEY, ensureConsent, loadSetup, savePrefs } from '../../lib/assistant.js';
import { composerChatSystem, readerChatSystem, buildPrompt, contextSuffix, passageBlock, MAX_INPUT_CHARS } from '../../lib/prompts.js';
import { loadPerson } from '../../lib/person.js';
import { clock, userZone } from '../../lib/clock.js';
import { historyMessages, runChat } from '../../lib/chat.js';
import { runTool, toolsFor } from '../../lib/tools.js';
import { MAX_AUTO_ACTIONS, actionToolsFor, describeAction, effectiveActionMode, isActionTool, performAction, undoAction } from '../../lib/actions.js';
import { streamCompletion } from '../../lib/client.js';
import { AiError } from '../../lib/errors.js';
import { defaultTarget, languageOptions } from '../../lib/languages.js';
import { diffSuggestions } from '../../lib/grammar.js';
import { checkText, showUnderlines } from '../../lib/underlines.js';
import { READER_CHAT_KEY, chatKey, composerContextKey, pendingKey } from '../../lib/background.js';
import { viewOf } from '../../lib/areas/everywhere.js';
import { newRound } from '../../lib/areas/context.js';
import { areaAllowed, toolRounds } from '../../lib/config.js';
import { archiveRunning, openRunning, saveQuestion, saveRunning, withForeign } from '../../lib/chat-history.js';
import { mailSeen, takeSpam } from '../../lib/spam.js';
import { shownAccount } from '../../lib/accounts.js';
import {
  MAX_TURNS, PENDING_TTL_MS, appLabels, storedTurns, contextKey, effectiveSource, lastTopic, loadTurns, sourceFor, taskForAction, topicSubject, uid,
} from './model.js';

/** Scopes that are part of the text; a quick action on them says so in its bubble. */
const PART_SCOPES = new Set(['selection', 'passage']);

export function useAssistantChat(props) {
  const api = useApi(props);
  const t = api.i18n.t;
  const locale = api.i18n.getLocale?.() ?? 'en';
  const mode = props.composerId ? 'composer' : 'reader';
  // Next to Calendar, Contacts, Files or Settings (app-side-panel): the
  // reader's chat with no message open, which it shares.
  const view = mode === 'reader' ? viewOf(props) : null;
  const id = mode === 'composer' ? props.composerId : props.email?.id;
  const email = props.email ?? null;
  const selection = props.selection ?? null;
  // The composer keeps a chat per draft; the reader one conversation across
  // the messages the user opens.
  const key = mode === 'composer' ? (id ? chatKey(mode, id) : null) : READER_CHAT_KEY;

  const [setup, setSetup] = useState(null);
  const [prefs, setPrefs] = useState({});
  const [person, setPerson] = useState(null);
  const [turns, setTurns] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [body, setBody] = useState('');
  const [context, setContext] = useState(null);
  const [input, setInput] = useState('');
  const [consent, setConsent] = useState(null);
  const [target, setTarget] = useState(defaultTarget(locale));
  // The language picker of Translate: null, or { text } (text: what the right-click handed over).
  const [translating, setTranslating] = useState(null);
  const languages = useMemo(() => languageOptions(locale), [locale]);
  const inputRef = useRef(null);
  const controller = useRef(null);
  // The panel went away or shows another account: its answer stops and nothing more is asked.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; controller.current?.abort(); };
  }, []);
  // Grammar checks shown as underlines: turn id → the host's text and the checked text.
  const underlineRequests = useRef(new Map());
  // The turns as they came from storage: until they change there is nothing to save.
  const loadedTurns = useRef(null);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  // The setup as of the latest load (applySetup), for a request sent before React has rendered with it.
  const setupRef = useRef(setup);
  setupRef.current = setup;
  const applySetupRef = useRef(null);

  // Contexts the user took out with the chip's x, until another message or
  // another selection brings a new one.
  const [removed, setRemoved] = useState(() => new Set());
  const owner = mode === 'composer' ? props.composerId : email?.id;
  const source = useMemo(() => effectiveSource(mode, { selection, body, email }, removed, owner), [mode, selection, body, email, removed, owner]);
  // The message as far as the model may see it.
  const contextEmail = source.scope === 'none' ? null : email;
  const removeContext = useCallback(() => {
    setRemoved((prev) => new Set(prev).add(contextKey(mode, source, owner)));
  }, [mode, source, owner]);
  const restoreContext = useCallback(() => setRemoved(new Set()), []);
  const running = turns.some((turn) => turn.status === 'running');
  const lookups = prefs.lookups !== false;
  const actionMode = effectiveActionMode(setup?.config ?? {}, prefs);

  // What the 2.2 areas add (chips, prompt, lookups' context, menus, ...).
  // They reach the chat's functions through `bridge` once those exist.
  const bridge = useRef({});
  // Editing the last message (chat tools): the id of the user turn whose exchange the next send replaces.
  const [editing, setEditing] = useState(null);
  const cancelEdit = useCallback(() => { setEditing(null); setInput(''); }, []);
  const areas = useAreas({ api, t, mode, email, source, turns, setTurns, key, setup, prefs, person, locale, setInput, inputRef, bridge, props, editing, cancelEdit }, props);
  const areasRef = useRef(areas);
  areasRef.current = areas;
  // An answer runs, or an area gathers the data for its request.
  const busy = running || areas.busy;
  // Actions waiting for the user's OK: step id → answer(ok).
  const approvals = useRef(new Map());

  // ─── Loading: the service, the user's choices, the saved transcript ───
  /** The draft's text as it is now, or null when it can't be read (the composer is gone). */
  const refreshBody = useCallback(async () => {
    if (mode !== 'composer' || !props.composerId) return null;
    try {
      const text = (await api.composer.getBody(props.composerId))?.text ?? '';
      setBody(text);
      return text;
    } catch {
      return null;
    }
  }, [api, mode, props.composerId]);
  /** What a request works on: the draft is read anew, since the panel doesn't hear the user type. */
  const currentSource = useCallback(async () => {
    if (mode !== 'composer' || source.scope === 'selection') return source;
    const text = await refreshBody();
    return text === null ? source : sourceFor(mode, { selection: null, body: text });
  }, [mode, source, refreshBody]);

  useEffect(() => {
    let live = true;
    // Another message or composer: nothing of the old chat is shown or saved
    // under the new key while its own transcript loads.
    setLoaded(false);
    setTurns([]);
    setContext(null);
    void (async () => {
      const setupLoad = loadSetup(api).catch(() => ({ endpoint: null, prefs: {} }));
      const [next, saved, ctx, who] = await Promise.all([
        setupLoad,
        // The reader's chat moves into the history after 8 hours without use (chat tools).
        key ? (mode === 'reader' ? setupLoad.then((s) => openRunning(api, key, { allowed: areaAllowed(s.config ?? {}, 'chat') })).catch(() => false) : Promise.resolve()).then(() => loadTurns(api, key)) : [],
        mode === 'composer' && id ? api.storage.get(composerContextKey(id)).catch(() => null) : null,
        loadPerson(api, locale).catch(() => null),
      ]);
      if (!live) return;
      setSetup(next);
      setPerson(who);
      setPrefs(next.prefs ?? {});
      setTarget(defaultTarget(locale, next.prefs?.translateTo));
      loadedTurns.current = saved;
      setTurns(saved);
      if (ctx && typeof ctx === 'object') setContext(ctx);
      setLoaded(true);
    })();
    void refreshBody();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // The panel may be there before the background part has written down what the composer is about.
  useEffect(() => {
    if (mode !== 'composer' || !id) return undefined;
    const off = api.storage.onChange?.(composerContextKey(id), ({ value, removed }) => { if (!removed && value && typeof value === 'object') setContext(value); });
    return () => off?.();
  }, [api, mode, id]);

  // The message the user wrote changes while they type; look again when
  // they pick text or come back to the panel.
  useEffect(() => { void refreshBody(); }, [refreshBody, selection?.text, props.focusRequest]);
  useEffect(() => {
    if (mode !== 'composer') return undefined;
    const onFocus = () => { void refreshBody(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [mode, refreshBody]);

  // Save the transcript as it changes: a question right when it is asked and
  // its answer right when it is there, because the panel goes when the user
  // changes the view. Not while an answer streams, and not when the panel
  // goes: the storage can be another account's by then. When the plugin's
  // storage is full the user hears it once, not on every turn.
  const storageWarned = useRef(false);
  const save = useCallback((list) => {
    const kept = storedTurns(list, mode);
    const saving = mode !== 'reader' ? api.storage.set(key, { turns: kept, at: Date.now() })
      // The reader's chat may be open in two frames: keep the turns the other one added.
      : list.some((turn) => turn.status === 'running') ? saveQuestion(api, key, kept) : saveRunning(api, key, kept);
    void Promise.resolve(saving).then(
      (merged) => {
        storageWarned.current = false;
        if (merged?.foreign?.length || merged?.dropped?.size) setTurns((prev) => (prev.some((x) => x.status === 'running') ? prev : withForeign(prev, merged)));
      },
      (err) => {
        api.log?.warn?.('could not save the chat', err?.message ?? err);
        if (storageWarned.current) return;
        storageWarned.current = true;
        api.toast?.error?.(t('panel.storage_full'));
      },
    );
  }, [api, key, mode, t]);
  // The answer that runs, once its question is saved.
  const asked = useRef(null);
  useEffect(() => {
    if (!loaded || !key || turns === loadedTurns.current) return undefined;
    const answer = turns.find((turn) => turn.status === 'running')?.id ?? null;
    if (answer && answer === asked.current) return undefined;
    const atOnce = answer !== asked.current;
    asked.current = answer;
    if (atOnce) {
      save(turns);
      return undefined;
    }
    const timer = setTimeout(() => save(turns), 300);
    return () => clearTimeout(timer);
  }, [key, turns, loaded, save]);

  // ─── The transcript ───
  const patchTurn = useCallback((turnId, patch) => {
    setTurns((prev) => prev.map((turn) => (turn.id === turnId ? { ...turn, ...(typeof patch === 'function' ? patch(turn) : patch) } : turn)));
  }, []);

  const stop = useCallback(() => {
    controller.current?.abort();
    for (const cancel of areasRef.current.cancel) cancel();
    consent?.answer(false);
  }, [consent]);

  const patchStep = useCallback((turnId, stepId, patch) => {
    patchTurn(turnId, (cur) => ({ steps: (cur.steps ?? []).map((s) => (s.id === stepId ? { ...s, ...(typeof patch === 'function' ? patch(s) : patch) } : s)) }));
  }, [patchTurn]);

  /** The user's answer to an action waiting for it. */
  const answerAction = useCallback((stepId, ok) => {
    const answer = approvals.current.get(stepId);
    if (!answer) return;
    approvals.current.delete(stepId);
    answer(ok);
  }, []);

  const undoStep = useCallback(async (turnId, step) => {
    try {
      await undoAction(api, step.action?.undo);
      patchStep(turnId, step.id, (s) => ({ action: { ...s.action, state: 'undone', undo: null } }));
    } catch (err) {
      api.toast.error(t('action.undo_failed'));
      api.log?.warn?.('undo failed', err?.message ?? err);
    }
  }, [api, patchStep, t]);

  // The notice names what this panel may send: lookups and actions only when they are on.
  const askConsent = useCallback((endpoint) => new Promise((resolve) => {
    setConsent({ endpoint, scope: { lookups, actions: actionMode !== 'off', parts: areasRef.current.privacyParts }, answer: (ok) => { setConsent(null); resolve(ok); } });
  }), [lookups, actionMode]);

  /** Who the user is and their standing instructions, for this request. */
  const extraContext = useCallback(() => {
    const base = contextSuffix({
      person,
      instructions: { admin: setup?.config?.instructions, user: prefs.instructions },
      place: { panel: mode, labels: appLabels(t) },
    });
    const blocks = areasRef.current.promptBlocks;
    return blocks.length ? `${base}\n\n${blocks.join('\n\n')}` : base;
  }, [person, setup, prefs, mode, t]);

  /**
   * One exchange: a quick action (a task of prompts.js) or a typed request
   * (the chat). `label` is what the user turn shows; `sent` what the chat
   * sends when it differs. `typed`: the label is what the user typed in the
   * input (not a quick action, a saved prompt or a card's text).
   */
  const send = useCallback(async ({ label, sent, typed, task, input: taskInput, show, scope, src, finish, data, again, mail }) => {
    // As of the latest load: retry() reads the setup fresh and asks again before React has rendered with it.
    const using = setupRef.current ?? setup;
    const endpoint = using?.endpoint;
    if (!endpoint || gone.current) return;
    // Any other request ends an edit (submit() used it already).
    setEditing(null);
    controller.current?.abort();
    for (const cancel of areasRef.current.cancel) cancel();
    const abort = new AbortController();
    controller.current = abort;
    const previous = turnsRef.current;
    // In the reader the conversation runs on while the user opens other
    // messages: a line in the transcript names the message a question is
    // about when it is not the one before, and the model hears of it.
    const emailId = mode === 'reader' ? (contextEmail?.id ?? null) : undefined;
    const topic = mode === 'reader' ? lastTopic(previous) : null;
    const switched = mode === 'reader' && contextEmail && previous.length > 0 && topic !== contextEmail.id;
    // The user took the message out: the line says so, instead of leaving "Now about" standing.
    const left = mode === 'reader' && !contextEmail && !!topic;
    const marker = switched
      ? [{ id: uid(), role: 'context', at: Date.now(), emailId: contextEmail.id, subject: contextEmail.subject ?? '' }]
      : left ? [{ id: uid(), role: 'context', at: Date.now(), emailId: null, left: true, subject: topicSubject(previous, topic) }] : [];
    const note = switched
      ? `(Now about another message: "${contextEmail.subject ?? ''}" from ${contextEmail.from?.[0]?.name || contextEmail.from?.[0]?.email || 'unknown'}.)\n`
      : left ? '(The user took the message out of the conversation: this is not about it.)\n' : '';
    const at = Date.now();
    const userTurn = {
      id: uid(), role: 'user', at, content: note + (sent ?? label), label,
      ...(typed === true ? { typed: true } : {}),
      // `again`: how to ask this again, for a request whose data is not in the transcript (Catch me up).
      ...(again ? { again } : {}),
      ...(emailId !== undefined ? { emailId } : {}),
      ...(mode === 'reader' && contextEmail ? { subject: contextEmail.subject ?? '' } : {}),
    };
    // A reader answer replies to the message it was about; replyTo null: there
    // was none (or the user took it out), so a draft opens as a new message.
    const replyTo = mode === 'reader' ? (contextEmail ? { id: contextEmail.id, subject: contextEmail.subject ?? '' } : null) : undefined;
    const turn = { id: uid(), role: 'assistant', at, content: '', status: 'running', task: task ?? 'chat', show: show ?? 'chat', scope, source: src ?? '', steps: [], ...(task ? { input: taskInput ?? {} } : {}), ...(replyTo !== undefined ? { replyTo } : {}) };
    setTurns([...previous, ...marker, userTurn, turn]);
    // Ids repeat across accounts, so the answer keeps its message's account too (null: the user's own).
    if (replyTo) {
      void shownAccount(api, contextEmail).then((accountId) => {
        if (accountId !== undefined) patchTurn(turn.id, (cur) => ({ replyTo: { ...cur.replyTo, accountId } }));
      });
    }
    try {
      // A draft too long to go whole would come back without its end, and replace the draft.
      if (mode === 'composer' && task && String(taskInput?.text ?? '').length > MAX_INPUT_CHARS) throw new AiError('too_long');
      if (!(await ensureConsent(api, endpoint, askConsent))) throw new AiError('declined');
      if (abort.signal.aborted) throw new AiError('cancelled');
      const onText = (full) => patchTurn(turn.id, { content: full });
      let text;
      // The spam an overview left out, for the line under the answer (lib/spam.js).
      let spam = null;
      // Set when the answer had to stop looking things up (the round limit).
      let limited;
      // Set when the answer ended at the length limit, before it was finished.
      let cut = false;
      // `data`: what this one request carries as data in its system prompt
      // (Catch me up's mail and events), kept out of the transcript.
      // What the areas read for this one question of the chat (the mailbox overview): read now, and
      // the same text in every round of the answer.
      const prepared = task ? [] : (await Promise.all(areasRef.current.prepare.map((read) => Promise.resolve().then(read).catch(() => '')))).filter(Boolean);
      // The draft's subject as it is now.
      const subject = mode === 'composer' && !task ? await subjectOf(api, props.composerId) : '';
      if (abort.signal.aborted) throw new AiError('cancelled');
      const extra = [extraContext(), ...prepared, ...(data ? [data] : [])].join('\n\n');
      const now = clock(userZone(api, person?.timeZone));
      if (task) {
        const prompt = buildPrompt(task, { language: locale, extra, ...taskInput, ...(task === 'actions' ? { now } : {}) });
        text = await streamCompletion(api, endpoint, prompt, { onText, signal: abort.signal, onTruncated: () => { cut = true; } });
      } else {
        // What the user typed in this chat, and nothing else: an action can
        // tell an address the user gave from one the model took from a
        // message. The lines the panel adds (the subject and sender of the
        // message a question is about, a highlighted passage), quick actions,
        // saved prompts and cards' texts never count.
        const userText = [...previous, userTurn].filter((x) => x.role === 'user' && x.typed === true).map((x) => x.label ?? '').join(' ');
        const ctx = { ...areasRef.current.toolsCtx, userText, inReplyToId: mode === 'composer' ? context?.inReplyToId : undefined, lookups, actions: actionMode, mode, openEmailId: mode === 'reader' ? contextEmail?.id : undefined, openEmailAccountId: mode === 'reader' ? contextEmail?.accountId : undefined, settingsName: t('app.nav.settings'), zone: now.zone, config: using?.config ?? {}, prefs,
          // What the user typed and who takes part in the open message: the
          // recipients they chose (draft_email, create_contact). A Reply-To
          // counts only as the sender or a recipient: a reply would go there
          // without the user having seen it.
          userTyped: userText,
          participants: mode === 'reader' && contextEmail ? ['from', 'to', 'cc'].flatMap((k) => (contextEmail[k] ?? []).map((p) => p?.email).filter(Boolean)) : [],
          // The same people with the names the message shows for them (create_contact).
          people: mode === 'reader' && contextEmail ? ['from', 'to', 'cc'].flatMap((k) => (contextEmail[k] ?? []).filter((p) => p?.email).map((p) => ({ email: p.email, name: p.name ?? '' }))) : [] };
        // This answer's lookups by name; the mail a request carries as data (Catch me up) counts as one.
        ctx.lookedUp = data ? ['catch_me_up'] : [];
        const tools = [...toolsFor(ctx), ...actionToolsFor(ctx)];
        let autoActions = 0;
        let round = 0;
        // Lookups run straight away; an action is shown first, then waits for
        // the user's OK (ask-first mode, or past the automatic limit) or runs.
        const callTool = async (name, args, call) => {
          // Once the service refused images, lookups hand over names only.
          if (call?.imagesRefused) ctx.imagesRefused = true;
          // Each round of lookups reads within a full budget again (the conversation has its own, lib/budget.js).
          if (Number.isInteger(call?.round) && call.round !== round) { round = call.round; newRound(ctx); }
          // Which lookups this answer made: an action on tasks asks first after one that read other people's words.
          if (!isActionTool(name)) { ctx.lookedUp.push(name); return runTool(api, name, args, ctx); }
          const { summary, plan, alwaysAsk } = await describeAction(api, name, args, ctx);
          // Some actions always ask first, whatever the user's mode.
          const ask = alwaysAsk === true || actionMode === 'manual' || autoActions >= MAX_AUTO_ACTIONS;
          patchStep(turn.id, call.id, { action: { summary, state: ask ? 'waiting' : 'running' } });
          if (ask) {
            const ok = await new Promise((resolve) => {
              approvals.current.set(call.id, resolve);
              abort.signal.addEventListener('abort', () => { approvals.current.delete(call.id); resolve(false); }, { once: true });
            });
            if (!ok) return { text: 'The user did not allow this action; it was not done.', action: { summary, state: 'skipped' } };
            patchStep(turn.id, call.id, (st) => ({ action: { ...st.action, state: 'running' } }));
          } else {
            autoActions++;
          }
          try {
            const done = await performAction(api, plan);
            return { text: done.text, action: { summary, state: 'done', undo: done.undo ?? null }, ...(done.widget ? { widget: done.widget } : {}) };
          } catch (err) {
            patchStep(turn.id, call.id, (st) => ({ action: { ...st.action, state: 'failed' } }));
            throw err;
          }
        };
        const system = mode === 'composer'
          ? composerChatSystem({ language: locale, now, subject, mode: context?.mode, originalSubject: context?.originalSubject, scope, text: src, hasTools: tools.length > 0, actions: actionMode, extra })
          : readerChatSystem({ language: locale, now, email: contextEmail ? emailForPrompt(contextEmail, now.zone) : null, emailId: contextEmail?.id, selection: scope === 'passage' ? src : '', hasTools: tools.length > 0, actions: actionMode, extra });
        const messages = [...historyMessages(previous), { role: 'user', content: userTurn.content }];
        const out = await runChat(api, endpoint, {
          // Images only for a model that can see them (the context area says so).
          system, messages, tools, runTool: callTool, images: ctx.images === true,
          // The conversation's id (its first turn's) for the admin's {{CHAT_ID}} header.
          session: previous[0]?.id ?? userTurn.id,
          maxRounds: toolRounds(setup?.config ?? {}),
          // Lookups of one round run together; actions keep their order and their cards.
          sequential: isActionTool,
        }, {
          onText,
          onStep: (step) => patchTurn(turn.id, (cur) => ({ steps: cur.steps.some((s) => s.id === step.id) ? cur.steps.map((s) => (s.id === step.id ? { ...s, ...step } : s)) : [...cur.steps, step] })),
          signal: abort.signal,
        });
        limited = out.limited;
        cut = out.truncated === true;
        // Only mail this answer was given counts: `mail` (Catch me up's data) and what its lookups listed or read.
        ({ text, spam } = takeSpam(out.text, [...(mail?.given ?? []), ...mailSeen(ctx)], { held: mail?.held }));
      }
      // A check that was cut off has no suggestions: the missing rest would look like a deletion.
      if (task === 'grammar' && !cut) {
        const corrected = keepEdges(src, text) || src;
        const review = { segments: diffSuggestions(src, corrected), states: {} };
        patchTurn(turn.id, { content: text, status: 'done', review });
        // The suggestions as underlines in the message too (Bulwark 1.20+,
        // where proofreading is on).
        if (mode === 'composer' && props.composerId) {
          const request = await checkText(api, props.composerId);
          if (request) {
            underlineRequests.current.set(turn.id, { request, source: src });
            void showUnderlines(api, props.composerId, request, src, review, t('grammar.underline'));
          }
        }
      } else {
        // `finish`: what a request adds under the answer (Catch me up's cards).
        patchTurn(turn.id, { content: finish ? finish(text, spam) : text, status: 'done', ...(limited ? { limited } : {}), ...(cut ? { cut } : {}), ...(spam ? { spam } : {}) });
      }
    } catch (err) {
      const error = err instanceof AiError ? err : new AiError('unreachable', { detail: err?.message });
      if (!(err instanceof AiError) || error.detail) api.log?.warn?.(`${task ?? 'chat'} failed`, err?.message ?? err);
      if (error.code === 'declined') {
        setTurns((prev) => prev.filter((x) => x.id !== turn.id && x.id !== userTurn.id));
      } else if (error.code === 'cancelled') {
        patchTurn(turn.id, (cur) => ({ status: 'stopped', content: error.partial || cur.content }));
      } else {
        patchTurn(turn.id, (cur) => ({ status: 'error', content: error.partial || cur.content, error: { code: error.code, detail: error.detail, retryAfter: error.retryAfter, own: endpoint.own === true } }));
      }
    } finally {
      if (controller.current === abort) controller.current = null;
    }
  }, [api, setup, askConsent, patchTurn, locale, mode, context, lookups, contextEmail, extraContext, person, t, props.composerId]);

  /** A quick action on the current source (or on `text` from a right-click). */
  const quick = useCallback(async (action, { text, targetTag } = {}) => {
    const src = text ? { scope: mode === 'composer' ? 'selection' : 'passage', text } : await currentSource();
    // The draft was emptied meanwhile: there is nothing to work on.
    if (src.scope === 'empty') return;
    // The bubble names the action; the scope only when it is part of the text.
    const named = (name) => (PART_SCOPES.has(src.scope) ? `${name} · ${t(`panel.scope.${src.scope}`)}` : name);
    if (action === 'reply') {
      void send({
        label: named(t('panel.quick.reply')),
        sent: src.scope === 'passage' ? `Draft a reply to this email that answers the passage I highlighted:\n${passageBlock(src.text)}` : 'Draft a reply to this email.',
        scope: src.scope, src: src.text,
      });
      return;
    }
    const { task, input: taskInput, show } = taskForAction(mode, action, src, { target: targetTag ?? target, email, now: clock(userZone(api, person?.timeZone)) });
    const name = action === 'translate'
      ? t('panel.translate_to', { language: languages.find((l) => l.tag === (targetTag ?? target))?.label ?? (targetTag ?? target) })
      : actionLabel(t, mode, action);
    if (action !== 'translate' && mode === 'composer') void savePrefs(api, { lastAction: action });
    void send({ label: named(name), task, input: taskInput, show, scope: src.scope, src: src.text });
  }, [api, mode, currentSource, target, email, languages, send, person, t]);

  /**
   * For a request whose data was not in its text (Catch me up puts the mail
   * and events into that one request's system prompt): the area's way to ask
   * it again with the data read anew, as { run({ text }) }; { run: null }
   * when the area is off by now; null for every other request.
   */
  const askAgain = useCallback((userTurn) => {
    const entry = areasRef.current.again.find((a) => a.id === userTurn?.again?.id || a.matches?.(userTurn));
    if (entry) return { run: (opts) => { void entry.run(userTurn.again ?? {}, opts); } };
    return userTurn?.again ? { run: null } : null;
  }, []);

  /** The typed request. While the user edits their last message, it replaces that exchange. */
  const submit = useCallback(async () => {
    const text = input.trim();
    if (!text || busy || !setup?.endpoint) return;
    setInput('');
    if (editing) {
      setEditing(null);
      const list = turnsRef.current;
      const i = list.findIndex((x) => x.id === editing);
      // Only while it is still the last request: otherwise this is a new one.
      const lastUser = list.reduce((last, x, j) => (x.role === 'user' ? j : last), -1);
      if (i >= 0 && i === lastUser) {
        // The "now about another message" line before it goes too; send() adds it again when it still fits.
        const from = i > 0 && list[i - 1].role === 'context' ? i - 1 : i;
        turnsRef.current = list.slice(0, from);
        setTurns(turnsRef.current);
        // A request that carried data outside its text gets that data again, with the new wording.
        const redo = askAgain(list[i]);
        if (redo?.run) {
          redo.run({ text: text === (list[i].label ?? '') ? undefined : text });
          return;
        }
      }
    }
    const src = await currentSource();
    void send({ label: text, typed: true, scope: src.scope, src: src.text });
  }, [input, busy, setup, send, currentSource, editing, askAgain]);

  // Edit and Answer again (chat tools): the last typed request and the last
  // answer, while nothing runs. Not after an answer that did something (or
  // waits to): asking again would do it a second time.
  const chatTools = areaAllowed(setup?.config ?? {}, 'chat');
  const openId = mode === 'reader' ? (contextEmail?.id ?? null) : undefined;
  const editable = useMemo(() => {
    if (!chatTools || running) return {};
    const lastAnswer = [...turns].reverse().find((x) => x.role === 'assistant');
    if (!lastAnswer) return {};
    if ((lastAnswer.steps ?? []).some((s) => s.action && ['done', 'waiting', 'running'].includes(s.action.state))) return {};
    // Nor after one whose to-dos the user added to their tasks: a new answer would offer them again.
    if (Object.values(lastAnswer.todo ?? {}).some((part) => Object.keys(part ?? {}).length > 0)) return {};
    // Nor after the user moved its spam: a new answer would lose the Undo.
    if (lastAnswer.spam?.moved) return {};
    const i = turns.indexOf(lastAnswer);
    const ask = i > 0 && turns[i - 1].role === 'user' ? turns[i - 1] : null;
    // In the reader, Answer again only while the message the answer was about is the one open.
    const sameMessage = openId === undefined || lastAnswer.replyTo === undefined || (lastAnswer.replyTo?.id ?? null) === openId;
    return {
      answerId: (lastAnswer.status === 'done' || lastAnswer.status === 'stopped') && sameMessage ? lastAnswer.id : undefined,
      // Only typed requests: a quick action's bubble is its name, not something to edit.
      userId: ask && (lastAnswer.task ?? 'chat') === 'chat' ? ask.id : undefined,
    };
  }, [chatTools, running, turns, openId]);

  /** Put the last request back into the input; sending it replaces that exchange. */
  const edit = useCallback((turn) => {
    setEditing(turn.id);
    setInput(turn.label ?? turn.content ?? '');
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  // ─── Requests from the toolbar button and the right-click menu ───
  // The input takes the focus when the panel is asked for (a new
  // focusRequest) or a request waits; opening another message leaves the
  // focus where the user is (the list, the message).
  // A panel that opens on request starts with a focusRequest above 0: it
  // takes the focus once its input is there (not while the chat loads).
  // Started anew by an account switch it leaves the focus alone.
  const lastFocusRequest = useRef(props.focusRequest > 0 && !props.switched ? -1 : props.focusRequest);
  useEffect(() => {
    if (!loaded) return;
    const asked = props.focusRequest !== lastFocusRequest.current;
    lastFocusRequest.current = props.focusRequest;
    if (asked) inputRef.current?.focus();
  }, [props.focusRequest, loaded]);
  // A request from the background (a right-click entry, the phone's reader
  // notice): waiting in storage when the panel opens, or arriving while it
  // is open (storage.onChange). Each request runs once.
  const handled = useRef(0);
  const quickRef = useRef(null);
  useEffect(() => {
    if (!loaded || !id) return undefined;
    let live = true;
    const pkey = pendingKey(mode, id);
    const take = (pending) => {
      if (!live || !pending || typeof pending !== 'object' || !pending.at || pending.at === handled.current) return;
      handled.current = pending.at;
      void Promise.resolve().then(() => api.storage.remove(pkey)).catch(() => {});
      if (Date.now() - pending.at > PENDING_TTL_MS) return;
      if (pending.action === 'ask' || !pending.action) {
        inputRef.current?.focus();
        return;
      }
      // "Translate…" asks for the language first.
      if (pending.action === 'translate') {
        setTranslating({ text: pending.text || undefined });
        return;
      }
      quickRef.current?.(pending.action, pending.text ? { text: pending.text } : {});
    };
    void Promise.resolve().then(() => api.storage.get(pkey)).then(take, () => {});
    const off = api.storage.onChange?.(pkey, ({ value, removed }) => { if (!removed) take(value); });
    if (mode === 'composer' && !props.switched) inputRef.current?.focus();
    return () => { live = false; off?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, id, props.focusRequest]);

  // The setup as it changes: the administrator's settings, the user's
  // choices (another frame or browser, a key connected in Settings).
  useEffect(() => {
    let live = true;
    const reload = () => { void loadSetup(api).then((next) => { if (live) applySetupRef.current?.(next); }, () => {}); };
    const offConfig = api.config?.onChange?.(reload);
    const offPrefs = api.storage.onChange?.(PREFS_KEY, reload);
    return () => { live = false; offConfig?.(); offPrefs?.(); };
  }, [api]);

  /**
   * Reply to the message an answer was about, with `text`. The host only
   * replies to the message open in the reader, so another one is opened first.
   */
  const replyFor = useCallback(async (turn, text) => {
    // Answers saved before replyTo was kept reply to the open message.
    const target = turn.replyTo !== undefined ? turn.replyTo?.id : email?.id;
    if (!target) throw new Error('no message to reply to');
    const accountId = turn.replyTo?.accountId;
    let isOpen = target === email?.id;
    if (isOpen && accountId !== undefined) {
      const shown = await shownAccount(api, email);
      isOpen = shown === undefined || shown === accountId;
    }
    if (isOpen || typeof api.ui?.openEmail !== 'function') return api.compose.reply(target, { text });
    await api.ui.openEmail({ id: target, ...(accountId ? { accountId } : {}) });
    // The reader needs a moment to show it.
    for (let i = 0; ; i += 1) {
      try {
        return await api.compose.reply(target, { text });
      } catch (err) {
        if (i >= 15) throw err;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  }, [api, email]);

  // ─── Applying a proposal ───
  /** The draft's text now; throws when it can't be read, so that nothing goes over text nobody compared. */
  const readDraft = useCallback(async () => {
    const text = await refreshBody();
    if (text === null) throw new Error('the message could not be read');
    return text;
  }, [refreshBody]);
  /** Whether the text an answer worked on is still what a replacement would go over. */
  const stillThere = useCallback(async (turn) => {
    if (turn.scope !== 'selection' && turn.scope !== 'body') return true;
    const now = turn.scope === 'selection' ? (await api.composer.getSelection(props.composerId))?.text : await readDraft();
    return typeof now !== 'string' || sameText(now, turn.source);
  }, [api, props.composerId, readDraft]);

  const apply = useCallback(async (turn, how, text, headers = {}) => {
    patchTurn(turn.id, { applying: how, applyFailed: false, textChanged: false });
    try {
      if (mode === 'composer' && how === 'replace' && !(await stillThere(turn))) {
        patchTurn(turn.id, { applying: null, textChanged: true });
        return;
      }
      let ok;
      let done = how;
      if (how === 'new') {
        const opened = await api.compose.open({ to: headers.to ?? [], subject: headers.subject ?? '', body: text.trim() });
        ok = opened !== false;
      } else if (mode === 'reader') {
        ok = await replyFor(turn, text.trim());
      } else if (how === 'below') {
        ok = await api.composer.replaceSelection(props.composerId, { text: text.trim() }, { below: true });
      } else if (how === 'cursor') {
        ok = await api.composer.replaceSelection(props.composerId, { text: text.trim() });
      } else if (turn.scope === 'selection') {
        ok = await api.composer.replaceSelection(props.composerId, { text });
      } else if (turn.scope === 'empty' && (await readDraft()).trim()) {
        // Written for an empty message that has text by now: that stays, and what is highlighted in it too.
        const selected = (await api.composer.getSelection(props.composerId))?.empty === false;
        ok = await api.composer.replaceSelection(props.composerId, { text: text.trim() }, ...(selected ? [{ below: true }] : []));
        done = 'cursor';
      } else {
        ok = await api.composer.replaceBody(props.composerId, { text: text.trim() });
      }
      if (ok === false) throw new Error('refused');
      patchTurn(turn.id, { applying: null, applied: done });
      void refreshBody();
    } catch (err) {
      api.log?.warn?.('could not change the message', err?.message ?? err);
      patchTurn(turn.id, { applying: null, applyFailed: true });
    }
  }, [api, mode, props.composerId, patchTurn, refreshBody, readDraft, replyFor, stillThere]);

  /** A widget's request: into the chat, on the current text. */
  const sendText = useCallback(async (text) => {
    const value = String(text ?? '').trim();
    if (!value || busy || !setup?.endpoint) return;
    const src = await currentSource();
    void send({ label: value, scope: src.scope, src: src.text });
  }, [busy, setup, send, currentSource]);

  /** A widget's text into the message, where the cursor is. */
  const insertText = useCallback(async (text) => {
    if (mode !== 'composer') return;
    try {
      const ok = await api.composer.replaceSelection(props.composerId, { text: String(text ?? '') });
      if (ok === false) throw new Error('refused');
      void refreshBody();
    } catch (err) {
      api.log?.warn?.('could not insert', err?.message ?? err);
      api.toast.error(t('assistant.apply_failed'));
    }
  }, [api, mode, props.composerId, refreshBody, t]);

  const clear = useCallback(() => {
    const old = turnsRef.current;
    stop();
    setEditing(null);
    // With chat tools the reader's chat goes into the history instead of
    // away; it leaves the panel once it is there. When the history can't
    // take it (storage full) it stays, and the user hears why.
    if (key && mode === 'reader' && areaAllowed(setup?.config ?? {}, 'chat')) {
      void archiveRunning(api, key, storedTurns(old, mode)).then(
        (done) => setTurns(done.stale ? done.turns : []),
        (err) => {
          api.log?.warn?.('could not keep the old chat', err?.message ?? err);
          api.toast?.error?.(t('panel.storage_full'));
        },
      );
      return;
    }
    setTurns([]);
    if (key) void api.storage.remove(key).catch(() => {});
  }, [api, key, stop, mode, setup, t]);

  /** Take a freshly loaded setup (the service and the user's choices). */
  const applySetup = useCallback((next) => {
    setupRef.current = next;
    setSetup(next);
    setPrefs(next.prefs ?? {});
  }, []);
  applySetupRef.current = applySetup;

  const retry = useCallback(async (turn) => {
    const find = () => {
      const at = turnsRef.current.findIndex((x) => x.id === turn.id);
      const ask = at > 0 ? turnsRef.current[at - 1] : null;
      return ask && ask.role === 'user' ? ask : null;
    };
    if (!find()) return;
    // The service as it is set up now: the key, the model or the address may
    // have changed since the panel loaded (the admin's page, "Change key").
    const fresh = await loadSetup(api).catch(() => null);
    if (fresh) {
      applySetup(fresh);
      // Nothing is set up any more: the panel says so.
      if (!fresh.endpoint) return;
    }
    // About the whole draft: as it is now, not as it was at the first try.
    const draft = mode === 'composer' && (turn.scope === 'body' || turn.scope === 'empty') ? await refreshBody() : null;
    const asked = draft === null ? { scope: turn.scope, text: turn.source } : sourceFor(mode, { selection: null, body: draft });
    // Gone meanwhile (a second click, a cleared chat): nothing to ask again.
    const userTurn = find();
    if (!userTurn) return;
    // send() starts from turnsRef: drop the failed exchange there too, before React re-renders.
    const rest = turnsRef.current.filter((x) => x.id !== turn.id && x.id !== userTurn.id);
    turnsRef.current = rest;
    setTurns(rest);
    // The stored request names data that only its first try carried: have
    // the area read it again, or ask in plain words when it can't.
    const redo = askAgain(userTurn);
    if (redo) {
      if (redo.run) redo.run({});
      else void send({ label: userTurn.label ?? userTurn.content, scope: asked.scope, src: asked.text });
      return;
    }
    if (turn.task && turn.task !== 'chat' && turn.input) {
      // The quick action again, with what it was asked the first time. A
      // saved reader chat keeps only the start of a long message (model.js):
      // while that message is the one open, its whole text goes again.
      let taskInput = turn.input;
      let src = turn.source;
      if (asked.scope === 'body' && typeof taskInput.text === 'string') {
        taskInput = { ...taskInput, text: asked.text };
        src = asked.text;
      }
      if (mode === 'reader' && contextEmail && turn.replyTo?.id === contextEmail.id) {
        const whole = contextEmail.text ?? '';
        const kept = (text) => typeof text === 'string' && text.length < whole.length && whole.startsWith(text);
        if (taskInput.email) taskInput = { ...taskInput, email: emailForPrompt(contextEmail, userZone(api, person?.timeZone)) };
        if (turn.scope === 'message' && kept(taskInput.text)) taskInput = { ...taskInput, text: whole };
        if (turn.scope === 'message' && kept(src)) src = whole;
      }
      void send({ label: userTurn.label ?? userTurn.content, task: turn.task, input: taskInput, show: turn.show, scope: turn.scope, src });
    } else {
      void send({ label: userTurn.label ?? userTurn.content, sent: userTurn.content, typed: userTurn.typed === true, scope: asked.scope, src: asked.text });
    }
  }, [send, askAgain, api, mode, contextEmail, person, applySetup, refreshBody]);

  // "Change key" on the card of an answer the service refused the key for.
  const keyHelp = useKeyHelp({ api, t, setup, turns, applySetup, retry, inDialog: typeof props.onResult === 'function' });

  /** A grammar suggestion decided in the card; a decided one loses its underline. */
  const reviewTurn = useCallback((turnId, review) => {
    patchTurn(turnId, { review });
    const shown = underlineRequests.current.get(turnId);
    if (shown) void showUnderlines(api, props.composerId, shown.request, shown.source, review, t('grammar.underline'));
  }, [api, patchTurn, props.composerId, t]);

  bridge.current = { send, sendText, quick, setInput, focus: () => inputRef.current?.focus(), areas: () => areasRef.current };
  quickRef.current = quick;

  return {
    areas,
    api, t, locale, mode, view, email, setup, loaded, turns, consent, source, input, setInput, inputRef,
    target, setTarget, languages, running: busy, translating, setTranslating, lookups,
    removeContext, restoreContext, quick, submit, stop, apply, replyFor, sendText, insertText, clear, retry,
    patchTurn, reviewTurn, answerAction, undoStep, editing, editable, edit, cancelEdit, keyHelp,
  };
}
