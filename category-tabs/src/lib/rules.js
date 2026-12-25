// The tabs, their rules and the two ways of sorting mail into them:
//   - search: each tab is a JMAP Email filter the host runs when the list
//     opens. Nothing on the mail changes.
//   - sieve: a section of the account's Sieve script sets a `$category-<id>`
//     keyword when mail arrives, and each tab lists its keyword. Sieve can
//     also test headers (List-Unsubscribe, Precedence), which Stalwart's
//     search can't.
// Pure functions only, shared by the background and the settings frame.

/** Tab ids the plugin ships; the first is the tab for everything else. */
export const BUILT_IN = ['primary', 'social', 'promotions', 'updates'];

/** Icons a tab can have: Tabler names the host draws without loading the full set. */
export const ICONS = [
  'inbox', 'users', 'tag', 'bell', 'receipt', 'package', 'credit-card', 'building-store',
  'rss', 'calendar', 'plane', 'building', 'home', 'star', 'flag', 'message-circle',
];

/** The tag colours the host draws (ColorSwatchPicker keys, base row). */
export const COLOURS = ['red', 'orange', 'amber', 'yellow', 'lime', 'green', 'teal', 'cyan', 'blue', 'indigo', 'purple', 'pink', 'gray'];

// Senders and subject words are matched the way Stalwart searches: whole
// words of the sender's name and address, whole words of the subject.

const SOCIAL_SENDERS = [
  'facebookmail.com', 'facebook.com', 'instagram.com', 'linkedin.com', 'linkedinmail.com',
  'x.com', 'twitter.com', 'reddit.com', 'redditmail.com', 'youtube.com', 'nextdoor.com',
  'meetup.com', 'bsky.app', 'discord.com', 'discoursemail.com', 'mastodon.social', 'xing.com',
];
const SOCIAL_SUBJECTS = [
  'tagged you', 'mentioned you', 'commented on', 'friend request', 'new follower', 'followed you',
  'wants to connect', 'invited you to connect', 'hat dich markiert', 'hat dich erwähnt', 'Freundschaftsanfrage',
];

const PROMOTION_SENDERS = [
  'deals', 'offers', 'promo', 'promotions', 'marketing', 'newsletter', 'angebote',
  'sendgrid.net', 'mailchimp', 'mcsv.net', 'rsgsv.net', 'mcdlv.net', 'mailgun', 'sparkpostmail',
  'klaviyo', 'mktomail', 'hubspotemail', 'createsend', 'mandrillapp', 'sailthru', 'constantcontact',
];
const PROMOTION_SUBJECTS = ['sale', 'discount', 'coupon', 'deal', 'limited time', 'Rabatt', 'Gutschein', 'Sonderangebot'];

const UPDATE_SENDERS = ['noreply', 'no-reply', 'notifications', 'billing'];
const UPDATE_SUBJECTS = [
  'receipt', 'invoice', 'your order', 'order confirmation', 'shipped', 'delivery', 'tracking',
  'verification code', 'password reset', 'sign-in', 'payment', 'statement', 'renewal',
  'Rechnung', 'Bestellung', 'Sendung', 'Zahlung', 'Bestätigung',
];

/** The tabs a new user starts with. */
export function defaultConfig() {
  return {
    mode: 'search',
    tabs: [
      { id: 'primary', label: '', icon: 'inbox', color: '', enabled: true, isDefault: true, senders: [], subjects: [], bulkMarkers: false },
      { id: 'social', label: '', icon: 'users', color: '', enabled: true, senders: [...SOCIAL_SENDERS], subjects: [...SOCIAL_SUBJECTS], bulkMarkers: false },
      { id: 'promotions', label: '', icon: 'tag', color: '', enabled: true, senders: [...PROMOTION_SENDERS], subjects: [...PROMOTION_SUBJECTS], bulkMarkers: true },
      { id: 'updates', label: '', icon: 'bell', color: '', enabled: true, senders: [...UPDATE_SENDERS], subjects: [...UPDATE_SUBJECTS], bulkMarkers: false },
    ],
  };
}

// Names 1.x stored for the built-in tabs (it saved the translated name).
// Those are not the user's own names, so they follow the language again.
const OLD_DEFAULT_NAMES = new Set(['primary', 'social', 'promotions', 'updates', 'allgemein', 'soziale netzwerke', 'werbung', 'benachrichtigungen']);

const toTabler = (icon) => String(icon || '').replace(/^tabler:/, '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

const cleanList = (list) => {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const value = String(raw ?? '').trim();
    if (value && !out.some((v) => v.toLowerCase() === value.toLowerCase())) out.push(value.slice(0, 120));
  }
  return out.slice(0, 200);
};

/**
 * A stored config made valid: known mode, one default tab, icons from the
 * list, colours from the palette, rule lists without blanks. 1.x configs
 * (Lucide icon names, CSS colours, `order` numbers) come out in the same
 * order with the closest values.
 */
export function normalizeConfig(stored) {
  if (!stored || !Array.isArray(stored.tabs) || stored.tabs.length === 0) return defaultConfig();
  const tabs = [...stored.tabs]
    .filter((t) => t && typeof t.id === 'string' && /^[a-z0-9-]{1,32}$/.test(t.id))
    .map((t, i) => ({ t, i }))
    .sort((a, b) => (Number(a.t.order ?? a.i) - Number(b.t.order ?? b.i)) || a.i - b.i)
    .map(({ t }) => {
      const icon = toTabler(t.icon);
      const label = String(t.label ?? '').trim().slice(0, 40);
      const builtIn = BUILT_IN.includes(t.id);
      return {
        id: t.id,
        label: builtIn && OLD_DEFAULT_NAMES.has(label.toLowerCase()) ? '' : label,
        icon: ICONS.includes(icon) ? icon : (builtIn ? defaultConfig().tabs.find((d) => d.id === t.id).icon : 'tag'),
        color: COLOURS.includes(t.color) ? t.color : '',
        enabled: t.enabled !== false,
        ...(t.isDefault ? { isDefault: true } : {}),
        ...(builtIn ? {} : { custom: true }),
        senders: cleanList(t.senders),
        subjects: cleanList(t.subjects),
        bulkMarkers: !!t.bulkMarkers,
      };
    });
  const seen = new Set();
  const unique = tabs.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
  if (!unique.some((t) => t.isDefault)) unique.unshift(defaultConfig().tabs[0]);
  let defaults = 0;
  for (const t of unique) if (t.isDefault && ++defaults > 1) delete t.isDefault;
  return { mode: stored.mode === 'sieve' ? 'sieve' : 'search', tabs: unique.slice(0, 12) };
}

/** A tab's name in the user's language, or the one they gave it. */
export function tabLabel(tab, t) {
  if (tab.label) return tab.label;
  if (BUILT_IN.includes(tab.id)) return t(`tab.${tab.id}`);
  return t('tab.new_name');
}

export function keywordFor(tab) {
  return `$category-${tab.id}`;
}

/** Every keyword the plugin may have put on mail. */
export function keywordsOf(config) {
  return config.tabs.filter((t) => !t.isDefault).map(keywordFor);
}

/**
 * The JMAP filter that matches a tab's rules in search mode, or null without
 * rules. Header tests are left out: Stalwart's search doesn't index them.
 */
export function ruleQuery(tab) {
  const conditions = [];
  for (const s of tab.senders || []) conditions.push({ from: s });
  for (const s of tab.subjects || []) conditions.push({ subject: s });
  if (conditions.length === 0) return null;
  return conditions.length === 1 ? conditions[0] : { operator: 'OR', conditions };
}

/** A tab's query with the user's per-sender moves on top. */
export function withOverrides(tabId, base, overrides) {
  const add = [];
  const remove = [];
  for (const [sender, target] of Object.entries(overrides || {})) {
    (target === tabId ? add : remove).push({ from: sender });
  }
  let query = base;
  if (add.length > 0) {
    query = query ? { operator: 'OR', conditions: [query, ...add] } : (add.length === 1 ? add[0] : { operator: 'OR', conditions: add });
  }
  if (query && remove.length > 0) {
    query = { operator: 'AND', conditions: [query, { operator: 'NOT', conditions: remove }] };
  }
  return query;
}

/** The api.tabs.set payload. */
export function buildTabDefs(config, overrides, t) {
  const tabs = [];
  config.tabs.forEach((tab, index) => {
    if (!tab.enabled) return;
    const base = {
      id: tab.id,
      label: tabLabel(tab, t),
      icon: tab.icon || undefined,
      color: tab.color || undefined,
      order: (index + 1) * 10,
    };
    if (tab.isDefault) {
      tabs.push(base);
      return;
    }
    if (config.mode === 'sieve') {
      tabs.push({ ...base, keyword: keywordFor(tab) });
      return;
    }
    const query = withOverrides(tab.id, ruleQuery(tab), overrides);
    if (query) tabs.push({ ...base, query });
  });
  return tabs;
}

// ─── Sieve ─────────────────────────────────────────────────────

export const SIEVE_BEGIN = '# BEGIN category-tabs (managed by the Inbox Category Tabs plugin)';
export const SIEVE_END = '# END category-tabs';
const SIEVE_REQUIRE = 'require ["imap4flags"];';

const sieveList = (items) => items.map((s) => JSON.stringify(s)).join(', ');

export function buildSieveSection(config, overrides) {
  const rules = [];
  const pinsFor = (tabId) => Object.entries(overrides || {}).filter(([, to]) => to === tabId).map(([s]) => s);

  // Senders moved to the default tab beat every rule: an empty block ends the chain.
  const defaultTab = config.tabs.find((t) => t.isDefault && t.enabled);
  const defaultPins = defaultTab ? pinsFor(defaultTab.id) : [];
  if (defaultPins.length > 0) rules.push(`if header :contains "from" [${sieveList(defaultPins)}] { }`);

  for (const tab of config.tabs.filter((t) => t.enabled && !t.isDefault)) {
    const tests = [];
    const senders = [...(tab.senders || []), ...pinsFor(tab.id)];
    if (senders.length > 0) tests.push(`header :contains "from" [${sieveList(senders)}]`);
    if ((tab.subjects || []).length > 0) tests.push(`header :contains "subject" [${sieveList(tab.subjects)}]`);
    if (tab.bulkMarkers) {
      tests.push('exists "list-unsubscribe"');
      tests.push('header :contains "precedence" ["bulk", "list"]');
    }
    if (tests.length === 0) continue;
    const test = tests.length === 1 ? tests[0] : `anyof (\n    ${tests.join(',\n    ')}\n)`;
    rules.push(`elsif ${test} {\n    setflag "${keywordFor(tab)}";\n}`);
  }

  if (rules.length === 0) return '';
  rules[0] = rules[0].replace(/^elsif/, 'if');
  return `${SIEVE_BEGIN}\n${rules.join('\n')}\n${SIEVE_END}`;
}

export function hasSieveSection(script) {
  return String(script ?? '').includes(SIEVE_BEGIN);
}

/** The plugin's section as `script` has it, '' without one. */
export function sieveSectionOf(script) {
  const text = String(script ?? '').replace(/\r\n/g, '\n');
  const begin = text.indexOf(SIEVE_BEGIN);
  if (begin === -1) return '';
  const end = text.indexOf(SIEVE_END, begin);
  return end === -1 ? text.slice(begin) : text.slice(begin, end + SIEVE_END.length);
}

const SECTION_RE = /^#[ \t]*BEGIN[ \t]+(\S+)[ \t]+\(managed by [^\r\n]*\)[ \t]*\r?$[\s\S]*?^#[ \t]*END[ \t]+\1[ \t]*\r?$/gm;

/** What a script does besides the plugins' sections; '' for comments and `require` only. */
function commandsOf(script) {
  return script.replace(SECTION_RE, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/#[^\r\n]*/g, '')
    .replace(/\brequire\s*(?:"[^"]*"|\[[^\]]*\])\s*;/g, '')
    .trim();
}

/** Whether `script` does nothing while `before` had filters or another plugin's section. */
export function isEmptied(script, before) {
  const [now, old] = [String(script ?? ''), String(before ?? '')];
  if (commandsOf(now)) return false;
  if (commandsOf(old)) return true;
  const others = (text) => [...text.matchAll(SECTION_RE)].filter(([section]) => !section.startsWith(SIEVE_BEGIN));
  return others(old).length > 0 && others(now).length === 0;
}

// What Bulwark 1.23 and older put before blocks it didn't write itself.
const EXTERNAL_HEADER_RE = /#[ \t]*---[ \t]*External rules \(managed outside Bulwark\)[ \t]*---[ \t]*\r?\n?\s*$/;

/**
 * The script with the plugin's section replaced, or taken out when `section`
 * is empty. Bulwark 1.23 and older read the section back as loose external
 * rules and lost its end marker; the section is always the last thing in
 * the script, so without an end marker it runs to the end.
 */
export function spliceSieveSection(script, section) {
  const text = String(script ?? '');
  const beginIdx = text.indexOf(SIEVE_BEGIN);
  const endIdx = beginIdx === -1 ? -1 : text.indexOf(SIEVE_END, beginIdx);
  let out = text;
  if (beginIdx !== -1) {
    const before = text.slice(0, beginIdx);
    const after = endIdx === -1 ? '' : text.slice(endIdx + SIEVE_END.length);
    out = after.trim() ? before + after : before.replace(EXTERNAL_HEADER_RE, '');
  }
  out = out.trimEnd();
  if (!section) return out ? `${out}\n` : '';
  // `require` must come before every other command (RFC 5228 3.2).
  if (!out.includes('"imap4flags"')) out = out ? `${SIEVE_REQUIRE}\n${out}` : SIEVE_REQUIRE;
  return `${out}\n\n${section}\n`;
}
