// The sidebar section: upcoming birthdays as rows the host draws
// (api.ui.setSidebarSection), like Folders and Tags, from the first paint of
// the next page load. The background builds it from the birthdays it reads
// anyway, so there is no frame and no second contact load.

import { upcomingBirthdays } from './contacts.js';
import { shortWhen, whenLine } from './format.js';
import { readSettings } from './settings.js';

/** Rows shown before "Show all". */
export const COLLAPSED_ROWS = 5;
/** The host draws at most 50 rows. */
const MAX_ROWS = 49;
export const MORE_ROW = 'more';
export const RETRY_ACTION = 'retry';

/** A row id the host takes (letters, digits, `-_.:`, up to 64) for a contact key. */
export function rowId(key) {
  return `b:${String(key).replace(/[^a-z0-9_.:-]/gi, '_').slice(0, 60)}`;
}

/**
 * What api.ui.setSidebarSection gets. `error` (a plain-words line) replaces
 * the rows while nothing could be read.
 */
export function sectionFor({ birthdays, today, settings, i18n, expanded = false, error = '' }) {
  const t = (key, vars) => i18n.t(key, vars);
  const base = { title: t('widget.title').slice(0, 40), order: 50 };
  if (error) {
    return { ...base, rows: [], empty: error, actions: [{ id: RETRY_ACTION, label: t('widget.retry'), icon: 'refresh' }] };
  }
  const { widgetDays } = readSettings(settings);
  const items = upcomingBirthdays(birthdays, today, widgetDays);
  const shown = expanded ? items.slice(0, MAX_ROWS) : items.slice(0, COLLAPSED_ROWS);
  const rows = shown.map((item) => {
    const when = whenLine(item, i18n);
    const hint = item.email ? t('greet.label', { name: item.name }) : t('greet.noAddress', { name: item.name });
    // The host draws a row's tooltip as one line.
    return { id: rowId(item.key), icon: 'cake', label: item.name, detail: shortWhen(item, i18n), title: `${when}. ${hint}` };
  });
  if (items.length > COLLAPSED_ROWS) {
    rows.push({
      id: MORE_ROW,
      icon: expanded ? 'chevron-up' : 'chevron-down',
      label: expanded ? t('widget.showFewer') : t('widget.showAll', { count: items.length }),
    });
  }
  return { ...base, rows, actions: [], empty: t('widget.empty') };
}
