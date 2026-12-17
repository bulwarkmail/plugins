// What this server and this copy of the plugin allow, as api.host.features
// says it. Every webmail the plugin runs on (1.24.0 and later) has the
// assistant's host calls; these flags say whether one can be used here:
//   answerInvitation  the plugin was granted calendar:respond
//   filterRules       the mail server has Sieve
//   changeSettings    the plugin was granted settings:change
//   files             the webmail has a file store
//   sidePanel         the administrator lets the plugin offer the app side panel
//   mailQuery         the search with totals

export const CAPS = ['answerInvitation', 'filterRules', 'changeSettings', 'files', 'sidePanel', 'mailQuery'];

/** Whether `flag` is on (and, when given, the method `ns.fn` exists). */
export function has(api, flag, method) {
  if (api?.host?.features?.[flag] !== true) return false;
  if (!method) return true;
  const [ns, fn] = method.split('.');
  return typeof api?.[ns]?.[fn] === 'function';
}

/** Every flag of CAPS as a boolean. */
export function caps(api) {
  return Object.fromEntries(CAPS.map((flag) => [flag, has(api, flag)]));
}
