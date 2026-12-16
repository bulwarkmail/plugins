// The host api, in the background and in every slot iframe. The bundle is
// evaluated with `require('@plugin-host')`; unit tests set a fake one.

let hostApi = null;
try {
  // eslint-disable-next-line no-undef
  hostApi = typeof require === 'function' ? require('@plugin-host') : null;
} catch {
  hostApi = null;
}

export function getApi() {
  return hostApi;
}

export function setApi(api) {
  hostApi = api;
}

export function t(key, vars) {
  return hostApi ? hostApi.i18n.t(key, vars) : key;
}

/**
 * The user's language as a locale tag that also carries the 12 or 24 hour
 * clock picked in the webmail's settings ("en-u-hc-h23"), so every time the
 * plugin writes follows that setting and not the language's habit.
 */
export function locale() {
  let tag = 'en';
  try {
    tag = hostApi?.i18n?.getLocale?.() || 'en';
  } catch { /* keep en */ }
  const twelve = hostApi?.i18n?.hour12;
  if (typeof twelve !== 'boolean') return tag;
  try {
    return Intl.getCanonicalLocales(`${tag.split('-u-')[0]}-u-hc-${twelve ? 'h12' : 'h23'}`)[0];
  } catch {
    return tag;
  }
}

/** The time zone picked in the webmail's settings, or null. */
export function userZone() {
  try {
    return hostApi?.i18n?.timeZone || null;
  } catch {
    return null;
  }
}
