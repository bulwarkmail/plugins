// What happens after the "From Nextcloud" picker closes. The picker frame
// attaches copies itself (api.composer.attach with the click's composerId);
// share links go into the block of files at the end of the message, where
// the user can take each one out again.

import { errorText } from './errors.js';
import { getConnection } from './connection.js';
import { fileLink } from './links.js';
import { NEXTCLOUD, themeOf } from './theme.js';

export async function applyPickerResult(api, result, composerId) {
  const t = api.i18n.t;
  if (!result || typeof result !== 'object') return { attached: 0, links: 0 };
  if (result.action === 'attach') {
    const attached = Number(result.attached) || 0;
    if (attached) api.toast.success(t('composer.attached', { count: attached }));
    return { attached, links: 0 };
  }
  if (result.action === 'links' && Array.isArray(result.links) && result.links.length) {
    try {
      const conn = await getConnection(api).catch(() => null);
      const links = result.links.map((link) => fileLink(t, link, api.i18n.getLocale()));
      const added = await api.composer.addFileLinks(composerId, links, conn ? await themeOf(api, conn) : NEXTCLOUD);
      if (!added) return { attached: 0, links: 0 };
    } catch (err) {
      api.toast.error(errorText(t, err));
      return { attached: 0, links: 0 };
    }
    api.toast.success(t('composer.linksInserted', { count: result.links.length }));
    return { attached: 0, links: result.links.length };
  }
  return { attached: 0, links: 0 };
}
