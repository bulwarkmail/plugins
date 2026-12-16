// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { cleanup } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { makeFormat, POSITION_TO_SLOT, sectionFor } from '../src/lib/agenda.js';

// jsdom gives import.meta.url an http scheme; tests run from the repo root.
const DIR = path.join(process.cwd(), 'calendar-agenda');
const raw = readFileSync(path.join(DIR, 'manifest.json'), 'utf8');
const manifest = JSON.parse(raw);
const WEBMAIL_LOCALES = ['ar', 'ca', 'cs', 'da', 'de', 'en', 'es', 'fa', 'fr', 'he', 'hu', 'it', 'ja', 'ko', 'lv', 'mn', 'nb', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'tr', 'uk', 'zh', 'zh-TW'];
const en = manifest.locales.en;
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
// "Agenda" is the right word in several languages.
const MAY_MATCH_ENGLISH = ['header.title', 'settings.minutes'];

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory()
    ? sourceFiles(path.join(dir, d.name))
    : d.name.endsWith('.js') ? [path.join(dir, d.name)] : []));
}

afterEach(cleanup);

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
    const same = Object.keys(en).filter((k) => manifest.locales[locale][k] === en[k] && !MAY_MATCH_ENGLISH.includes(k));
    expect(same, locale).toEqual([]);
  });

  it('every key the code uses exists', () => {
    const used = new Set();
    for (const file of sourceFiles(path.join(DIR, 'src'))) {
      for (const m of readFileSync(file, 'utf8').matchAll(/\bt\(\s*'([^']+)'/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThanOrEqual(8);
    expect([...used].filter((k) => !(k in en))).toEqual([]);
  });

  it('user setting labels and position choices are translation keys, so Settings shows them translated', () => {
    for (const field of Object.values(manifest.settingsSchema)) {
      expect(en[field.label], field.label).toBeTruthy();
      if (field.description) expect(en[field.description], field.description).toBeTruthy();
      if (field.unit) expect(en[field.unit], field.unit).toBeTruthy();
      for (const option of field.options ?? []) expect(en[option.label], option.label).toBeTruthy();
    }
    // The stored values stay the English names the slot wiring reads.
    expect(manifest.settingsSchema.position.options.map((o) => o.value).sort()).toEqual(Object.keys(POSITION_TO_SLOT).sort());
    // Two places, two German words.
    const de = manifest.locales.de;
    expect(de['position.left']).not.toBe(de['position.panel']);
    expect(JSON.stringify(manifest.locales)).not.toMatch(/reload/i);
  });

  it('is written as real characters, not \\u escapes', () => {
    expect(raw).not.toMatch(/\\u[0-9a-fA-F]{4}/);
  });
});

// A made-up language whose every string is "‹key›" (plus the placeholders):
// any text still hard-coded in English shows up as a failed lookup here.
const pseudo = Object.fromEntries(Object.entries(en).map(([k, v]) => [k, [`‹${k}›`, ...placeholders(v).map((p) => `{${p}}`)].join(' ')]));
const NOW = () => new Date(2026, 9, 14, 9, 0);

function fmt() {
  const api = fakeApi({ locale: 'xx', translations: { en, xx: pseudo }, timeZone: 'Europe/Berlin' });
  return makeFormat(api, NOW);
}

describe('the agenda in another language', () => {
  it('names today, tomorrow, all-day and untitled events from the locale', () => {
    const f = fmt();
    const section = sectionFor({ events: [
      { id: 'd', title: '', allDay: true, date: '2026-10-14', days: 1 },
      { id: 'b', title: 'Offsite', allDay: true, date: '2026-10-15', days: 1 },
    ] }, f, 7);
    expect(section.title).toBe('‹header.title›');
    expect(section.rows.map((r) => [r.group, r.label, r.detail])).toEqual([
      ['‹day.today›', '‹event.untitled›', '‹event.all_day›'],
      ['‹day.tomorrow›', 'Offsite', '‹event.all_day›'],
    ]);
  });

  it.each([
    ['empty', { events: [] }, '‹state.empty› 7'],
    ['signed out', { events: [], error: 'unauth' }, '‹state.unauth›'],
    ['failing', { events: [], error: 'failed' }, '‹state.failed›'],
  ])('says it is %s in the locale', (_name, state, text) => {
    expect(sectionFor(state, fmt(), 7).empty).toBe(text);
  });
});
