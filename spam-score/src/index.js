/**
 * Spam Score — surfaces the spam-filter verdict inside a message's
 * "More details" panel.
 *
 * This plugin is a showcase for two extension points:
 *
 *   1. The `email-details-section` slot. The host mounts this slot under each
 *      category of the expanded "More details" panel (and once more as a
 *      brand-new bottom category). Each mount passes a `category` string —
 *      'recipients_routing', 'authentication_security', 'identifiers_threading',
 *      'message_properties', 'mailing_list', or `null` for the new bottom
 *      section. Our `shouldShow` picks exactly one of those so the section
 *      appears in a single place.
 *
 *   2. Reading raw headers. The `EmailReadView` handed to email slots now
 *      carries `headers` (the parsed header map) and `source` (the full
 *      message source). We read the spam-filter headers straight off
 *      `email.headers` — no host-side parsing of spam scores required.
 *
 * The slot component is a pure renderer: everything it needs arrives in
 * `props` (the email view + the category). It never calls the plugin API.
 */

import { createElement as h } from 'react';
import { Badge, Icon, Row, Stack, Text } from '@plugin-host/ui';

// ─── Header access ────────────────────────────────────────────

// Headers arrive as Record<string, string | string[]>. Names can be
// canonical-cased ("X-Spam-Status"); look them up case-insensitively and
// collapse multi-valued headers to their first occurrence.
function getHeader(headers, name) {
  if (!headers) return undefined;
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) {
      const v = headers[key];
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

function toNumber(raw) {
  if (raw == null) return undefined;
  const m = String(raw).match(/-?\d+(?:\.\d+)?/);
  if (!m) return undefined;
  const n = parseFloat(m[0]);
  return Number.isFinite(n) ? n : undefined;
}

// ─── Spam parsing ─────────────────────────────────────────────
//
// Understands the common emitters: SpamAssassin (X-Spam-Status / -Score /
// -Level / -Flag) and Rspamd (X-Rspamd-Score / X-Spamd-Result), plus the AI
// verdict of Stalwart's spam filter: X-Spam-AI in current releases, X-Spam-LLM
// in older ones.

// Stalwart's X-Spam-AI header, e.g.
//   "transactional; p=0.90; confidence=0.88; model=qwen3-8b; tier=1"
// with an optional reason="..." at the end. Read into the same verdict and
// explanation as X-Spam-LLM. A failed lookup ('error; tier=1; error="..."')
// gives no verdict.
// "unsolicited sales" → "Unsolicited sales".
function sentenceCase(text) {
  return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
}

function parseSpamAi(raw) {
  const parts = String(raw).replace(/\r?\n/g, '').split(';').map((p) => p.trim());
  const category = parts[0] || '';
  if (!/^[\w.:/@+-]+$/.test(category) || category.toLowerCase() === 'error') return null;
  const reason = parts.find((p) => /^reason=/i.test(p));
  return {
    verdict: sentenceCase(category.replace(/_/g, ' ')),
    explanation: reason ? reason.slice(7).replace(/^"|"$/g, '').replace(/\s+/g, ' ').trim() : '',
  };
}

function parseSpam(headers) {
  if (!headers) return null;

  const status = getHeader(headers, 'X-Spam-Status');
  const scoreH = getHeader(headers, 'X-Spam-Score');
  const level = getHeader(headers, 'X-Spam-Level');
  const flag = getHeader(headers, 'X-Spam-Flag');
  const rspamdScore = getHeader(headers, 'X-Rspamd-Score');
  const spamdResult = getHeader(headers, 'X-Spamd-Result');
  const rspamdAction =
    getHeader(headers, 'X-Rspamd-Action') || getHeader(headers, 'X-Spam-Action');
  const llmH = getHeader(headers, 'X-Spam-LLM');
  const aiH = getHeader(headers, 'X-Spam-AI');

  // Nothing recognisable → don't render.
  if (!status && scoreH == null && level == null && flag == null &&
      rspamdScore == null && spamdResult == null && rspamdAction == null && !llmH && !aiH) {
    return null;
  }

  // Score + threshold. SpamAssassin's X-Spam-Status looks like
  //   "No, score=-0.25 required=5.0 tests=..." ; Rspamd's X-Spamd-Result like
  //   "default: False [1.50 / 15.00]".
  let score;
  let required;
  if (status) {
    const sm = status.match(/score=\s*(-?\d+(?:\.\d+)?)/i);
    if (sm) score = parseFloat(sm[1]);
    const rm = status.match(/required=\s*(-?\d+(?:\.\d+)?)/i);
    if (rm) required = parseFloat(rm[1]);
  }
  if (score == null && scoreH != null) score = toNumber(scoreH);
  if (score == null && rspamdScore != null) score = toNumber(rspamdScore);
  if ((score == null || required == null) && spamdResult) {
    const br = spamdResult.match(/\[\s*(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)\s*\]/);
    if (br) {
      if (score == null) score = parseFloat(br[1]);
      if (required == null) required = parseFloat(br[2]);
    }
  }

  // Star level: SpamAssassin emits one '*' per whole point of score.
  let stars;
  if (level != null) {
    const s = String(level).replace(/[^*]/g, '');
    if (s.length > 0) stars = s.length;
  }
  if (stars == null && typeof score === 'number' && score > 0) {
    stars = Math.min(15, Math.floor(score));
  }

  // AI verdict header: "LEGITIMATE (reason)" / "SPAM (reason)" / "SUSPICIOUS (...)".
  let llm = null;
  if (llmH) {
    const m = String(llmH).trim().match(/^(LEGITIMATE|SPAM|SUSPICIOUS)\s*(?:\((.+)\))?\s*$/i);
    if (m) llm = { verdict: m[1].toUpperCase(), explanation: (m[2] || '').trim() };
  }
  // Its categories (PHISHING, TRANSACTIONAL, ...) don't move the verdict below:
  // Stalwart already counts them in the score.
  if (!llm && aiH) llm = parseSpamAi(aiH);

  // Overall verdict. Explicit flags win; then score-vs-threshold; then the AI
  // header; otherwise treat as clean.
  let verdict = 'clean';
  const flagYes = /^(yes|true)/i.test(String(flag || '')) ||
    /^\s*yes\b/i.test(String(status || ''));
  const actionBad = /reject|add header|rewrite subject|quarantine|spam/i.test(
    String(rspamdAction || ''),
  );
  if (flagYes || actionBad) {
    verdict = 'spam';
  } else if (typeof score === 'number' && typeof required === 'number') {
    if (score >= required) verdict = 'spam';
    else if (score >= required * 0.6) verdict = 'suspicious';
  }
  if (verdict === 'clean' && llm) {
    if (llm.verdict === 'SPAM') verdict = 'spam';
    else if (llm.verdict === 'SUSPICIOUS') verdict = 'suspicious';
  }

  return {
    score,
    required,
    stars,
    verdict,
    action: rspamdAction ? String(rspamdAction).trim() : undefined,
    llm,
    // Keep the raw status line so we can show users the exact header we read.
    raw: status || spamdResult || (scoreH != null ? `X-Spam-Score: ${scoreH}` : undefined),
  };
}

// ─── Presentation ─────────────────────────────────────────────
//
// Drawn with the app's UI kit, in the style of the details panel around it:
// a small caps heading, then label / value rows; the verdict is a status
// badge in the theme's success, warning or danger colour.

const VERDICT_TONE = { clean: 'success', suspicious: 'warning', spam: 'danger' };
const VERDICT_LABEL = { clean: 'Clean', suspicious: 'Suspicious', spam: 'Spam' };

// The panel's label column is 7rem wide; the kit has no definition-list
// row, so the label gets that width here (layout only, no colours).
const LABEL_COLUMN = { width: '7rem', flexShrink: 0 };

function Field(label, value) {
  return h(Row, { key: label, gap: 4, wrap: false, align: 'baseline' },
    h('div', { style: LABEL_COLUMN }, h(Text, { size: 'xs', tone: 'muted' }, label)),
    h('div', { style: { minWidth: 0 } }, value));
}

/** The rows for a parsed verdict, as [label, value-element]. Exported for tests. */
export function spamRows(spam) {
  const rows = [];
  rows.push(['Verdict', h(Badge, { tone: VERDICT_TONE[spam.verdict] || 'neutral' }, VERDICT_LABEL[spam.verdict] || spam.verdict)]);
  if (typeof spam.score === 'number') {
    const threshold = typeof spam.required === 'number' ? ` / ${spam.required.toFixed(2)} threshold` : '';
    rows.push(['Score', h(Text, null, `${spam.score.toFixed(2)}${threshold}`)]);
  }
  if (typeof spam.stars === 'number' && spam.stars > 0) rows.push(['Level', h(Text, null, '★'.repeat(spam.stars))]);
  if (spam.action) rows.push(['Action', h(Text, null, spam.action)]);
  if (spam.llm) {
    rows.push(['AI verdict', h(Row, { gap: 2, wrap: false, align: 'center' },
      h(Icon, { name: 'brain', size: 'sm' }),
      h(Text, null, spam.llm.explanation ? `${spam.llm.verdict} · ${spam.llm.explanation}` : spam.llm.verdict))]);
  }
  // The exact header we parsed — proof we're reading raw source.
  if (spam.raw) rows.push(['Header', h(Text, { size: 'xs' }, spam.raw)]);
  return rows;
}

export function SpamSection(props) {
  const email = props && props.email;
  const spam = email ? parseSpam(email.headers) : null;
  if (!spam) return null;
  return h(Stack, { gap: 2 },
    h(Text, { size: 'xs', tone: 'muted', weight: 'semibold' }, 'SPAM ANALYSIS'),
    h(Stack, { gap: 1 }, ...spamRows(spam).map(([label, value]) => Field(label, value))));
}

// ─── Slot wiring ──────────────────────────────────────────────

// Background-side settings snapshot, captured in activate(). shouldShow runs
// in the background iframe, so it can read these synchronously.
let settings = {};

// Decide the single category this section renders under. The host mounts the
// slot once per category; we return true for exactly one of them so we don't
// show up six times.
function shouldShow(extraProps) {
  const email = extraProps && extraProps.email;
  if (!email) return false;

  const spam = parseSpam(email.headers);
  if (!spam) return false;
  if (settings.showWhenClean === false && spam.verdict === 'clean') return false;

  // `category` is null for the dedicated bottom section, or one of the named
  // categories. Prefer the Authentication & Security category when the user
  // asked for it AND that category exists on this message — its mount only
  // renders when the message has auth results, so fall back to our own bottom
  // section otherwise. Returning true for exactly one category avoids
  // rendering the section twice.
  const category = extraProps.category == null ? null : String(extraProps.category);
  const auth = email.auth;
  const authPresent = !!(auth && (auth.spf || auth.dkim || auth.dmarc || auth.iprev));
  const target = settings.placeUnderSecurity && authPresent ? 'authentication_security' : null;
  return category === target;
}

export const slots = {
  'email-details-section': {
    component: SpamSection,
    shouldShow,
    order: 60,
  },
};

// ─── Activate (one-shot init) ─────────────────────────────────

export async function activate(api) {
  settings = api.plugin.settings || {};
  api.log.info('Spam Score plugin activated');
}
