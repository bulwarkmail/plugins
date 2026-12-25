import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { createTranslator } from '../src/lib/translator.js';
import { chunkText, joinChunks, sameLanguage } from '../src/lib/text.js';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'translate', 'manifest.json'), 'utf8'));

const SWEDISH = { id: 'm1', text: 'Hej Anna,\n\nmötet flyttas till torsdag.', detectedLanguage: 'sv' };
const ENGLISH = { id: 'm2', text: 'Hello Anna, the meeting moves to Thursday.', detectedLanguage: 'en' };

function translateError(code) {
  return Object.assign(new Error(`translate ${code}`), { name: 'TranslateError', code });
}

async function setup({ settings = {}, languages = { available: true, provider: 'libretranslate', languages: [] }, text, locale = 'en', stored = {} } = {}) {
  const api = fakeApi({
    locale,
    translations: manifest.locales,
    settings,
    handlers: {
      'translate.languages': async () => languages,
      'translate.text': text ?? (async ({ text: input }) => ({ text: `EN(${input})`, from: 'sv', to: 'en' })),
    },
  });
  for (const [k, v] of Object.entries(stored)) await api.storage.set(k, v);
  const translator = createTranslator(api);
  await translator.start();
  return { api, translator };
}

const lastNotices = (api) => api.calls('ui.setReaderNotices').at(-1)?.args[1];

describe('which messages get a notice', () => {
  it('offers to translate mail in another language, named in the user’s language', async () => {
    const { translator } = await setup();
    const [notice] = translator.readerNotices(SWEDISH);
    expect(notice).toMatchObject({ id: 'translate', icon: 'language', title: 'This message is in Swedish', dismissible: true });
    expect(notice.actions).toEqual([{ id: 'translate', label: 'Translate', primary: true }]);
  });

  it('shows nothing on mail in the user’s language or whose language is unknown', async () => {
    const { translator } = await setup({ locale: 'de' });
    expect(translator.readerNotices({ id: 'd', text: 'Hallo', detectedLanguage: 'de' })).toEqual([]);
    expect(translator.readerNotices({ id: 'u', text: 'ok' })).toEqual([]);
    // German user, English mail: offered, in German.
    expect(translator.readerNotices(ENGLISH)[0].title).toBe('Diese Nachricht ist auf Englisch');
  });

  it('takes the declared language over the local guess and compares base languages', async () => {
    const { translator } = await setup({ locale: 'pt-BR' });
    expect(translator.readerNotices({ id: 'p', text: 'x', language: 'pt-PT', detectedLanguage: 'es' })).toEqual([]);
    expect(sameLanguage('nb', 'no')).toBe(true);
  });

  it('translates into the language the user picked instead of the app’s', async () => {
    const { translator } = await setup({ settings: { targetLanguage: 'sv' } });
    expect(translator.readerNotices(SWEDISH)).toEqual([]);
    expect(translator.readerNotices(ENGLISH)).toHaveLength(1);
  });

  it('leaves out languages the service doesn’t take', async () => {
    const { translator } = await setup({ languages: { available: true, provider: 'libretranslate', languages: ['en', 'de'] } });
    expect(translator.readerNotices(SWEDISH)).toEqual([]);
  });
});

describe('translating', () => {
  it('shows a busy notice, then the translation in place of the body with Show original', async () => {
    const { api, translator } = await setup();
    translator.readerNotices(SWEDISH);
    await translator.action('translate', { emailId: 'm1', noticeId: 'translate' });

    const updates = api.calls('ui.setReaderNotices');
    expect(updates[0].args[0]).toEqual({ id: 'm1' });
    expect(updates[0].args[1][0]).toMatchObject({ busy: true, title: 'Translating…' });
    expect(api.calls('translate.text')[0].args[0]).toEqual({ text: SWEDISH.text, to: 'en', from: 'sv' });
    expect(lastNotices(api)[0]).toMatchObject({ title: 'Translated from Swedish', actions: [{ id: 'original', label: 'Show original' }] });
    expect(api.calls('ui.rerenderEmail')).toHaveLength(1);

    const body = translator.renderBody({ html: '<p>x</p>', text: '', attachments: [] }, { id: 'm1' });
    expect(body).toMatchObject({ html: '', text: `EN(${SWEDISH.text})`, handledBy: 'translate' });
    // Another message keeps its body.
    expect(translator.renderBody({ html: '<p>y</p>' }, { id: 'm2' })).toEqual({ html: '<p>y</p>' });
  });

  it('puts the original back and shows the kept translation again without sending the mail', async () => {
    const { api, translator } = await setup();
    translator.readerNotices(SWEDISH);
    await translator.action('translate', { emailId: 'm1' });
    await translator.action('original', { emailId: 'm1' });
    expect(translator.renderBody({ html: '<p>x</p>' }, { id: 'm1' })).toEqual({ html: '<p>x</p>' });
    expect(lastNotices(api)[0].actions).toEqual([{ id: 'show', label: 'Show translation', primary: true }]);

    await translator.action('show', { emailId: 'm1' });
    expect(api.calls('translate.text')).toHaveLength(1);
    expect(translator.renderBody({ html: '' }, { id: 'm1' }).handledBy).toBe('translate');
    // Opened again later: the notice says it is translated at once.
    expect(translator.readerNotices(SWEDISH)[0].title).toBe('Translated from Swedish');
  });

  it('keeps a translation to its own message when another account has one with the same id', async () => {
    const { translator } = await setup();
    translator.readerNotices(SWEDISH);
    await translator.action('translate', { emailId: 'm1' });
    const own = { id: 'm1', blobId: 'own' };
    expect(translator.renderBody({ html: '<p>x</p>' }, own).handledBy).toBe('translate');
    // By its blob before the reader asked about it, by its account after.
    const other = { html: '<p>other</p>' };
    expect(translator.renderBody(other, { id: 'm1', blobId: 'team' })).toBe(other);
    translator.readerNotices({ ...SWEDISH, accountId: 'team' });
    expect(translator.renderBody(other, { id: 'm1' })).toBe(other);
    translator.readerNotices(SWEDISH);
    expect(translator.renderBody({ html: '<p>x</p>' }, own).handledBy).toBe('translate');
    // Another login has ids of its own.
    translator.forget();
    expect(translator.renderBody(other, { id: 'm1' })).toBe(other);
    expect(translator.readerNotices(SWEDISH)[0].title).toBe('This message is in Swedish');
  });

  it('offers to translate another message with the same id, where the host names no account', async () => {
    let answer;
    const { api, translator } = await setup({ text: ({ text }) => new Promise((resolve) => { answer = () => resolve({ text: `EN(${text})`, from: 'sv' }); }) });
    const own = { ...SWEDISH, headers: { 'Message-ID': '<own@example.org>' } };
    const shared = { ...SWEDISH, text: 'Ett annat brev.', headers: { 'Message-ID': '<shared@example.org>' } };
    translator.readerNotices(own);
    const first = translator.action('translate', { emailId: 'm1' });
    await expect.poll(() => typeof answer).toBe('function');
    // Opened while the first one's translation is under way, which isn't kept for it.
    expect(translator.readerNotices(shared)[0].actions[0].id).toBe('translate');
    answer();
    await first;
    expect(translator.readerNotices(shared)[0].actions[0].id).toBe('translate');
    const second = translator.action('translate', { emailId: 'm1' });
    await expect.poll(() => api.calls('translate.text').length).toBe(2);
    answer();
    await second;
    expect(translator.renderBody({ html: '' }, { id: 'm1' }).text).toBe('EN(Ett annat brev.)');
  });

  it('translates again once the user picked another language', async () => {
    const { api, translator } = await setup({ text: async ({ text, to }) => ({ text: `${to}(${text})`, from: 'sv' }) });
    translator.readerNotices(SWEDISH);
    await translator.action('translate', { emailId: 'm1' });
    api.changeSettings({ targetLanguage: 'de' });
    expect(translator.readerNotices(SWEDISH)[0].actions[0].id).toBe('translate');
    expect(translator.renderBody({ html: '<p>x</p>' }, { id: 'm1' })).toEqual({ html: '<p>x</p>' });
    await translator.action('translate', { emailId: 'm1' });
    expect(translator.renderBody({ html: '<p>x</p>' }, { id: 'm1' }).text).toBe(`de(${SWEDISH.text})`);
  });

  it('sends a long message in pieces and says only its start was translated', async () => {
    const paragraph = 'Lorem ipsum dolor sit amet. '.repeat(100).trim();
    const long = Array.from({ length: 12 }, () => paragraph).join('\n\n');
    const { api, translator } = await setup();
    translator.readerNotices({ id: 'long', text: long, detectedLanguage: 'sv' });
    await translator.action('translate', { emailId: 'long' });
    const calls = api.calls('translate.text');
    expect(calls.length).toBeGreaterThan(1);
    expect(calls.every((c) => c.args[0].text.length <= 5000)).toBe(true);
    expect(lastNotices(api)[0].text).toBe('The message is long, so only its first part was translated.');
  });

  it('reads the text through the host when the reader gave none', async () => {
    const withGet = fakeApi({ translations: manifest.locales, handlers: {
      'translate.languages': async () => ({ available: true, languages: [] }),
      'translate.text': async ({ text }) => ({ text: `T:${text}`, from: 'sv', to: 'en' }),
      'email.get': async () => ({ id: 'm9', text: 'Hej då' }),
    } });
    const t2 = createTranslator(withGet);
    await t2.start();
    await t2.action('translate', { emailId: 'm9', accountId: 'team' });
    expect(withGet.calls('email.get')[0].args).toEqual(['m9', 'team']);
    expect(withGet.calls('translate.text')[0].args[0].text).toBe('Hej då');
    expect(withGet.calls('ui.setReaderNotices').at(-1).args[0]).toEqual({ id: 'm9', accountId: 'team' });
  });
});

describe('errors', () => {
  it('says to ask the administrator when no service is set up, never the raw error', async () => {
    const { api, translator } = await setup({ text: async () => { throw translateError('not_configured'); } });
    translator.readerNotices(SWEDISH);
    await translator.action('translate', { emailId: 'm1' });
    const [notice] = lastNotices(api);
    expect(notice.text).toBe("Translation isn't set up on this server. Ask your administrator to set it up.");
    expect(notice.actions).toEqual([]);
    expect(JSON.stringify(notice)).not.toContain('translate not_configured');
  });

  it('offers Try again for a busy or failing service and hides HTTP details', async () => {
    let fail = 'rate_limited';
    const { api, translator } = await setup({ text: async ({ text }) => {
      if (fail) throw translateError(fail);
      return { text: `ok ${text}`, from: 'sv', to: 'en' };
    } });
    translator.readerNotices(SWEDISH);
    await translator.action('translate', { emailId: 'm1' });
    expect(lastNotices(api)[0]).toMatchObject({ tone: 'warning', text: 'Too many translations in a short time. Try again in a minute.', actions: [{ id: 'translate', label: 'Try again', primary: true }] });

    fail = null;
    await translator.action('translate', { emailId: 'm1' });
    expect(lastNotices(api)[0].title).toBe('Translated from Swedish');
  });

  it('turns an unknown error into the general failure text', async () => {
    const { api, translator } = await setup({ text: async () => { throw new Error('HTTP 502 upstream exploded'); } });
    translator.readerNotices(SWEDISH);
    await translator.action('translate', { emailId: 'm1' });
    expect(lastNotices(api)[0].text).toBe("The translation service couldn't translate this message. Try again later.");
    expect(JSON.stringify(lastNotices(api))).not.toContain('502');
  });

  it('shows one quiet line on foreign mail when the server has no service, until the user closes it', async () => {
    const { api, translator } = await setup({ languages: { available: false, provider: null, languages: [] } });
    const [notice] = translator.readerNotices(SWEDISH);
    expect(notice).toMatchObject({ tone: 'neutral', text: "Translation isn't set up on this server. Ask your administrator to set it up.", actions: [] });
    await translator.action('dismiss', { emailId: 'm1', noticeId: 'translate' });
    expect(translator.readerNotices({ ...SWEDISH, id: 'other' })).toEqual([]);
    expect(await api.storage.get('hideNotConfigured')).toBe(true);

    const again = await setup({ languages: { available: false, languages: [] }, stored: { hideNotConfigured: true } });
    expect(again.translator.readerNotices(SWEDISH)).toEqual([]);
  });
});

describe('automatic translation', () => {
  it('sends nothing on its own while the setting is off', async () => {
    const { api, translator } = await setup();
    translator.readerNotices(SWEDISH);
    await Promise.resolve();
    expect(api.calls('translate.text')).toHaveLength(0);
  });

  it('translates foreign mail on open once the user turned it on, and only foreign mail', async () => {
    const { api, translator } = await setup({ settings: { autoTranslateForeign: true } });
    expect(translator.readerNotices(ENGLISH)).toEqual([]);
    const [busy] = translator.readerNotices(SWEDISH);
    expect(busy).toMatchObject({ busy: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls('translate.text')).toHaveLength(1);
    expect(lastNotices(api)[0].title).toBe('Translated from Swedish');
  });

  it('doesn’t send anything when the server has no service', async () => {
    const { api, translator } = await setup({ settings: { autoTranslateForeign: true }, languages: { available: false, languages: [] } });
    translator.readerNotices(SWEDISH);
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls('translate.text')).toHaveLength(0);
  });
});

describe('cutting text', () => {
  it('cuts at paragraph breaks and joins them back', () => {
    const a = 'a'.repeat(3000);
    const b = 'b'.repeat(3000);
    const { chunks, truncated } = chunkText(`${a}\n\n${b}`, 5000, 20000);
    expect(chunks).toEqual([a, b]);
    expect(truncated).toBe(false);
    expect(joinChunks(chunks)).toBe(`${a}\n\n${b}`);
    expect(chunkText('x'.repeat(30000)).truncated).toBe(true);
  });
});
