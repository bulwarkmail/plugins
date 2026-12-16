// Reads the spam filter's headers: SpamAssassin (X-Spam-Status, -Score,
// -Level, -Flag), Rspamd (X-Rspamd-Score, X-Spamd-Result, X-Rspamd-Action)
// and the AI verdict of Stalwart's spam filter (X-Spam-AI, X-Spam-LLM in older
// releases), plus the sender checks of the message.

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

export function parseSpam(headers) {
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
    verdict,
    action: rspamdAction ? String(rspamdAction).trim() : undefined,
    llm,
  };
}


// Sender checks that failed hard: a message that fails them reads as
// suspicious even with a low score.
const SPF_BAD = new Set(['fail', 'permerror']);
const DKIM_BAD = new Set(['fail', 'permerror']);
const DMARC_BAD = new Set(['fail', 'permerror']);

/** The sender checks of a message that failed: 'SPF', 'DKIM', 'DMARC'. */
export function failedChecks(auth) {
  if (!auth) return [];
  const out = [];
  if (auth.spf && SPF_BAD.has(auth.spf.result)) out.push('SPF');
  if (auth.dkim && DKIM_BAD.has(auth.dkim.result)) out.push('DKIM');
  if (auth.dmarc && DMARC_BAD.has(auth.dmarc.result)) out.push('DMARC');
  return out;
}

/**
 * The verdict for a message: the spam filter's, made at least suspicious
 * when sender checks failed. Null when the message has no spam headers.
 */
export function judge(email) {
  const spam = parseSpam(email?.headers);
  if (!spam) return null;
  const failed = failedChecks(email?.auth);
  if (spam.verdict === 'clean' && failed.length > 0) return { ...spam, verdict: 'suspicious', failed };
  return { ...spam, failed };
}
