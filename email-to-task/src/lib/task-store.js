// Which messages have tasks, kept in the plugin's storage:
//   tasks: { [key]: [{ target, taskId, title, url, createdAt }] }
// with the message's id as key, and its account before it (`<account>/<id>`)
// for a message of a team or shared mailbox: ids repeat between accounts.
// plus the user's last choices in the dialog.

export const TASKS_KEY = 'tasks';
export const PREFS_KEY = 'prefs';
/** Messages remembered at most; the oldest are dropped first. */
export const MAX_MESSAGES = 2000;

export async function loadTasks(api) {
  const raw = await api.storage.get(TASKS_KEY);
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

/** The key of a message; `owner` is the team or shared account it is in. */
export const taskKey = (emailId, owner) => (owner ? `${owner}/${emailId}` : emailId);

export function tasksFor(map, key) {
  const list = map?.[key];
  return Array.isArray(list) ? list : [];
}

function newest(list) {
  return list.reduce((max, r) => (r.createdAt > max ? r.createdAt : max), '');
}

/** Add task refs for messages and keep the store within MAX_MESSAGES. */
export async function rememberTasks(api, entries, now = new Date()) {
  const map = await loadTasks(api);
  for (const { emailId, owner, ref } of entries) {
    const key = taskKey(emailId, owner);
    map[key] = [...tasksFor(map, key), { ...ref, createdAt: now.toISOString() }];
  }
  const ids = Object.keys(map);
  if (ids.length > MAX_MESSAGES) {
    ids.sort((a, b) => newest(map[a]).localeCompare(newest(map[b])));
    for (const id of ids.slice(0, ids.length - MAX_MESSAGES)) delete map[id];
  }
  await api.storage.set(TASKS_KEY, map);
  return map;
}

/** Forget one task of a message (it was deleted in the service). */
export async function forgetTask(api, key, taskId) {
  const map = await loadTasks(api);
  const left = tasksFor(map, key).filter((r) => r.taskId !== taskId);
  if (left.length) map[key] = left;
  else delete map[key];
  await api.storage.set(TASKS_KEY, map);
  return map;
}

export const DEFAULT_PREFS = { target: null, containers: {}, after: 'keyword', withExcerpt: true, caldavUrl: '' };

export async function loadPrefs(api) {
  const raw = await api.storage.get(PREFS_KEY);
  return { ...DEFAULT_PREFS, ...(raw && typeof raw === 'object' ? raw : {}) };
}

export async function savePrefs(api, patch) {
  const next = { ...(await loadPrefs(api)), ...patch };
  await api.storage.set(PREFS_KEY, next);
  return next;
}

/** The webmail's id of the active login. Storage is kept per login, so what is read here is always the active one's. */
export const LOGIN_KEY = 'login';

export async function rememberLogin(api, id) {
  if (typeof id !== 'string' || !id) return;
  try { await api.storage.set(LOGIN_KEY, id); } catch { /* storage full or blocked: links name no login */ }
}

export async function loadLogin(api) {
  try {
    const id = await api.storage.get(LOGIN_KEY);
    return typeof id === 'string' ? id : '';
  } catch {
    return '';
  }
}
