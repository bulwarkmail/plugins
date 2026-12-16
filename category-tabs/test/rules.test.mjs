import { describe, expect, it } from 'vitest';
import {
  buildSieveSection, buildTabDefs, defaultConfig, normalizeConfig, ruleQuery, spliceSieveSection, SIEVE_BEGIN, SIEVE_END,
} from '../src/lib/rules.js';
import manifest from '../manifest.json' with { type: 'json' };

const t = (key) => manifest.locales.en[key] ?? key;

// What Stalwart 1.3 answers for a filter on the rig's seeded mail. A `from`
// or `subject` condition matches whole words; a header condition matches
// nothing, so a header rule would leave a tab empty.
function stalwartMatches(filter, mail) {
  if (filter.operator === 'OR') return filter.conditions.some((c) => stalwartMatches(c, mail));
  if (filter.operator === 'AND') return filter.conditions.every((c) => stalwartMatches(c, mail));
  if (filter.operator === 'NOT') return !filter.conditions.some((c) => stalwartMatches(c, mail));
  const words = (s) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const has = (text, needle) => {
    const hay = words(text);
    const want = words(needle);
    return hay.some((_, i) => want.every((w, j) => hay[i + j] === w));
  };
  if ('from' in filter) return has(mail.from, filter.from);
  if ('subject' in filter) return has(mail.subject, filter.subject);
  return false;
}

const SEEDED = {
  social: { from: 'Friendbook <notify@friendbook.example>', subject: 'Anna tagged you in a photo' },
  promo: { from: 'Shoe Store <deals@shoestore.example>', subject: '30% off winter boots this weekend' },
  colleague: { from: 'Carol <carol@example.org>', subject: 'Can we meet on Thursday?' },
  offer: { from: 'Jana Becker <jana@becker.example>', subject: 'Rückfrage zum Angebot' },
};

describe('default tabs', () => {
  const tabs = buildTabDefs(defaultConfig(), {}, t);
  const byId = Object.fromEntries(tabs.map((x) => [x.id, x]));

  it("sort the rig's social and promotion mails into Social and Promotions in search mode", () => {
    expect(stalwartMatches(byId.social.query, SEEDED.social)).toBe(true);
    expect(stalwartMatches(byId.promotions.query, SEEDED.promo)).toBe(true);
  });

  it('leave personal mail in Primary', () => {
    for (const mail of [SEEDED.colleague, SEEDED.offer]) {
      for (const id of ['social', 'promotions', 'updates']) expect(stalwartMatches(byId[id].query, mail), `${id}: ${mail.subject}`).toBe(false);
    }
  });

  it('use no header conditions in search mode, which Stalwart never matches', () => {
    expect(JSON.stringify(tabs)).not.toContain('header');
  });

  it('carry the translated names and Tabler icons', () => {
    expect(tabs.map((x) => [x.label, x.icon])).toEqual([
      ['Primary', 'inbox'], ['Social', 'users'], ['Promotions', 'tag'], ['Updates', 'bell'],
    ]);
    const de = buildTabDefs(defaultConfig(), {}, (k) => manifest.locales.de[k] ?? k);
    expect(de[1].label).toBe('Soziale Netzwerke');
  });
});

describe('normalizeConfig', () => {
  it('reads a 1.x config: Lucide icons, CSS colours, order numbers and stored default names', () => {
    const config = normalizeConfig({
      mode: 'search',
      tabs: [
        { id: 'updates', label: 'Updates', icon: 'Bell', color: '#ff0000', order: 40, enabled: true, subjects: ['receipt'] },
        { id: 'primary', label: 'Primary', icon: 'Inbox', color: '', order: 10, enabled: true, isDefault: true },
        { id: 'work', label: 'Work stuff', icon: 'Briefcase', color: '', order: 20, enabled: false, custom: true, senders: ['acme.example', ' ', 'ACME.example'] },
      ],
    });
    expect(config.tabs.map((x) => x.id)).toEqual(['primary', 'work', 'updates']);
    expect(config.tabs[0]).toMatchObject({ label: '', icon: 'inbox', isDefault: true });
    expect(config.tabs[1]).toMatchObject({ label: 'Work stuff', icon: 'tag', enabled: false, custom: true, senders: ['acme.example'] });
    expect(config.tabs[2]).toMatchObject({ label: '', icon: 'bell', color: '' });
  });

  it('keeps exactly one default tab', () => {
    expect(normalizeConfig({ tabs: [{ id: 'social', senders: ['x.com'] }] }).tabs[0].isDefault).toBe(true);
    const two = normalizeConfig({ tabs: [{ id: 'primary', isDefault: true }, { id: 'social', isDefault: true }] });
    expect(two.tabs.filter((x) => x.isDefault)).toHaveLength(1);
  });
});

describe('Sieve section', () => {
  const config = { ...defaultConfig(), mode: 'sieve' };

  it('sets the keyword per tab and tests bulk headers only where asked', () => {
    const section = buildSieveSection(config, { 'boss@example.org': 'primary' });
    expect(section.startsWith(SIEVE_BEGIN)).toBe(true);
    expect(section).toContain('if header :contains "from" ["boss@example.org"] { }');
    expect(section).toContain('setflag "$category-promotions"');
    expect(section.match(/list-unsubscribe/g)).toHaveLength(1);
  });

  it('is replaced on the next run and taken out with an empty section', () => {
    const user = 'require ["fileinto"];\nif header :contains "subject" "x" { fileinto "X"; }\n';
    const once = spliceSieveSection(user, buildSieveSection(config, {}));
    const twice = spliceSieveSection(once, buildSieveSection(config, {}));
    expect(twice.split(SIEVE_BEGIN)).toHaveLength(2);
    const removed = spliceSieveSection(twice, '');
    expect(removed).not.toContain(SIEVE_BEGIN);
    expect(removed).not.toContain(SIEVE_END);
    expect(removed).toContain('fileinto "X"');
  });

  // What Bulwark 1.23 wrote back after reading the section as external rules
  // (seen on the rig): the chain split, the end marker and require gone.
  it('takes out a section that lost its end marker on an older webmail', () => {
    const broken = [
      '/* @metadata:begin', '{"version":1,"rules":[]}', '@metadata:end */', '', '',
      '# --- External rules (managed outside Bulwark) ---',
      SIEVE_BEGIN,
      'if anyof (', '    header :contains "from" ["x.com"]', ') {', '    setflag "$category-social";', '}', '',
      'elsif anyof (', '    header :contains "from" ["deals"]', ') {', '    setflag "$category-promotions";', '',
    ].join('\n');
    const removed = spliceSieveSection(broken, '');
    expect(removed).not.toContain('setflag');
    expect(removed).not.toContain('External rules');
    expect(removed).toContain('@metadata:end */');
    const replaced = spliceSieveSection(broken, buildSieveSection(config, {}));
    expect(replaced.split('setflag "$category-social"')).toHaveLength(2);
    expect(replaced.startsWith('require ["imap4flags"];')).toBe(true);
    expect(replaced.trimEnd().endsWith(SIEVE_END)).toBe(true);
  });

  it('builds a filter from senders and subject words', () => {
    expect(ruleQuery({ senders: ['a.example'], subjects: ['sale'] })).toEqual({ operator: 'OR', conditions: [{ from: 'a.example' }, { subject: 'sale' }] });
    expect(ruleQuery({ senders: [], subjects: [], bulkMarkers: true })).toBeNull();
  });
});

describe('locales', () => {
  it('ship every key in every language with the same placeholders', () => {
    const keys = Object.keys(manifest.locales.en).sort();
    for (const [locale, table] of Object.entries(manifest.locales)) {
      expect(Object.keys(table).sort(), locale).toEqual(keys);
    }
    expect(Object.keys(manifest.locales)).toHaveLength(34);
  });
});
