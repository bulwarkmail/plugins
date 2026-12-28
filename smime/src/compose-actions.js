// The per-message Sign / Encrypt switches, as check items in the composer's
// Options menu (api.ui.setActions('composer-options-menu')). The host draws
// them like its own "Plain text" and "Read receipt" items.
//
// What setActions declares is the defaults from Settings, which every new
// composer starts with. A click comes back as onAction with the composer's
// id; the plugin keeps that composer's choice here and shows it in that
// composer only (api.ui.setActionState), so two open composers each have
// their own. The send hooks carry the composer id and read the choice back.
// `protects` tells the host the item signs or encrypts, so proofreading
// stops in a composer while one is ticked.

import { translator } from './i18n.js';

export const OPTIONS_SURFACE = 'composer-options-menu';
/** Where 1.x kept one choice for every composer; removed on start. */
export const INTENT_KEY = 'composeIntent.v1';
/** Composers remembered at most; the oldest go first. */
const MAX_COMPOSERS = 50;

/** composerId -> { sign, encrypt } the user chose in that composer. */
const chosen = new Map();
/** The composers where the user clicked Encrypt: nothing else changes it there. */
const encryptClicked = new Set();

/** The Options entries for an intent. `ready` is false without a key. */
export function composeActions({ intent, ready, detached, t }) {
  const sign = t('compose.sign');
  const encrypt = t('compose.encrypt');
  if (!ready) {
    const noKey = t('compose.noKey');
    return [
      { id: 'sign', label: sign, icon: 'signature', checked: false, description: noKey, order: 70, protects: 'sign' },
      { id: 'encrypt', label: encrypt, icon: 'lock', checked: false, description: noKey, order: 71, protects: 'encrypt' },
    ];
  }
  return [
    { id: 'sign', label: sign, icon: 'signature', checked: !!intent.sign, description: signDescription(intent, detached, t), order: 70, protects: 'sign' },
    { id: 'encrypt', label: encrypt, icon: 'lock', checked: !!intent.encrypt, description: t('compose.encryptHint'), order: 71, protects: 'encrypt' },
  ];
}

function signDescription(intent, detached, t) {
  if (intent.encrypt) return t('compose.signInside');
  return detached ? t('compose.signDetached') : t('compose.signOpaque');
}

async function defaultsOf(deps) {
  const prefs = await deps.getPrefs();
  return { sign: !!prefs.defaultSign, encrypt: !!prefs.defaultEncrypt };
}

/** What a composer sends: the user's choice there, else the defaults from Settings. */
export async function intentFor(composerId, deps) {
  if (composerId && chosen.has(composerId)) return { ...chosen.get(composerId) };
  return defaultsOf(deps);
}

/** The composer was sent: its choice goes. */
export function forgetComposer(composerId) {
  chosen.delete(composerId);
  encryptClicked.delete(composerId);
}

/** Whether this composer has a choice of its own, not the defaults. */
export const hasChoice = (composerId) => chosen.has(composerId);

async function hasKey(deps) {
  try { return (await deps.listKeyRecords()).length > 0 || deps.mayHaveOsKeys?.() === true; } catch { return false; }
}

/**
 * Declares the entries with the defaults from Settings. `deps`: getPrefs,
 * listKeyRecords, detached(), and optionally mayHaveOsKeys(): OS keys nobody
 * has looked for yet count as there, as looking could bring up the shell's
 * consent dialog when nobody asked for one.
 */
export async function publishComposeActions(host, deps) {
  const intent = await defaultsOf(deps);
  const ready = await hasKey(deps);
  await host.ui.setActions(OPTIONS_SURFACE, composeActions({ intent, ready, detached: deps.detached(), t: translator(host) }));
  return { intent, ready };
}

/** onAction for the Options entries. Returns true when it handled the click. */
export async function handleComposeAction(host, deps, { surface, actionId, context }) {
  if (surface !== OPTIONS_SURFACE || (actionId !== 'sign' && actionId !== 'encrypt')) return false;
  const t = translator(host);
  if (!(await hasKey(deps))) {
    host.toast.info(t('compose.noKey'));
    return true;
  }
  const composerId = context?.composerId;
  if (!composerId) return true;
  const current = await intentFor(composerId, deps);
  if (actionId === 'encrypt') encryptClicked.add(composerId);
  await choose(host, deps, composerId, { ...current, [actionId]: !current[actionId] });
  return true;
}

async function choose(host, deps, composerId, next) {
  chosen.delete(composerId);
  chosen.set(composerId, next);
  while (chosen.size > MAX_COMPOSERS) forgetComposer(chosen.keys().next().value);
  await host.ui.setActionState(OPTIONS_SURFACE, 'sign', { composerId, checked: next.sign, description: signDescription(next, deps.detached(), translator(host)) });
  await host.ui.setActionState(OPTIONS_SURFACE, 'encrypt', { composerId, checked: next.encrypt });
}

/** Tick Encrypt in a composer whose message was meant to be encrypted, unless the user clicked it there. */
export async function tickEncrypt(host, deps, composerId) {
  if (!composerId || encryptClicked.has(composerId)) return;
  const current = await intentFor(composerId, deps);
  if (!current.encrypt || !chosen.has(composerId)) await choose(host, deps, composerId, { ...current, encrypt: true });
}

/** Tests. */
export function resetComposers() {
  chosen.clear();
  encryptClicked.clear();
}
