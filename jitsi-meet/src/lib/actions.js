// "Add Jitsi meeting" in the event form and "Join as moderator" in the
// event's details, drawn by the calendar itself (api.ui.setActions): no
// frame. The calendar shows Add only on an event without a meeting link and
// Join only on one with a link on the Jitsi server, without asking the
// plugin (notMeetingLink / hasMeetingLink).
//
// The link that goes into the event is the plain room link: the event and
// its invitations reach every attendee. The organizer joins as moderator
// with "Join as moderator", which asks the sidecar for a short-lived token
// for them alone and opens the room in a new tab; that link is never stored.

import { isHostedRoom, stripPluginToken, withoutJwt } from './links.js';

export const FORM = 'calendar-event-actions';
export const DETAIL = 'calendar-event-detail';
export const ADD = 'add';
export const JOIN = 'join';
/** Storage key of the Jitsi server's address, learnt from the sidecar's links. */
export const SERVER_KEY = 'server';

/** The origin of a room link ("https://meet.example"), or null. */
export function serverOf(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

/** The form's button, in the user's language: only on an event without a meeting link. */
export function formActions(t) {
  return [{ id: ADD, label: t('action.add'), icon: 'video', notMeetingLink: '*' }];
}

/**
 * The details' button: only on an event whose meeting link is on the Jitsi
 * server. Until the plugin has seen a link of the sidecar's, any meeting
 * link counts and a click on another service's says there is no Jitsi room.
 */
export function detailActions(t, server) {
  return [{ id: JOIN, label: t('action.join'), icon: 'external-link', hasMeetingLink: server ? `${server}/` : '*' }];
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
    return { status: Number(response?.status) || 0, error: response?.ok ? api.i18n.t('error.failed') : errorText(response, api.i18n.t) };
  }
  const url = response.data.url;
  await remember(api, url);
  return { url };
}

/** Keep the server's address so Join shows on its rooms only, in every browser of the account. */
async function remember(api, url) {
  const server = serverOf(url);
  if (!server) return;
  try {
    if ((await api.storage.get(SERVER_KEY)) !== server) await api.storage.set(SERVER_KEY, server, { sync: true });
  } catch (err) {
    api.log.warn('could not keep the Jitsi server address', err);
  }
}

/**
 * A click on Add in the form. Resolves to what the form takes
 * (`{ virtualLocation }`) or undefined.
 */
export async function onFormAction(api, actionId, eventData = {}) {
  const t = (key, vars) => api.i18n.t(key, vars);
  const link = String(eventData?.virtualLocation ?? '').trim();

  if (actionId === ADD) {
    // A link is there already (one the calendar doesn't take for a meeting
    // link, or typed since): ask before replacing it.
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
  return undefined;
}

/** Whether the link is on the Jitsi server the sidecar makes links for. */
async function isOnServer(api, url) {
  const server = await Promise.resolve(api.storage.get(SERVER_KEY)).catch(() => null);
  return !!server && serverOf(url) === server;
}

/** A click on Join in the event's details: opens the room as moderator in a new tab. */
export async function onDetailAction(api, actionId, event = {}) {
  if (actionId !== JOIN) return;
  const t = (key, vars) => api.i18n.t(key, vars);
  const link = String(event?.virtualLocation ?? '').trim();
  // An event made with the plugin before 1.4.0 carries the organizer's token
  // in its link; the sidecar gets the room without it.
  const room = stripPluginToken(link) ?? link;
  const noRoom = () => api.ui.alert({ title: t('join.noRoomTitle'), message: t('join.noRoom') });
  // Without a JWT secret the sidecar makes rooms without a host tag, and
  // anyone may join them: it says itself which link it takes.
  const hosted = isHostedRoom(room);
  if (!hosted && !(await isOnServer(api, room))) {
    await noRoom();
    return;
  }
  const { url, status, error } = await post(api, { action: 'join', url: withoutJwt(room) });
  // Not a room of the server, or (with a secret) one nobody can host.
  if (status === 400 || (status === 403 && !hosted)) await noRoom();
  else if (error) api.toast.error(status === 403 ? t('join.notOrganizer') : error);
  else await api.ui.openExternalUrl(url);
}
