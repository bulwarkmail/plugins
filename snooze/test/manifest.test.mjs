import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import locales from '../locales.json' with { type: 'json' };
import manifest from '../manifest.json' with { type: 'json' };

// This suite reads nothing outside the plugin folder, so it also passes in a
// copy of the folder alone (as in bulwarkmail/plugins).
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

// The languages that ship in the manifest.
const SHIPPED = ['de', 'en'];
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('the manifest', () => {
  it('follows the rules the host checks at install', () => {
    expect(manifest.id).toMatch(/^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/);
    expect(manifest.name.length).toBeLessThanOrEqual(100);
    expect(manifest.author.length).toBeLessThanOrEqual(200);
    expect(manifest.description.length).toBeLessThanOrEqual(2000);
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/);
    expect(manifest.minAppVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(['ui-extension', 'sidebar-app', 'hook']).toContain(manifest.type);
    expect(manifest.entrypoint).toBe('index.js');
  });

  it('asks only for permissions it uses, all of them known', () => {
    const known = ['email:read', 'email:write', 'ui:message-list', 'ui:toolbar', 'ui:observe'];
    expect(manifest.permissions).not.toContain('admin:config');
    expect(new Set(manifest.permissions).size).toBe(manifest.permissions.length);
    for (const p of manifest.permissions) expect(known).toContain(p);
    // Nothing that sends, forwards or reads attachments, no network.
    for (const p of manifest.permissions) expect(p).not.toMatch(/send|forward|blob|http|crypto|files|contacts|calendar/);
  });

  it('declares settings the way the host reads them', () => {
    for (const [key, field] of Object.entries(manifest.settingsSchema)) {
      expect(key).toMatch(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
      expect(['boolean', 'string', 'number', 'select']).toContain(field.type);
      expect(field.label).toBeTruthy();
      expect(typeof field.default).toBe(field.type === 'number' ? 'number' : 'string');
      if (field.type === 'number') {
        expect(field.default).toBeGreaterThanOrEqual(field.min);
        expect(field.default).toBeLessThanOrEqual(field.max);
      }
    }
    for (const [key, field] of Object.entries(manifest.configSchema)) {
      expect(key).toMatch(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
      expect(['string', 'secret', 'boolean', 'number', 'select']).toContain(field.type);
      expect(field.label).toBeTruthy();
    }
  });

  it('has the admin settings the code reads, with the defaults the code uses', () => {
    expect(Object.keys(manifest.configSchema).sort()).toEqual(['folder', 'keywordPrefix']);
    expect(manifest.configSchema.folder.default).toBe('Snooze');
    expect(manifest.configSchema.keywordPrefix.default).toBe('snooze-');
    expect(Object.keys(manifest.settingsSchema).sort()).toEqual(['eveningHour', 'morningHour', 'timeZone']);
    expect(manifest.settingsSchema.morningHour.default).toBe(8);
    expect(manifest.settingsSchema.eveningHour.default).toBe(18);
  });

  it('carries the texts of locales.json', () => {
    expect(manifest.locales).toEqual(locales);
  });
});

describe('the translations', () => {
  const en = manifest.locales.en;

  it('ship for English and German only', () => {
    expect(Object.keys(manifest.locales).sort()).toEqual(SHIPPED);
  });

  it('are within the limits of the host', () => {
    expect(Object.keys(manifest.locales).length).toBeLessThanOrEqual(64);
    for (const table of Object.values(manifest.locales)) expect(Object.keys(table).length).toBeLessThanOrEqual(2000);
  });

  for (const tag of SHIPPED.filter((t) => t !== 'en')) {
    it(`${tag} has the same keys as English, no empty text, and the same placeholders`, () => {
      const table = manifest.locales[tag];
      expect(Object.keys(table).sort()).toEqual(Object.keys(en).sort());
      for (const [key, text] of Object.entries(table)) {
        expect(typeof text, `${tag} ${key}`).toBe('string');
        expect(text.trim(), `${tag} ${key} is empty`).not.toBe('');
        expect(placeholders(text), `${tag} ${key}: placeholders`).toEqual(placeholders(en[key]));
      }
    });
  }

  it('have a text in a language other than English wherever English has one (nothing left untranslated)', () => {
    // A key that stays the same as English in a language is allowed for words
    // that really are the same ("Date" in a language that borrows it), so
    // count rather than forbid: a table that is mostly English is a mistake.
    for (const tag of SHIPPED.filter((t) => t !== 'en')) {
      const same = Object.keys(en).filter((key) => manifest.locales[tag][key] === en[key]);
      expect(same.length, `${tag} left ${same.join(', ')} in English`).toBeLessThan(8);
    }
  });

  it('are written with the placeholders the code passes', () => {
    expect(placeholders(en['dialog.intro.many'])).toEqual(['count']);
    expect(placeholders(en['dialog.preview'])).toEqual(['when']);
    expect(placeholders(en['toast.snoozed'])).toEqual(['when']);
    expect(placeholders(en['toast.partial'])).toEqual(['done', 'failed', 'total']);
    expect(placeholders(en['toast.noFolder'])).toEqual(['folder']);
    expect(placeholders(en['badge.title'])).toEqual(['when']);
    expect(placeholders(en['dialog.badZone'])).toEqual(['used', 'zone']);
  });

  it('are the keys the code asks for, and every key is used', () => {
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.js')) files.push(full);
      }
    };
    walk(SRC);
    const source = files.map((f) => readFileSync(f, 'utf8')).join('\n');
    // Every string in the source that looks like a key of one of our groups:
    // t('toast.failed'), but also t(change ? 'dialog.titleChange' : 'dialog.title').
    const asked = new Set([...source.matchAll(/'((?:settings|action|dialog|toast|badge)\.[A-Za-z.]+)'/g)].map((m) => m[1]));
    // dialog.quick.<id> is built from the id of a quick choice.
    for (const id of ['evening', 'tomorrow', 'nextMonday', 'nextWeek']) asked.add(`dialog.quick.${id}`);
    expect(source).toContain('dialog.quick.${c.id}');
    for (const key of asked) expect(Object.keys(en), `the code asks for ${key}`).toContain(key);

    // The settings labels and plugin metadata are keys too, read by the host.
    for (const key of ['plugin.name', 'plugin.description']) asked.add(key);
    for (const field of Object.values(manifest.settingsSchema)) if (field.label.includes('.')) asked.add(field.label);
    for (const key of Object.keys(en)) expect([...asked], `${key} is not used`).toContain(key);
  });
});
