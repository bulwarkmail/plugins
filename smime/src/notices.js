// The verdict on an S/MIME message as reader notices the host draws
// (onReaderNotices, api.ui.setReaderNotices): one per line bannerRows
// gives, with the tone and icon, the line as the title and the button the
// line offers (certificate details, Unlock now, Try again).

import { bannerRows } from './ui.js';

const TONE = { success: 'success', warning: 'warning', destructive: 'danger', info: 'info' };

/** Still at work for this opening: the notice spins. */
const inProgress = (status) => status?.inProgress === true || status?.decryptionError === 'os-pending';

/** The notices for a verify status; [] for none. */
export function noticesFor(status, t) {
  if (!status) return [];
  const busy = inProgress(status);
  return bannerRows(status, { t }).slice(0, 3).map((row, i) => {
    const actions = [];
    if (row.action === 'unlock') actions.push({ id: 'unlock', label: t('banner.unlockNow'), icon: 'lock-open', primary: true });
    if (row.action === 'retry') actions.push({ id: 'retry', label: t(row.actionLabel ?? 'banner.tryAgain'), icon: row.actionLabel ? 'lock-open' : 'refresh', primary: true });
    if (row.details) actions.push({ id: 'details', label: t('banner.showDetails') });
    return {
      id: `smime-${i}`,
      tone: TONE[row.tone] || 'info',
      icon: row.icon,
      title: row.text,
      ...(actions.length ? { actions } : {}),
      ...(busy && i === 0 ? { busy: true } : {}),
    };
  });
}

/** A first guess from the Content-Type, until the render hook has the verdict. */
export function guessFromHeaders(email, detectSmime) {
  const ct = email?.headers && (email.headers['Content-Type'] || email.headers['content-type']);
  const det = detectSmime(Array.isArray(ct) ? ct[0] : ct);
  if (det.type === 'enveloped-data') return { isEncrypted: true, inProgress: true };
  if (det.type === 'signed-data' || det.type === 'detached-sig') return { isSigned: true };
  return null;
}
