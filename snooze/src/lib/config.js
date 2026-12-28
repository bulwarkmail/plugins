// What the plugin is told: the administrator's two settings (the folder and
// the keyword prefix, which must match the job that brings the mail back) and
// the user's own (time zone, the hours of the quick choices).
import { normalizePrefix } from './keyword.js';
import { browserZone, isZone } from './time.js';

export const DEFAULT_FOLDER = 'Snooze';

/** The admin's settings as the plugin uses them, with the defaults where there are none. */
export function configOf(admin) {
  const folder = String(admin?.folder ?? '').trim();
  return {
    folder: folder || DEFAULT_FOLDER,
    prefix: normalizePrefix(admin?.keywordPrefix),
    /** Whether the admin has saved any. */
    saved: Object.keys(admin ?? {}).length > 0,
  };
}

/**
 * The admin's settings now. When they can't be read, `last`, the ones read before: mail
 * snoozed under another prefix or folder than the job's would never come back.
 */
export async function readConfig(api, last = null) {
  try {
    const now = configOf(await api.config?.get?.());
    // Bulwark also answers "none" when the server refused the request.
    return last?.saved && !now.saved ? last : now;
  } catch (error) {
    api.log.warn('could not read the admin settings', error?.message ?? error);
    return last;
  }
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
    // The 12 or 24 hour clock chosen in Bulwark, whatever the language.
    hour12: api.i18n?.hour12,
  };
}
