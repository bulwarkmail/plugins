// What the Translate plugin does, built around the host api so tests can
// hand in a fake one.
//
// - Reader notices: a message whose language is known and isn't the user's
//   gets one notice offering to translate it. Mail in the user's language
//   and mail whose language can't be told get nothing.
// - Translating sends the message's text through api.translate (the service
//   the administrator set up) in pieces of at most 5000 characters, shows a
//   busy notice meanwhile, and then replaces the message body with the
//   translation through onRenderEmailBody. "Show original" puts the body back.
// - Translations are kept in memory per message, so opening a message again
//   shows its translation at once without sending it again.
// - Automatic translation only runs once the user turned it on in the
//   plugin's settings, whose text says the mail is sent to the service.
//
// Nothing leaves the browser before the user asked for it: the language
// comes from the message (Content-Language) or the host's local guess.

import { baseLanguage, chunkText, joinChunks, languageName, sameLanguage } from './text.js';

const NOTICE = 'translate';
const REMEMBERED = 100;
/** Errors the user can try again after. */
const RETRY = new Set(['rate_limited', 'timeout', 'failed']);
const KNOWN_ERRORS = new Set(['not_configured', 'rate_limited', 'too_long', 'empty', 'timeout', 'failed']);

/** A Map that forgets its oldest entries past `limit`. */
function remember(map, key, value, limit = REMEMBERED) {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) map.delete(map.keys().next().value);
}

export function messageKey(id, accountId) {
  return `${accountId || ''}/${id}`;
}

/** The message's own Message-ID, '' while its header isn't loaded. */
function mailIdOf(email) {
  const field = Object.entries(email.headers || {}).find(([name]) => name.toLowerCase() === 'message-id');
  return field ? String(field[1]).trim() : '';
}

/** Whether two views with one key are different messages: the host names no account for mail in an open shared folder. */
const otherMail = (a, b) => !!(a?.mailId && b?.mailId && a.mailId !== b.mailId);

export function createTranslator(api) {
  const t = (key, vars) => api.i18n.t(key, vars);
  const locale = () => api.i18n.getLocale?.() || api.i18n.locale || 'en';
  const settings = () => api.plugin?.settings || {};

  // The service: unknown until languages() answered; null when the host has no api.translate.
  let service = { available: undefined, languages: [] };
  /** The user closed the 'not set up' notice once: don't show it again. */
  let hideNotConfigured = false;
  /** key -> the message view the reader last gave (for its text). */
  const views = new Map();
  /** key -> { text, from, to, truncated }; read through kept() */
  const translations = new Map();
  /** keys whose translation is in place of the body */
  const shown = new Set();
  /** key -> 'busy' | { error } */
  const states = new Map();
  /** message id -> key of the message the reader showed or the user clicked last, for the render hook (it gets the id only) */
  const keyById = new Map();
  /** key -> blob id of the message the translation was first shown for: ids repeat across accounts */
  const blobs = new Map();
  /** Goes up when another login opens, so a translation still under way isn't kept for it. */
  let login = 0;

  /** The language to translate into: the setting, or the app's. */
  function target() {
    const chosen = settings().targetLanguage;
    return chosen && chosen !== 'app' ? chosen : locale();
  }

  /** The kept translation of a message, when it is in the language to translate into now. */
  function kept(key) {
    const done = translations.get(key);
    return done && done.to === target() ? done : null;
  }

  /** The message's language: what it declares, else the host's local guess. */
  function sourceLanguage(email) {
    return email?.language || email?.detectedLanguage || null;
  }

  /** Whether the service takes `lang`; true while its list is unknown. */
  function serviceTakes(lang) {
    const list = service.languages;
    if (!Array.isArray(list) || list.length === 0) return true;
    return list.some((code) => sameLanguage(code, lang));
  }

  function errorNotice(code, from) {
    const known = KNOWN_ERRORS.has(code) ? code : 'failed';
    return {
      id: NOTICE,
      tone: known === 'not_configured' ? 'neutral' : 'warning',
      icon: 'language',
      title: from ? t('notice.foreign', { language: languageName(from, locale()) }) : t('notice.failed'),
      text: t(`error.${known}`),
      actions: RETRY.has(known) ? [{ id: 'translate', label: t('action.retry'), primary: true }] : [],
      dismissible: true,
    };
  }

  /** The notices for a message as things stand. */
  function noticesFor(key, email) {
    const from = sourceLanguage(email);
    const name = (code) => languageName(code, locale());
    const state = states.get(key);
    if (state === 'busy') {
      return [{ id: NOTICE, icon: 'language', busy: true, title: t('notice.translating') }];
    }
    if (state && state.error) return [errorNotice(state.error, from)];
    const done = kept(key);
    if (done && shown.has(key)) {
      return [{
        id: NOTICE,
        icon: 'language',
        title: done.from ? t('notice.translated', { language: name(done.from) }) : t('notice.translated_any'),
        ...(done.truncated ? { text: t('notice.truncated') } : {}),
        actions: [{ id: 'original', label: t('action.original') }],
      }];
    }
    if (done) {
      return [{
        id: NOTICE,
        icon: 'language',
        title: done.from ? t('notice.foreign', { language: name(done.from) }) : t('notice.translated_any'),
        actions: [{ id: 'show', label: t('action.show'), primary: true }],
        dismissible: true,
      }];
    }
    if (!from || sameLanguage(from, target()) || !serviceTakes(from)) return [];
    if (service.available === false) {
      if (hideNotConfigured) return [];
      return [errorNotice('not_configured', from)];
    }
    return [{
      id: NOTICE,
      icon: 'language',
      title: t('notice.foreign', { language: name(from) }),
      actions: [{ id: 'translate', label: t('action.translate'), primary: true }],
      dismissible: true,
    }];
  }

  async function update(key) {
    const view = views.get(key);
    if (!view) return;
    try {
      await api.ui.setReaderNotices({ id: view.id, ...(view.accountId ? { accountId: view.accountId } : {}) }, noticesFor(key, view));
    } catch (err) {
      api.log?.warn?.('Could not update the reader notice', err);
    }
  }

  async function rerender() {
    try {
      await api.ui.rerenderEmail();
    } catch (err) {
      api.log?.warn?.('Could not show the translation in place of the message', err);
    }
  }

  /** The text of a message: from the reader's view, else read through the host. */
  async function textOf(view) {
    if (typeof view.text === 'string' && view.text.trim()) return view.text;
    try {
      const email = await api.email.get(view.id, view.accountId);
      return email?.text || email?.preview || '';
    } catch {
      return '';
    }
  }

  async function translate(key) {
    const view = views.get(key);
    if (!view || states.get(key) === 'busy') return;
    if (kept(key)) {
      shown.add(key);
      await update(key);
      await rerender();
      return;
    }
    const startedIn = login;
    // The message went from under the key: what comes back isn't for the one there now.
    const gone = () => login !== startedIn || otherMail(views.get(key), view);
    states.set(key, 'busy');
    await update(key);
    try {
      if (!api.translate || typeof api.translate.text !== 'function') throw Object.assign(new Error('no api.translate'), { code: 'not_configured' });
      const { chunks, truncated } = chunkText(await textOf(view));
      if (chunks.length === 0) throw Object.assign(new Error('no text'), { code: 'empty' });
      const to = target();
      const parts = [];
      let from = null;
      for (const chunk of chunks) {
        const answer = await api.translate.text({ text: chunk, to, from: sourceLanguage(view) || 'auto' });
        if (gone()) return;
        parts.push(answer?.text || '');
        from = from || answer?.from || null;
      }
      from = from || sourceLanguage(view);
      if (from && sameLanguage(from, to)) {
        // The service found it already in the user's language: nothing to show.
        states.delete(key);
        await update(key);
        return;
      }
      remember(translations, key, { text: joinChunks(parts), from, to, truncated });
      states.delete(key);
      shown.add(key);
      await update(key);
      await rerender();
    } catch (err) {
      if (gone()) return;
      const code = err && typeof err.code === 'string' ? err.code : 'failed';
      if (code === 'not_configured') service = { ...service, available: false };
      api.log?.warn?.(`Translation failed (${code})`);
      states.set(key, { error: code });
      await update(key);
    }
  }

  async function showOriginal(key) {
    shown.delete(key);
    await update(key);
    await rerender();
  }

  return {
    /** Asks the host once whether a service is set up and which languages it takes. */
    async start() {
      hideNotConfigured = (await api.storage.get('hideNotConfigured')) === true;
      if (!api.translate || typeof api.translate.languages !== 'function') {
        service = { available: false, languages: [] };
        return;
      }
      try {
        const answer = await api.translate.languages();
        service = { available: answer?.available !== false, languages: Array.isArray(answer?.languages) ? answer.languages : [] };
      } catch {
        // Unknown: offer it, and a click says what went wrong.
        service = { available: undefined, languages: [] };
      }
    },

    /** onReaderNotices */
    readerNotices(email) {
      if (!email || !email.id) return [];
      const key = messageKey(email.id, email.accountId);
      const mailId = mailIdOf(email);
      if (otherMail(views.get(key), { mailId })) for (const store of [views, translations, shown, states, blobs]) store.delete(key);
      const known = views.get(key) || {};
      // Only what translating needs. The first ask can come before the body
      // is loaded, so what a fuller earlier view had is kept.
      const view = {
        id: email.id,
        ...(email.accountId ? { accountId: email.accountId } : {}),
        text: (typeof email.text === 'string' && email.text.trim()) ? email.text : (known.text || ''),
        language: email.language || known.language || null,
        detectedLanguage: email.detectedLanguage || known.detectedLanguage || null,
        mailId: mailId || known.mailId || '',
      };
      remember(views, key, view, 300);
      remember(keyById, email.id, key, 300);
      const from = sourceLanguage(view);
      if (settings().autoTranslateForeign === true && service.available !== false
        && !kept(key) && !states.has(key)
        && from && !sameLanguage(from, target()) && serviceTakes(from)) {
        void translate(key);
        return [{ id: NOTICE, icon: 'language', busy: true, title: t('notice.translating') }];
      }
      return noticesFor(key, view);
    },

    /** onAction for surface 'reader-notices' */
    async action(actionId, context) {
      const key = messageKey(context?.emailId, context?.accountId);
      if (!views.has(key)) {
        if (!context?.emailId) return;
        remember(views, key, { id: context.emailId, ...(context.accountId ? { accountId: context.accountId } : {}) }, 300);
      }
      remember(keyById, context?.emailId, key, 300);
      if (actionId === 'translate' || actionId === 'show') {
        states.delete(key);
        await translate(key);
      } else if (actionId === 'original') {
        await showOriginal(key);
      } else if (actionId === 'dismiss') {
        const state = states.get(key);
        if (state?.error === 'not_configured' || (!state && service.available === false)) {
          hideNotConfigured = true;
          await api.storage.set('hideNotConfigured', true);
        }
        states.delete(key);
      }
    },

    /** onRenderEmailBody: the translation in place of the body, while it is shown. */
    renderBody(body, ctx) {
      const key = ctx && keyById.get(ctx.id);
      if (!key || !shown.has(key)) return body;
      const done = kept(key);
      if (!done) return body;
      if (ctx.blobId) {
        if (!blobs.has(key)) remember(blobs, key, ctx.blobId);
        if (blobs.get(key) !== ctx.blobId) return body;
      }
      return { ...body, html: '', text: done.text, handledBy: 'translate' };
    },

    /** Another login: its messages can have the ids of the last one's. */
    forget() {
      login += 1;
      for (const store of [views, translations, shown, states, keyById, blobs]) store.clear();
    },

    /** For tests. */
    _state: () => ({ service, translations, shown, states, hideNotConfigured }),
  };
}

export { baseLanguage };
