// Every official plugin names and describes itself in each language it ships,
// under the keys the webmail reads for Settings, the More panel, toasts and
// notices: plugin.name and plugin.description. Without them a German user
// sees the English name and description everywhere.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pluginFolders } from '../check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// A test aid for plugin authors, in English only.
const ENGLISH_ONLY = new Set(['slot-showcase']);

const manifests = pluginFolders()
  .filter((dir) => !ENGLISH_ONLY.has(dir))
  .map((dir) => [dir, JSON.parse(readFileSync(path.join(ROOT, dir, 'manifest.json'), 'utf8'))]);

describe('plugin names and descriptions', () => {
  it('covers the official plugins', () => {
    expect(manifests.length).toBeGreaterThan(25);
  });

  it.each(manifests)('%s describes itself in every language it ships', (dir, manifest) => {
    const tables = manifest.locales ?? {};
    const languages = Object.keys(tables);
    expect(languages.length, dir).toBeGreaterThan(1);
    expect(tables.en?.['plugin.description'], `${dir} en`).toBe(manifest.description);
    const named = languages.some((lang) => tables[lang]['plugin.name']);
    if (named) expect(tables.en['plugin.name'], `${dir} en`).toBe(manifest.name);
    for (const lang of languages) {
      const description = tables[lang]['plugin.description'];
      expect(typeof description === 'string' && description.trim().length > 0, `${dir} ${lang}`).toBe(true);
      if (named) expect(tables[lang]['plugin.name']?.trim(), `${dir} ${lang} name`).toBeTruthy();
      if (lang !== 'en') expect(description, `${dir} ${lang} is translated`).not.toBe(manifest.description);
    }
  });
});
