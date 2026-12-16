/**
 * Spam Score: the spam filter's verdict as a row in a message's details,
 * drawn by the host like the panel's own rows (onEmailDetailRows), under
 * "Authentication & security" (or at the bottom when the panel doesn't show
 * that block for the message).
 *
 * The panel already shows the score and the AI verdict; this adds what they
 * mean together: Clean, Suspicious or Spam against the filter's threshold,
 * suspicious also when SPF, DKIM or DMARC failed, and the filter's action.
 */

import { judge } from './lib/spam.js';

let api = null;

const TONE = { clean: 'success', suspicious: 'warning', spam: 'danger' };

function number(value) {
  try {
    return new Intl.NumberFormat(api.i18n.getLocale?.() || 'en', { maximumFractionDigits: 1 }).format(value);
  } catch {
    return String(Math.round(value * 10) / 10);
  }
}

function list(items) {
  try {
    return new Intl.ListFormat(api.i18n.getLocale?.() || 'en', { type: 'conjunction' }).format(items);
  } catch {
    return items.join(', ');
  }
}

/** The detail rows for a message, or none. */
export function detailRows(email) {
  if (!api || !email) return [];
  const result = judge(email);
  if (!result) return [];
  if (api.plugin.settings?.showWhenClean === false && result.verdict === 'clean') return [];
  const t = (key, vars) => api.i18n.t(key, vars);
  const verdict = t(`verdict.${result.verdict}`);
  let value = verdict;
  if (result.failed.length > 0 && result.verdict === 'suspicious') {
    value = t('verdict.failed', { verdict, checks: list(result.failed) });
  } else if (typeof result.score === 'number' && typeof result.required === 'number') {
    value = t('verdict.score', { verdict, score: number(result.score), required: number(result.required) });
  }
  const rows = [{ label: t('row.verdict'), value, tone: TONE[result.verdict] }];
  // "no action" says nothing the verdict doesn't.
  if (result.action && !/^no action$/i.test(result.action)) rows.push({ label: t('row.action'), value: result.action, mono: true });
  return [{ id: 'spam', category: 'authentication_security', title: t('title'), rows }];
}

export const hooks = {
  onEmailDetailRows(_groups, { email } = {}) {
    return detailRows(email);
  },
};

export function activate(pluginApi) {
  api = pluginApi;
}
