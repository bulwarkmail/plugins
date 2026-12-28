import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import * as plugin from '../src/index.js';
import { errorText } from '../src/lib/actions.js';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'jitsi-meet', 'manifest.json'), 'utf8'));
const b64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const fakeToken = (claims) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(claims)}.signature`;
const ROOM = 'https://meet.example/planning-1a2b3c4d-0123456789abcdef';

async function setup(handlers = {}, opts = {}, stored = {}) {
  const api = fakeApi({ translations: manifest.locales, handlers, ...opts });
  for (const [key, value] of Object.entries(stored)) await api.storage.set(key, value);
  await plugin.activate(api);
  const click = (actionId, eventData = {}) => plugin.hooks.onAction({ surface: 'calendar-event-actions', actionId, context: { eventData } });
  const clickDetail = (actionId, event = {}) => plugin.hooks.onAction({ surface: 'calendar-event-detail', actionId, context: { event } });
  const actionsOf = (surface) => api.calls('ui.setActions').filter((c) => c.args[0] === surface).at(-1)?.args[1];
  return { api, click, clickDetail, actionsOf };
}

describe('event buttons', () => {
  it('are declared as data for the calendar to draw, in the user\'s language, with no frame', async () => {
    const { actionsOf } = await setup({}, { locale: 'de' });
    expect(plugin.slots).toBeUndefined();
    expect(actionsOf('calendar-event-actions')).toEqual([
      { id: 'add', label: 'Jitsi-Besprechung hinzufügen', icon: 'video', notMeetingLink: '*' },
    ]);
    expect(actionsOf('calendar-event-detail')).toEqual([
      { id: 'join', label: 'Als Moderator beitreten', icon: 'external-link', hasMeetingLink: '*' },
    ]);
  });

  it('offers Join only on rooms of the Jitsi server once it knows the server', async () => {
    const { actionsOf } = await setup({}, {}, { server: 'https://meet.example' });
    expect(actionsOf('calendar-event-detail')[0].hasMeetingLink).toBe('https://meet.example/');
  });

  it('learns the server from the first room it adds, for every browser of the account', async () => {
    const { api, click, actionsOf } = await setup({ 'http.post': async () => ({ ok: true, status: 200, data: { url: 'https://meet.example/abc' } }) });
    const sets = [];
    const set = api.storage.set;
    api.storage.set = async (...args) => { sets.push(args); return set(...args); };
    await click('add', { title: 'Planning' });
    expect(sets).toEqual([['server', 'https://meet.example', { sync: true }]]);
    expect(actionsOf('calendar-event-detail')[0].hasMeetingLink).toBe('https://meet.example/');
  });

  it('answers Add with the new room link for the form\'s meeting link field', async () => {
    const { api, click } = await setup({ 'http.post': async () => ({ ok: true, status: 200, data: { url: 'https://meet.example/abc' } }) });
    expect(await click('add', { title: 'Planning' })).toEqual({ virtualLocation: 'https://meet.example/abc' });
    expect(api.calls('http.post')[0].args).toEqual(['/api/jitsi', { eventTitle: 'Planning' }]);
  });

  it('names an untitled meeting in the user\'s language', async () => {
    const { api, click } = await setup({ 'http.post': async () => ({ ok: true, status: 200, data: { url: 'https://meet.example/abc' } }) }, { locale: 'de' });
    await click('add', {});
    expect(api.calls('http.post')[0].args[1]).toEqual({ eventTitle: 'Besprechung' });
  });

  it('never puts a token into the event, even when an old sidecar sends one', async () => {
    const token = fakeToken({ iss: 'bulwark-webmail', aud: 'jitsi' });
    const { click } = await setup({ 'http.post': async () => ({ ok: true, status: 200, data: { url: `https://meet.example/abc?jwt=${token}` } }) });
    expect(await click('add', { title: 'Planning' })).toEqual({ virtualLocation: 'https://meet.example/abc' });
  });

  it('asks before replacing a link the event has, and keeps it on Cancel', async () => {
    const { api, click } = await setup({ 'ui.confirm': async () => false });
    expect(await click('add', { title: 'Planning', location: 'https://zoom.example/j/1' })).toBeUndefined();
    expect(api.calls('ui.confirm')[0].args[0].title).toBe('Replace the meeting link?');
    expect(api.calls('http.post')).toHaveLength(0);
  });

  it('says what to do when the server has no sidecar, without the raw HTTP error', async () => {
    const { api, click } = await setup({ 'http.post': async () => ({ ok: false, status: 404, data: { error: 'Not Found' } }) });
    expect(await click('add', { title: 'Planning' })).toBeUndefined();
    const [message] = api.calls('toast.error')[0].args;
    expect(message).toBe('Jitsi isn’t set up on this server. Ask your administrator to set up the Jitsi sidecar.');
    expect(message).not.toMatch(/HTTP|404/);
  });

  it('tells sign-in trouble from other failures', () => {
    const t = (k) => k;
    expect(errorText({ status: 401 }, t)).toBe('error.signIn');
    expect(errorText({ status: 500 }, t)).toBe('error.failed');
    expect(errorText({ status: 502 }, t)).toBe('error.notSetUp');
  });

  it('joins as moderator from the event\'s details in a new tab, and stores nothing in the event', async () => {
    const { api, clickDetail } = await setup({ 'http.post': async () => ({ ok: true, status: 200, data: { url: `${ROOM}?jwt=host-token` } }) });
    expect(await clickDetail('join', { virtualLocation: ROOM })).toBeUndefined();
    expect(api.calls('http.post')[0].args).toEqual(['/api/jitsi', { action: 'join', url: ROOM }]);
    expect(api.calls('ui.openExternalUrl')[0].args).toEqual([`${ROOM}?jwt=host-token`]);
  });

  it('has no Join in the form any more', async () => {
    const { api, click } = await setup({ 'http.post': async () => ({ ok: true, status: 200, data: { url: `${ROOM}?jwt=t` } }) });
    expect(await click('join', { virtualLocation: ROOM })).toBeUndefined();
    expect(api.calls('http.post')).toHaveLength(0);
  });

  it('explains Join on an event without a Jitsi room made here', async () => {
    const { api, clickDetail } = await setup();
    await clickDetail('join', { virtualLocation: 'https://zoom.example/j/1' });
    expect(api.calls('ui.alert')[0].args[0].title).toBe('No Jitsi meeting yet');
    expect(api.calls('http.post')).toHaveLength(0);
  });

  it('joins a room without a host tag on the Jitsi server, as the sidecar makes them without a secret', async () => {
    const plain = 'https://meet.example/planning-1a2b3c4d';
    const { api, clickDetail } = await setup({ 'http.post': async () => ({ ok: true, status: 200, data: { url: plain } }) }, {}, { server: 'https://meet.example' });
    await clickDetail('join', { virtualLocation: plain });
    expect(api.calls('ui.openExternalUrl')[0].args).toEqual([plain]);
    expect(api.calls('ui.alert')).toHaveLength(0);
  });

  it('explains Join when the sidecar does not take the link, or nobody can host the room', async () => {
    for (const status of [400, 403]) {
      const { api, clickDetail } = await setup({ 'http.post': async () => ({ ok: false, status, data: {} }) }, {}, { server: 'https://meet.example' });
      await clickDetail('join', { virtualLocation: 'https://meet.example/old-room' });
      expect(api.calls('ui.alert')[0].args[0].title).toBe('No Jitsi meeting yet');
      expect(api.calls('toast.error')).toHaveLength(0);
    }
  });

  it('tells an attendee that only the organizer can join as moderator', async () => {
    const { api, clickDetail } = await setup({ 'http.post': async () => ({ ok: false, status: 403, data: {} }) });
    await clickDetail('join', { virtualLocation: ROOM });
    expect(api.calls('toast.error').map((c) => c.args[0])).toEqual(['Only the person who added this meeting can join it as moderator.']);
    for (const [locale, table] of Object.entries(manifest.locales)) expect(table['join.notOrganizer'], locale).toBeTruthy();
  });

  it('joins a room whose link still has the token an earlier version put in, without that token', async () => {
    const token = fakeToken({ iss: 'bulwark-webmail', aud: 'jitsi' });
    const { api, clickDetail } = await setup({ 'http.post': async () => ({ ok: true, status: 200, data: { url: `${ROOM}?jwt=t` } }) });
    await clickDetail('join', { virtualLocation: `${ROOM}?jwt=${token}` });
    expect(api.calls('http.post')[0].args).toEqual(['/api/jitsi', { action: 'join', url: ROOM }]);
  });

  it('asks for no permission it does not use', () => {
    expect(manifest.permissions).not.toContain('calendar:write');
    expect(manifest.minAppVersion).toBe('1.24.0');
  });
});
