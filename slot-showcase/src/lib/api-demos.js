// Examples of the host API added in Bulwark 1.24 (the plugin polish pass):
// one small function per method, hook or event, each run from a command
// palette entry, a shortcut or activate(). Every one checks that the host has
// the method first, so the showcase still runs on an older webmail.

/** Command palette entries for the demos below. */
export const DEMO_COMMANDS = [
  { id: 'demo-confirm', label: 'Slot showcase: confirm with a list, a checkbox and a link', icon: 'list-check' },
  { id: 'demo-prompt', label: 'Slot showcase: prompt that checks its answer', icon: 'forms' },
  { id: 'demo-translate', label: 'Slot showcase: translate the open message', icon: 'language' },
  { id: 'demo-headers', label: 'Slot showcase: header fields of the open message', icon: 'file-text' },
];

/**
 * ui.confirm with items, detail, checkbox and link. With a checkbox the
 * answer is { confirmed, checked }; without one it stays a boolean.
 */
export async function demoConfirm(api) {
  const answer = await api.ui.confirm({
    title: 'Reply to all 3 recipients?',
    message: 'This reply goes to:',
    items: ['ann@example.com', 'bob@example.com', 'cy@partner.example'],
    detail: 'One of them is outside your organisation.',
    checkbox: { label: 'Don\'t ask again for this conversation' },
    link: { label: 'Why am I asked?', url: 'https://bulwarkmail.org/docs/plugins' },
    confirmLabel: 'Reply to all',
  });
  api.toast.info(`ui.confirm answered ${JSON.stringify(answer)}`);
}

/** ui.prompt with validate: the dialog stays open and shows the message until the answer passes. */
export async function demoPrompt(api) {
  const values = await api.ui.prompt({
    title: 'Unlock the key',
    message: 'Type "open sesame".',
    fields: [{ name: 'passphrase', label: 'Passphrase', type: 'password', required: true }],
    confirmLabel: 'Unlock',
    validate: async ({ passphrase }) => (passphrase === 'open sesame' ? null : { passphrase: 'That is not the passphrase.' }),
  });
  api.toast.info(values ? 'Unlocked' : 'Cancelled');
}

/**
 * api.translate: languages() says whether the administrator set up a
 * service, detect() guesses locally, text() translates through the server.
 * `context` is the command palette click's (emailId with email:read).
 */
export async function demoTranslate(api, context) {
  if (!api.translate) return api.toast.warning('This webmail has no api.translate yet');
  const { available } = await api.translate.languages();
  if (!available) return api.toast.info('No translation service set up: ask your administrator.');
  if (!context?.emailId) return api.toast.info('Open a message first');
  const email = await api.email.get(context.emailId, context.accountId);
  const { language } = await api.translate.detect({ text: email?.text ?? '' });
  const to = api.i18n?.getLocale?.() ?? 'en';
  if (language === to.split('-')[0]) return api.toast.info(`Already in ${to}`);
  try {
    const result = await api.translate.text({ text: (email?.text ?? '').slice(0, 5000), to });
    api.toast.success(`${result.from ?? '?'} → ${result.to}: ${result.text.slice(0, 120)}`);
  } catch (err) {
    api.toast.error(err.code === 'not_configured' ? 'Ask your administrator to set up translation.' : `Translation failed (${err.code ?? err.message})`);
  }
}

/** email.getHeaders: header fields without the body. */
export async function demoHeaders(api, context) {
  if (!context?.emailId) return api.toast.info('Open a message first');
  const headers = await api.email.getHeaders(context.emailId, ['List-Unsubscribe', 'X-Mailer', 'Content-Language'], context.accountId);
  api.toast.info(Object.keys(headers).length ? JSON.stringify(headers).slice(0, 200) : 'None of those headers');
}

/**
 * Listeners that need no click: storage.onChange (also from other tabs),
 * config.onChange (the administrator's settings). Returns nothing; the host
 * drops them with the frame.
 */
export function listen(api) {
  if (typeof api.storage.onChange === 'function') {
    api.storage.onChange('clicks', ({ value }) => api.log.info(`storage "clicks" is now ${value}`));
  }
  if (typeof api.config?.onChange === 'function') {
    api.config.onChange((config) => api.log.info(`admin settings changed: ${Object.keys(config).join(', ') || 'none'}`));
  }
}

/** Count clicks in storage, so storage.onChange has something to report. */
export async function countClick(api) {
  const clicks = Number(await api.storage.get('clicks')) || 0;
  await api.storage.set('clicks', clicks + 1);
}

/** What a shortcut's handler gets: { view, composerId } and with email:read { emailId, accountId, selection }. */
export function describeContext(context) {
  if (!context) return 'no context (an older webmail)';
  return Object.entries(context).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ');
}
