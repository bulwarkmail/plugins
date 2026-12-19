// What the plugin is told: the administrator's two settings (the folder and
// the keyword prefix, which must match the job that brings the mail back) and
// the user's own (time zone, the hours of the quick choices).
import { normalizePrefix } from './keyword.js';
import { browserZone, isZone } from './time.js';

export const DEFAULT_FOLDER = 'Snooze';

/** The admin's settings, with the defaults where there are none. */
export async function readConfig(api) {
  let admin = {};
  try {
    admin = (await api.config?.get?.()) ?? {};
  } catch (error) {
    // The permission may be missing, or the page never saved: the defaults do.
    api.log.warn('no admin settings, using the defaults', error?.message ?? error);
  }
  const folder = String(admin.folder ?? '').trim();
  return {
    folder: folder || DEFAULT_FOLDER,
    prefix: normalizePrefix(admin.keywordPrefix),
  };
}

const hour = (value, fallback) => (Number.isInteger(value) && value >= 0 && value <= 23 ? value : fallback);

/**
 * The user's preferences. The time zone is the plugin's own setting, else the
 * one the user chose in Bulwark where this version tells it, else the browser's.
 */
export function readPrefs(api) {
  const settings = api.plugin?.settings ?? {};
  const own = String(settings.timeZone ?? '').trim();
  const host = typeof api.i18n?.timeZone === 'string' ? api.i18n.timeZone : '';
  const zone = [own, host].find((name) => name && isZone(name)) ?? browserZone();
  return {
    zone,
    // The name in the plugin's own setting when Intl does not know it, so the
    // dialog can say that it is not used.
    badZone: own && !isZone(own) ? own : '',
    morningHour: hour(settings.morningHour, 8),
    eveningHour: hour(settings.eveningHour, 18),
    locale: api.i18n?.dateLocale ?? api.i18n?.locale ?? 'en',
  };
}
