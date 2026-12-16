import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { activate, detailRows, hooks } from '../src/index.js';

const raw = readFileSync(path.join(process.cwd(), 'spam-score', 'manifest.json'), 'utf8');
const manifest = JSON.parse(raw);
const en = manifest.locales.en;

function start(settings = {}, locale = 'en') {
  activate(fakeApi({ id: 'spam-score', locale, settings, translations: manifest.locales }));
}

const email = (headers, auth) => ({ id: 'm', headers, ...(auth ? { auth } : {}) });
const rowsOf = (groups) => groups[0].rows;

beforeEach(() => start());

describe('the detail rows', () => {
  it('are one group under Authentication & security with the verdict in its tone', () => {
    const groups = hooks.onEmailDetailRows([], { email: email({ 'X-Spam-Status': 'Yes, score=9.20 required=5.00' }) });
    expect(groups).toEqual([{ id: 'spam', category: 'authentication_security', title: 'Spam check', rows: [
      { label: 'Spam verdict', value: 'Spam, score 9.2 of 5', tone: 'danger' },
    ] }]);
  });

  it('marks mail under the threshold clean and close to it suspicious', () => {
    expect(rowsOf(detailRows(email({ 'X-Spam-Status': 'No, score=0.10 required=5.00' })))[0]).toMatchObject({ value: 'Clean, score 0.1 of 5', tone: 'success' });
    expect(rowsOf(detailRows(email({ 'X-Spam-Status': 'No, score=4.60 required=5.00' })))[0]).toMatchObject({ value: 'Suspicious, score 4.6 of 5', tone: 'warning' });
  });

  it('calls a low-score message with failed SPF and DMARC suspicious', () => {
    const groups = detailRows(email({ 'X-Spam-Score': 'ham, score=1.30' }, { spf: { result: 'fail' }, dmarc: { result: 'fail' } }));
    expect(rowsOf(groups)[0]).toEqual({ label: 'Spam verdict', value: 'Suspicious: SPF and DMARC failed', tone: 'warning' });
  });

  it('adds the filter action and leaves score, stars and raw headers to the panel', () => {
    const groups = detailRows(email({ 'X-Rspamd-Score': '16.5', 'X-Spamd-Result': 'default: True [16.50 / 15.00]', 'X-Rspamd-Action': 'add header', 'X-Spam-Level': '****************' }));
    expect(rowsOf(groups)).toEqual([
      { label: 'Spam verdict', value: 'Spam, score 16.5 of 15', tone: 'danger' },
      { label: 'Filter action', value: 'add header', mono: true },
    ]);
    expect(JSON.stringify(groups)).not.toMatch(/★|X-Spam|default:/);
  });

  it('leaves out the action when Rspamd took none', () => {
    const groups = detailRows(email({ 'X-Rspamd-Score': '1.30', 'X-Rspamd-Action': 'no action' }));
    expect(rowsOf(groups).map((r) => r.label)).toEqual(['Spam verdict']);
  });

  it('counts an AI spam verdict when the score says nothing', () => {
    const groups = detailRows(email({ 'X-Spam-LLM': 'SPAM (bulk sender)' }));
    expect(rowsOf(groups)[0]).toMatchObject({ value: 'Spam', tone: 'danger' });
  });

  it('leaves the verdict to the score, which already counts X-Spam-AI', () => {
    const groups = detailRows(email({ 'X-Spam-Status': 'No, score=1.00 required=5.00', 'X-Spam-AI': 'phishing; p=0.70; confidence=0.60; model=m; tier=1' }));
    expect(rowsOf(groups)[0].tone).toBe('success');
  });

  it('shows nothing without spam headers, or for clean mail when the user said so', () => {
    expect(detailRows(email({}))).toEqual([]);
    start({ showWhenClean: false });
    expect(detailRows(email({ 'X-Spam-Status': 'No, score=0.10 required=5.00' }))).toEqual([]);
    expect(detailRows(email({ 'X-Spam-Status': 'Yes, score=9 required=5' }))).toHaveLength(1);
  });

  it('is in the user’s language with the user’s number format', () => {
    start({}, 'de');
    expect(rowsOf(detailRows(email({ 'X-Spam-Status': 'No, score=4.60 required=5.00' })))[0]).toMatchObject({ label: 'Spam-Einschätzung', value: 'Verdächtig, Wert 4,6 von 5' });
  });
});

describe('strings', () => {
  const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  it.each(Object.keys(manifest.locales))('%s has every key with the same placeholders, translated', (locale) => {
    const table = manifest.locales[locale];
    expect(Object.keys(table).sort()).toEqual(Object.keys(en).sort());
    for (const [key, text] of Object.entries(table)) {
      expect(placeholders(text), `${locale} ${key}`).toEqual(placeholders(en[key]));
      // "Spam" is the German word too.
      if (locale !== 'en' && !(locale === 'de' && key === 'verdict.spam')) expect(text, `${locale} ${key}`).not.toBe(en[key]);
    }
  });

  it('every key the code uses and every settings label exists', () => {
    const src = readFileSync(path.join(process.cwd(), 'spam-score', 'src', 'index.js'), 'utf8');
    const used = [...src.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]);
    for (const v of ['clean', 'suspicious', 'spam']) used.push(`verdict.${v}`);
    expect(used.filter((k) => !(k in en))).toEqual([]);
    for (const field of Object.values(manifest.settingsSchema)) expect(en[field.label]).toBeTruthy();
    // The admin page shows the description as it is, so it is text, not a key.
    expect(manifest.description).toMatch(/ /);
    expect(manifest.description in en).toBe(false);
  });
});
