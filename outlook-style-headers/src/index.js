/**
 * Outlook-style Quote Headers
 *
 * Replaces the default reply/forward header with the Outlook layout:
 *
 *   From:    John Smith <john@example.com>
 *   Sent:    Friday, May 16, 2026 14:30
 *   To:      Linus <linus@example.com>
 *   Cc:      Others <others@example.com>
 *   Subject: Headers
 *
 *   <original message follows, no blockquote indent>
 *
 * Hook contract (set by the host in lib/quote-header.ts):
 *   onBuildQuoteHeader(current: QuoteHeader, ctx: QuoteHeaderContext)
 *     -> QuoteHeader | undefined
 *
 * Returning undefined falls through to the host default. We do that when the
 * "applyTo" setting opts out of this mode (reply / forward / both).
 *
 * The field names are in the user's language, as Outlook writes them, and
 * the time follows the 12 or 24 hour clock set in the webmail.
 */

let pluginApi = null;

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeText(s) {
  return String(s ?? '');
}

function joinAddresses(list) {
  if (!Array.isArray(list) || list.length === 0) return '';
  return list
    .filter((a) => a && a.email)
    .map((a) => (a.name ? `${a.name} <${a.email}>` : a.email))
    .join(', ');
}

function shouldApply(mode) {
  const setting = pluginApi?.plugin?.settings?.applyTo ?? 'both';
  if (setting === 'both') return true;
  if (setting === 'reply') return mode === 'reply' || mode === 'replyAll';
  if (setting === 'forward') return mode === 'forward';
  return true;
}

// Build the localized "Sent:" datetime. We deliberately use Intl rather than
// the host's date string so the long Outlook-style format ("Friday, May 16,
// 2026 14:30") survives even though the host passes only the short form.
export function formatSent(ctx, hour12, timeZone) {
  if (!ctx.receivedAt) return ctx.date || '';
  const d = new Date(ctx.receivedAt);
  if (isNaN(d.getTime())) return ctx.date || '';
  try {
    return new Intl.DateTimeFormat(ctx.locale || 'en', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      ...(typeof hour12 === 'boolean' ? { hour12 } : {}),
      ...(timeZone ? { timeZone } : {}),
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

export function buildOutlookHtml(ctx, opts) {
  const fromStr = ctx.from
    ? (ctx.from.name ? `${ctx.from.name} <${ctx.from.email}>` : ctx.from.email)
    : '';
  const sent = formatSent(ctx, opts.hour12, opts.timeZone);
  const l = opts.labels;
  const toStr = joinAddresses(ctx.to);
  const ccStr = joinAddresses(ctx.cc);
  const subject = ctx.subject || '';

  const labelOpen = opts.boldLabels ? '<strong>' : '';
  const labelClose = opts.boldLabels ? '</strong>' : '';
  const row = (label, value) =>
    value ? `<div>${labelOpen}${label}:${labelClose} ${escapeHtml(value)}</div>` : '';

  // This HTML goes out in the sent mail, so the rule colour has to read on
  // light and dark backgrounds in any client. A mid grey does; #ccc all but
  // vanished in dark mode, and currentColor/opacity is not honoured by
  // Outlook's Word renderer.
  const rule = opts.thinRuleAbove
    ? '<hr style="border:none;border-top:1px solid #999999;margin:12px 0">'
    : '';

  // The composer puts the quoted body right after the block, with no
  // blockquote (wrapInBlockquote: false) and a line of its own between them.
  return (
    rule +
    `<div style="font-family:inherit">` +
    row(l.from, fromStr) +
    row(l.sent, sent) +
    row(l.to, toStr) +
    (ccStr ? row(l.cc, ccStr) : '') +
    row(l.subject, subject) +
    `</div>`
  );
}

export function buildOutlookText(ctx, opts) {
  const fromStr = ctx.from
    ? (ctx.from.name ? `${ctx.from.name} <${ctx.from.email}>` : ctx.from.email)
    : '';
  const sent = formatSent(ctx, opts.hour12, opts.timeZone);
  const l = opts.labels;
  const toStr = joinAddresses(ctx.to);
  const ccStr = joinAddresses(ctx.cc);
  const subject = ctx.subject || '';

  const lines = [];
  if (fromStr) lines.push(`${l.from}: ${escapeText(fromStr)}`);
  if (sent) lines.push(`${l.sent}: ${escapeText(sent)}`);
  if (toStr) lines.push(`${l.to}: ${escapeText(toStr)}`);
  if (ccStr) lines.push(`${l.cc}: ${escapeText(ccStr)}`);
  if (subject) lines.push(`${l.subject}: ${escapeText(subject)}`);
  lines.push('');
  return lines.join('\n');
}

// ─── Hooks ───────────────────────────────────────────────────

export const hooks = {
  onBuildQuoteHeader(current, ctx) {
    if (!pluginApi || !ctx) return undefined;
    if (!shouldApply(ctx.mode)) return undefined;
    const t = (key) => escapeHtml(pluginApi.i18n.t(key));
    const opts = {
      boldLabels: pluginApi.plugin.settings.boldLabels !== false,
      thinRuleAbove: pluginApi.plugin.settings.thinRuleAbove !== false,
      hour12: pluginApi.i18n.hour12,
      timeZone: pluginApi.i18n.timeZone,
      labels: { from: t('header.from'), sent: t('header.sent'), to: t('header.to'), cc: t('header.cc'), subject: t('header.subject') },
    };
    return {
      html: buildOutlookHtml(ctx, opts),
      text: buildOutlookText(ctx, opts),
      wrapInBlockquote: false,
    };
  },
};

// ─── Activate ────────────────────────────────────────────────

export async function activate(api) {
  pluginApi = api;
}
