// The user's choices and personal dictionary in api.storage: this browser,
// this account. The settings section and the background frame both read
// and write them; each hears the other's writes through api.storage.onChange.

import { readPrefs } from './config.js';
import { MAX_DICTIONARY_WORDS, addWord, cleanWord, removeWord } from './words.js';

export const KEYS = { prefs: 'prefs', dictionary: 'dictionary', switched: 'switched' };

/** Another mail account is active, whose choices these are now: every frame hears of it and reads them. */
export const noteSwitch = (api) => api.storage.set(KEYS.switched, Date.now());

async function get(api, key) {
  try {
    return await api.storage.get(key);
  } catch {
    return null;
  }
}

const cleanList = (value) => (Array.isArray(value) ? value.filter((w) => typeof w === 'string') : []);

/** { prefs, dictionary } as stored, cleaned. */
export async function loadAll(api) {
  const [prefs, dictionary] = await Promise.all([get(api, KEYS.prefs), get(api, KEYS.dictionary)]);
  return { prefs: readPrefs(prefs), dictionary: cleanList(dictionary) };
}

/** Merge `patch` into the stored choices. */
export async function savePrefs(api, patch) {
  const current = readPrefs(await get(api, KEYS.prefs));
  await api.storage.set(KEYS.prefs, { ...current, ...patch });
}

/** Add a word to the personal dictionary; resolves to { added }. */
export async function addToDictionary(api, word) {
  const { dictionary } = await loadAll(api);
  const next = addWord(dictionary, word);
  if (next === dictionary || next.length === dictionary.length) return { added: false };
  await api.storage.set(KEYS.dictionary, next);
  return { added: true };
}

export async function removeFromDictionary(api, word) {
  const { dictionary } = await loadAll(api);
  await api.storage.set(KEYS.dictionary, removeWord(dictionary, word));
}

/** The whole dictionary as the settings section edits it: cleaned, without duplicates. */
export async function setDictionary(api, words) {
  const out = [];
  for (const raw of cleanList(words)) {
    const word = cleanWord(raw);
    if (word && !out.includes(word)) out.push(word);
  }
  await api.storage.set(KEYS.dictionary, out.slice(0, MAX_DICTIONARY_WORDS));
}

/** Turn a rule off for this user; resolves to { added }. */
export async function disableRule(api, rule) {
  const { prefs } = await loadAll(api);
  if (!rule?.id || prefs.disabledRules.some((r) => r.id === rule.id)) return { added: false };
  await savePrefs(api, { disabledRules: [...prefs.disabledRules, { id: rule.id, label: rule.label ?? '' }] });
  return { added: true };
}

export async function enableRule(api, ruleId) {
  const { prefs } = await loadAll(api);
  await savePrefs(api, { disabledRules: prefs.disabledRules.filter((r) => r.id !== ruleId) });
}
