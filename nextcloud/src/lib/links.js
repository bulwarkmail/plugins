// Share links as the webmail's file links: a row per file with a Download
// button, in one block at the end of the message (api.composer.addFileLinks).

import { formatDay, formatSize } from './format.js';

/** Nextcloud's address that downloads a share at once: a file as it is, a folder as a ZIP, after the password if it has one. */
export function downloadUrl(shareUrl) {
  return `${String(shareUrl).replace(/\/+$/, '')}/download`;
}

/** A share as a file link, with size, expiry and (when wanted) the password in the sender's language. */
export function fileLink(t, link, locale) {
  const details = [];
  if (link.size) details.push(formatSize(link.size, locale));
  if (link.expireDate) details.push(t('links.until', { date: formatDay(link.expireDate, locale) }));
  if (link.password && link.includePassword) details.push(t('links.password', { password: link.password }));
  return { name: link.name, url: downloadUrl(link.url), ...(details.length ? { details: details.join(', ') } : {}) };
}
