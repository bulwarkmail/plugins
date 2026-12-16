import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { createTranslator } from '../src/lib/translator.js';

// Tests run from the repo root.
const DIR = path.join(process.cwd(), 'translate');
const raw = readFileSync(path.join(DIR, 'manifest.json'), 'utf8');
const manifest = JSON.parse(raw);
const WEBMAIL_LOCALES = ['ar', 'ca', 'cs', 'da', 'de', 'en', 'es', 'fa', 'fr', 'he', 'hu', 'it', 'ja', 'ko', 'lv', 'mn', 'nb', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'tr', 'uk', 'zh', 'zh-TW'];
const en = manifest.locales.en;
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory()
    ? sourceFiles(path.join(dir, d.name))
    : d.name.endsWith('.js') ? [path.join(dir, d.name)] : []));
}

describe('translations', () => {
  it('cover every webmail language', () => {
    expect(Object.keys(manifest.locales).sort()).toEqual([...WEBMAIL_LOCALES].sort());
  });

  it.each(WEBMAIL_LOCALES)('%s has every key with the same placeholders', (locale) => {
    const table = manifest.locales[locale];
    expect(Object.keys(table).sort()).toEqual(Object.keys(en).sort());
    for (const [key, text] of Object.entries(table)) {
      expect(text.trim(), `${locale} ${key}`).not.toBe('');
      expect(placeholders(text), `${locale} ${key}`).toEqual(placeholders(en[key]));
    }
  });

  it.each(WEBMAIL_LOCALES.filter((l) => l !== 'en'))('%s is translated, not English copied over', (locale) => {
    // 'Hindi' is the language's name in many languages too.
    const same = Object.keys(en).filter((k) => manifest.locales[locale][k] === en[k] && k !== 'lang.hi');
    expect(same, locale).toEqual([]);
  });

  it('every key the code uses exists', () => {
    const used = new Set();
    for (const file of sourceFiles(path.join(DIR, 'src'))) {
      const code = readFileSync(file, 'utf8');
      for (const m of code.matchAll(/\bt\(\s*'([^']+)'/g)) used.add(m[1]);
      // error.<code> keys are built from the service's error codes.
      for (const m of code.matchAll(/'(not_configured|rate_limited|too_long|empty|timeout|failed)'/g)) used.add(`error.${m[1]}`);
    }
    expect(used.size).toBeGreaterThanOrEqual(15);
    expect([...used].filter((k) => !(k in en))).toEqual([]);
  });

  it('user setting labels and option labels are translation keys', () => {
    for (const field of Object.values(manifest.settingsSchema)) {
      expect(en[field.label], field.label).toBeTruthy();
      if (field.description) expect(en[field.description], field.description).toBeTruthy();
      for (const option of field.options ?? []) expect(en[option.label], option.label).toBeTruthy();
    }
  });

  it('is written as real characters, not \\u escapes', () => {
    expect(raw).not.toMatch(/\\u[0-9a-fA-F]{4}/);
  });

  it('asks for api.translate and no longer posts to a route itself', () => {
    expect(manifest.optionalPermissions).toEqual(['translate']);
    expect(manifest.permissions).not.toContain('http:post');
    expect(manifest.apiPostPaths).toBeUndefined();
    expect(manifest.minAppVersion).toBe('1.24.0');
  });
});

// A made-up language whose every string is "‹key›" (plus the placeholders):
// any text still hard-coded in English shows up as a failed lookup here.
const pseudo = Object.fromEntries(Object.entries(en).map(([k, v]) => [k, [`‹${k}›`, ...placeholders(v).map((p) => `{${p}}`)].join(' ')]));

describe('the notices in another language', () => {
  it('come from the locale tables, from the offer to an error', async () => {
    const api = fakeApi({
      locale: 'xx',
      translations: { en, xx: pseudo },
      settings: { targetLanguage: 'de' },
      handlers: {
        'translate.languages': async () => ({ available: true, languages: [] }),
        'translate.text': async () => { throw Object.assign(new Error('x'), { code: 'timeout' }); },
      },
    });
    const translator = createTranslator(api);
    await translator.start();
    const [offer] = translator.readerNotices({ id: 'm', text: 'Hello there, how are you?', detectedLanguage: 'en' });
    expect(offer.title).toMatch(/^‹notice\.foreign› /);
    expect(offer.actions[0].label).toBe('‹action.translate›');
    await translator.action('translate', { emailId: 'm' });
    const [failed] = api.calls('ui.setReaderNotices').at(-1).args[1];
    expect(failed.text).toBe('‹error.timeout›');
    expect(failed.actions[0].label).toBe('‹action.retry›');
  });
});
