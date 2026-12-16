import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import * as plugin from '../src/index.js';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'outlook-style-headers', 'manifest.json'), 'utf8'));

const ctx = {
  mode: 'reply',
  locale: 'en-US',
  receivedAt: '2026-12-16T13:01:00Z',
  from: { name: 'Bob', email: 'bob@example.org' },
  to: [{ name: 'Alice', email: 'alice@example.org' }],
  cc: [],
  subject: 'Plans',
};

async function header({ locale = 'en', timeFormat = '24h', settings = {} } = {}) {
  const api = fakeApi({ locale, timeFormat, timeZone: 'UTC', settings, translations: manifest.locales });
  await plugin.activate(api);
  return plugin.hooks.onBuildQuoteHeader({}, ctx);
}

describe('outlook-style quote header', () => {
  it('writes the time on the webmail\'s 24 hour clock, also in an English that writes 12 hour times', async () => {
    const { text } = await header({ timeFormat: '24h' });
    expect(text).toMatch(/^Sent: Wednesday, December 16, 2026 at 13:01$/m);
    const twelve = await header({ timeFormat: '12h' });
    expect(twelve.text).toMatch(/1:01\s?PM/);
  });

  it('names the fields in the user\'s language, as Outlook does', async () => {
    const { text, html } = await header({ locale: 'de' });
    expect(text.split('\n').map((l) => l.split(':')[0])).toEqual(['Von', 'Gesendet', 'An', 'Betreff', '']);
    expect(html).toContain('<strong>Betreff:</strong> Plans');
  });

  it('ends without an empty line of its own, the composer adds one', async () => {
    const { html } = await header();
    expect(html.endsWith('</div>')).toBe(true);
    expect(html).not.toContain('<br>');
  });

  it('leaves forwards alone when set to replies only', async () => {
    const api = fakeApi({ settings: { applyTo: 'reply' }, translations: manifest.locales });
    await plugin.activate(api);
    expect(plugin.hooks.onBuildQuoteHeader({}, { ...ctx, mode: 'forward' })).toBeUndefined();
  });

  it('names its choices in every language', () => {
    for (const [locale, table] of Object.entries(manifest.locales)) {
      for (const o of manifest.settingsSchema.applyTo.options) expect(table[o.label], `${locale} ${o.label}`).toBeTruthy();
    }
  });
});
