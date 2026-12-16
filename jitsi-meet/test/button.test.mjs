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

function setup(handlers = {}, opts = {}) {
  const api = fakeApi({ translations: manifest.locales, handlers, ...opts });
  plugin.activate(api);
  const click = (actionId, eventData = {}) => plugin.hooks.onAction({ surface: 'calendar-event-actions', actionId, context: { eventData } });
  return { api, click };
}

describe('event form buttons', () => {
  it('are declared as data for the form to draw, in the user\'s language, with no frame', () => {
    const { api } = setup({}, { locale: 'de' });
    expect(plugin.slots).toBeUndefined();
    const [surface, actions] = api.calls('ui.setActions')[0].args;
    expect(surface).toBe('calendar-event-actions');
    expect(actions).toEqual([
      { id: 'add', label: 'Jitsi-Besprechung hinzufügen', icon: 'video' },
      { id: 'join', label: 'Als Moderator beitreten', icon: 'external-link' },
    ]);
  });

  it('answers Add with the new room link for the form\'s meeting link field', async () => {
    const { api, click } = setup({ 'http.post': async () => ({ ok: true, status: 200, data: { url: 'https://meet.example/abc' } }) });
    expect(await click('add', { title: 'Planning' })).toEqual({ virtualLocation: 'https://meet.example/abc' });
    expect(api.calls('http.post')[0].args).toEqual(['/api/jitsi', { eventTitle: 'Planning' }]);
  });

  it('names an untitled meeting in the user\'s language', async () => {
    const { api, click } = setup({ 'http.post': async () => ({ ok: true, status: 200, data: { url: 'https://meet.example/abc' } }) }, { locale: 'de' });
    await click('add', {});
    expect(api.calls('http.post')[0].args[1]).toEqual({ eventTitle: 'Besprechung' });
  });

  it('never puts a token into the event, even when an old sidecar sends one', async () => {
    const token = fakeToken({ iss: 'bulwark-webmail', aud: 'jitsi' });
    const { click } = setup({ 'http.post': async () => ({ ok: true, status: 200, data: { url: `https://meet.example/abc?jwt=${token}` } }) });
    expect(await click('add', { title: 'Planning' })).toEqual({ virtualLocation: 'https://meet.example/abc' });
  });

  it('asks before replacing a link the event has, and keeps it on Cancel', async () => {
    const { api, click } = setup({ 'ui.confirm': async () => false });
    expect(await click('add', { title: 'Planning', location: 'https://zoom.example/j/1' })).toBeUndefined();
    expect(api.calls('ui.confirm')[0].args[0].title).toBe('Replace the meeting link?');
    expect(api.calls('http.post')).toHaveLength(0);
  });

  it('says what to do when the server has no sidecar, without the raw HTTP error', async () => {
    const { api, click } = setup({ 'http.post': async () => ({ ok: false, status: 404, data: { error: 'Not Found' } }) });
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

  it('joins as moderator in a new tab without writing that link into the event', async () => {
    const { api, click } = setup({ 'http.post': async () => ({ ok: true, status: 200, data: { url: `${ROOM}?jwt=host-token` } }) });
    expect(await click('join', { virtualLocation: ROOM })).toBeUndefined();
    expect(api.calls('http.post')[0].args).toEqual(['/api/jitsi', { action: 'join', url: ROOM }]);
    expect(api.calls('ui.openExternalUrl')[0].args).toEqual([`${ROOM}?jwt=host-token`]);
  });

  it('explains Join on an event without a Jitsi room made here', async () => {
    const { api, click } = setup();
    await click('join', { virtualLocation: 'https://zoom.example/j/1' });
    expect(api.calls('ui.alert')[0].args[0].title).toBe('No Jitsi meeting yet');
    expect(api.calls('http.post')).toHaveLength(0);
  });

  it('takes the token an earlier version put into the event out of the link', async () => {
    const token = fakeToken({ iss: 'bulwark-webmail', aud: 'jitsi' });
    const { click } = setup({ 'http.post': async () => ({ ok: true, status: 200, data: { url: `${ROOM}?jwt=t` } }) });
    expect(await click('join', { virtualLocation: `${ROOM}?jwt=${token}` })).toEqual({ virtualLocation: ROOM });
  });

  it('asks for no permission it does not use', () => {
    expect(manifest.permissions).not.toContain('calendar:write');
    expect(manifest.minAppVersion).toBe('1.24.0');
  });
});
