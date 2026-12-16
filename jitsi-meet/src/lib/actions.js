// "Add Jitsi meeting" and "Join as moderator" in the event form, drawn by
// the form itself (api.ui.setActions on calendar-event-actions): no frame.
//
// The link that goes into the event is the plain room link: the event and
// its invitations reach every attendee. The organizer joins as moderator
// with "Join as moderator", which asks the sidecar for a short-lived token
// for them alone and opens the room in a new tab; that link is never stored.

import { isHostedRoom, stripPluginToken, withoutJwt } from './links.js';

export const SURFACE = 'calendar-event-actions';
export const ADD = 'add';
export const JOIN = 'join';

/** The buttons, in the user's language. */
export function eventActions(t) {
  return [
    { id: ADD, label: t('action.add'), icon: 'video' },
    { id: JOIN, label: t('action.join'), icon: 'external-link' },
  ];
}

/** Why the sidecar call failed, in words the user can act on. */
export function errorText(response, t) {
  const status = Number(response?.status) || 0;
  // No sidecar behind /api/jitsi: the route is the webmail's own 404, or the
  // proxy can't reach it.
  if (status === 404 || status === 502 || status === 503 || status === 504) return t('error.notSetUp');
  if (status === 401 || status === 403) return t('error.signIn');
  return t('error.failed');
}

async function post(api, body) {
  let response;
  try {
    response = await api.http.post('/api/jitsi', body);
  } catch (err) {
    api.log.warn('jitsi sidecar call failed', err);
    return { error: api.i18n.t('error.notSetUp') };
  }
  if (!response?.ok || !response.data?.url) {
    api.log.warn('jitsi sidecar answered', response?.status, response?.data?.error);
    return { error: response?.ok ? api.i18n.t('error.failed') : errorText(response, api.i18n.t) };
  }
  return { url: response.data.url };
}

/**
 * A click on one of the buttons. Resolves to what the form takes
 * (`{ virtualLocation }`) or undefined.
 */
export async function onEventAction(api, actionId, eventData = {}) {
  const t = (key, vars) => api.i18n.t(key, vars);
  const link = String(eventData?.virtualLocation ?? '').trim();

  if (actionId === ADD) {
    // A link is there already: ask before replacing it.
    if (link || /https?:\/\//i.test(String(eventData?.location ?? ''))) {
      const ok = await api.ui.confirm({ title: t('replace.title'), message: t('replace.message'), confirmLabel: t('replace.confirm') });
      if (!ok) return undefined;
    }
    const title = String(eventData?.title ?? '').trim() || t('defaultTitle');
    const { url, error } = await post(api, { eventTitle: title });
    if (error) {
      api.toast.error(error);
      return undefined;
    }
    // A sidecar older than 1.4.0 still adds the organizer's token.
    return { virtualLocation: withoutJwt(url) };
  }

  if (actionId === JOIN) {
    // An event made with a plugin before 1.4.0 carries the organizer's token
    // in its link: take it out, so saving sends attendees the clean link.
    const clean = stripPluginToken(link);
    const room = clean ?? link;
    if (!isHostedRoom(room)) {
      await api.ui.alert({ title: t('join.noRoomTitle'), message: t('join.noRoom') });
      return clean ? { virtualLocation: clean } : undefined;
    }
    const { url, error } = await post(api, { action: 'join', url: withoutJwt(room) });
    if (error) api.toast.error(error);
    else await api.ui.openExternalUrl(url);
    return clean ? { virtualLocation: clean } : undefined;
  }
  return undefined;
}
