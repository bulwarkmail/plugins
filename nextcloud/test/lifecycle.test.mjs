// Leaving nothing behind: Disconnect in Settings and removing the plugin
// delete the chunk folders of unfinished uploads and revoke the app password
// Login Flow v2 made, while the password still works. And the Talk button:
// an event form action, offered only while the setting is on.
import { describe, expect, it, vi } from 'vitest';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import { addTalkMeeting, hooks, onAction, registerTalk, slots, activate } from '../src/index.js';
import { onDisconnect } from '../src/lib/connection.js';
import { UPLOADS_KEY } from '../src/lib/chunked.js';
import manifest from '../manifest.json' with { type: 'json' };

const ORIGIN = 'https://cloud.example';
const ROOM = '/ocs/v2.php/apps/spreed/api/v4/room';

function makeApi({ connected = true, settings = {}, config = {}, room, openDialog } = {}) {
  let isConnected = connected;
  const api = fakeApi({
    translations: manifest.locales,
    settings,
    handlers: {
      'config.get': async () => config,
      'proxy.accounts': async () => (isConnected ? [{ credentialId: 'nextcloud', origin: ORIGIN, username: 'alice', connected: true }] : []),
      'proxy.fetch': async (id, url) => {
        if (url.includes('/cloud/user')) return proxyResponse(JSON.stringify({ ocs: { data: { id: 'alice', displayname: 'Alice' } } }));
        if (url.includes(ROOM)) return room ? room() : proxyResponse(JSON.stringify({ ocs: { data: { token: 'abc123' } } }));
        return proxyResponse(JSON.stringify({ ocs: { data: [] } }));
      },
      ...(openDialog ? { 'ui.openDialog': (opts) => openDialog(opts, { setConnected: (v) => { isConnected = v; } }) } : {}),
    },
  });
  return api;
}

const requests = (api) => api.calls('proxy.fetch').map((c) => `${c.args[2]?.method ?? 'GET'} ${c.args[1].replace(ORIGIN, '')}`);

describe('Disconnect and removal', () => {
  it('deletes unfinished upload chunks, then revokes the app password, while the password still works', async () => {
    const api = makeApi();
    await api.storage.set('user:https://cloud.example:alice', { userId: 'alice', displayName: 'Alice' });
    await api.storage.set(UPLOADS_KEY, { a: { id: 'web-file-upload-1', startedAt: 1 }, b: { id: 'web-file-upload-2', startedAt: 2 } });
    const done = await onDisconnect(api, { credentialId: 'nextcloud' });
    expect(done).toEqual({ chunks: 2, revoked: true });
    expect(requests(api)).toEqual([
      'DELETE /remote.php/dav/uploads/alice/web-file-upload-1',
      'DELETE /remote.php/dav/uploads/alice/web-file-upload-2',
      'DELETE /ocs/v2.php/core/apppassword?format=json',
    ]);
    // Nextcloud wants this header on OCS calls.
    const revoke = api.calls('proxy.fetch').at(-1);
    expect(revoke.args[2].headers['OCS-APIRequest']).toBe('true');
    expect((await api.storage.get(UPLOADS_KEY)) ?? null).toBeNull();
    expect(await api.storage.get('connection')).toEqual({ connected: false });
  });

  it('leaves the account alone when another credential is disconnected', async () => {
    const api = makeApi();
    expect(await onDisconnect(api, { credentialId: 'other' })).toBeNull();
    expect(api.calls('proxy.fetch')).toHaveLength(0);
  });

  it('cleans up the same way when the plugin is removed', async () => {
    const api = makeApi();
    await activate(api);
    await hooks.onUninstall({ reason: 'user' });
    expect(requests(api)).toContain('DELETE /ocs/v2.php/core/apppassword?format=json');
  });

  it('does nothing on the server without a connected account', async () => {
    const api = makeApi({ connected: false });
    expect(await onDisconnect(api, { credentialId: 'nextcloud' })).toEqual({ chunks: 0, revoked: false });
    expect(api.calls('proxy.fetch')).toHaveLength(0);
  });
});

describe('Add Talk meeting', () => {
  it('is no frame in the event form: an action, offered only while the setting is on and the event has no meeting link', async () => {
    expect(slots['calendar-event-actions']).toBeUndefined();
    const off = makeApi({ settings: { talkButton: false } });
    await registerTalk(off);
    expect(off.calls('ui.setActions').at(-1).args).toEqual(['calendar-event-actions', []]);
    const on = makeApi({ settings: { talkButton: true } });
    await registerTalk(on);
    expect(on.calls('ui.setActions').at(-1).args).toEqual(['calendar-event-actions', [{ id: 'talk', label: 'Add Talk meeting', icon: 'video', notMeetingLink: '*' }]]);
  });

  it('follows the setting without a reload', async () => {
    const api = makeApi({ settings: { talkButton: false } });
    await activate(api);
    api.changeSettings({ talkButton: true });
    await vi.waitFor(() => expect(api.calls('ui.setActions').filter((c) => c.args[0] === 'calendar-event-actions').at(-1).args[1]).toHaveLength(1));
  });

  it('makes a public Talk conversation named after the event and hands its link to the meeting link field', async () => {
    const api = makeApi({ settings: { talkButton: true } });
    const result = await onAction(api, { surface: 'calendar-event-actions', actionId: 'talk', context: { eventData: { title: 'Planning', description: 'Q1' } } });
    expect(result).toEqual({ virtualLocation: `${ORIGIN}/call/abc123` });
    const call = api.calls('proxy.fetch').find((c) => c.args[1].includes(ROOM));
    expect(JSON.parse(call.args[2].body)).toEqual({ roomType: 3, roomName: 'Planning', description: 'Q1' });
    expect(api.calls('toast.success')).toHaveLength(1);
  });

  it('says Talk is missing on the server instead of an HTTP error, and fills in nothing', async () => {
    const api = makeApi({ settings: { talkButton: true }, room: () => proxyResponse('', { status: 404 }) });
    expect(await addTalkMeeting(api, { title: 'Planning' })).toBeUndefined();
    expect(api.calls('toast.error')[0].args[0]).toContain(manifest.locales.en['talk.unavailable']);
  });

  it('shows the button for everyone when the administrator turns it on, even while the user setting is off', async () => {
    const api = makeApi({ settings: { talkButton: false }, config: { talkButton: true } });
    await registerTalk(api);
    expect(api.calls('ui.setActions').at(-1).args).toEqual(['calendar-event-actions', [{ id: 'talk', label: 'Add Talk meeting', icon: 'video', notMeetingLink: '*' }]]);
  });

  it('follows the administrator switch without a reload, and keeps it when user settings change', async () => {
    const api = makeApi({ settings: { talkButton: false }, config: { talkButton: false } });
    await activate(api);
    const lastActions = () => api.calls('ui.setActions').filter((c) => c.args[0] === 'calendar-event-actions').at(-1).args[1];
    expect(lastActions()).toEqual([]);

    api.changeConfig({ talkButton: true });
    await vi.waitFor(() => expect(lastActions()).toHaveLength(1));

    api.changeSettings({ talkButton: false });
    await vi.waitFor(() => expect(lastActions()).toHaveLength(1));

    api.changeConfig({ talkButton: false });
    await vi.waitFor(() => expect(lastActions()).toEqual([]));
  });

  it('opens the connect dialog when not connected yet, and creates the meeting right after connecting', async () => {
    const api = makeApi({
      connected: false,
      config: { talkButton: true },
      openDialog: async (_opts, { setConnected }) => {
        setConnected(true);
        return { connected: true };
      },
    });
    const result = await addTalkMeeting(api, { title: 'Kickoff', description: 'Notes' });
    expect(api.calls('ui.openDialog')).toHaveLength(1);
    expect(api.calls('ui.openDialog')[0].args[0]).toMatchObject({ slot: 'plugin-dialog', extraProps: { view: 'connect' } });
    expect(result).toEqual({ virtualLocation: `${ORIGIN}/call/abc123` });
    expect(api.calls('toast.error')).toHaveLength(0);
    expect(api.calls('toast.success')).toHaveLength(1);
  });

  it('does nothing and shows no error when the user cancels the connect dialog', async () => {
    const api = makeApi({
      connected: false,
      openDialog: async () => null,
    });
    expect(await addTalkMeeting(api, { title: 'Kickoff' })).toBeUndefined();
    expect(api.calls('ui.openDialog')).toHaveLength(1);
    expect(api.calls('toast.error')).toHaveLength(0);
  });

  it('asks to sign in again when the app password expired, then creates the meeting', async () => {
    let attempts = 0;
    const api = makeApi({
      connected: true,
      room: () => {
        attempts += 1;
        return attempts === 1
          ? proxyResponse('', { status: 401 })
          : proxyResponse(JSON.stringify({ ocs: { data: { token: 'fresh' } } }));
      },
      openDialog: async () => ({ connected: true }),
    });
    const result = await addTalkMeeting(api, { title: 'Sync' });
    expect(api.calls('ui.openDialog')[0].args[0]).toMatchObject({ slot: 'plugin-dialog', extraProps: { view: 'connect', expired: true } });
    expect(result).toEqual({ virtualLocation: `${ORIGIN}/call/fresh` });
  });

  it('says plainly when the account may not create Talk conversations, also in an HTTP 200 OCS refusal', async () => {
    const forbidden = makeApi({
      room: () => proxyResponse(JSON.stringify({ ocs: { meta: { status: 'failure', statuscode: 403, message: 'You are not allowed to create a conversation' } } }), { status: 403 }),
    });
    expect(await addTalkMeeting(forbidden, { title: 'Planning' })).toBeUndefined();
    expect(forbidden.calls('toast.error')[0].args[0]).toContain(manifest.locales.en['error.forbidden']);
    expect(forbidden.calls('toast.error')[0].args[0]).toContain('You are not allowed to create a conversation');

    const okRefusal = makeApi({
      room: () => proxyResponse(JSON.stringify({ ocs: { meta: { status: 'failure', statuscode: 403, message: 'Not allowed' }, data: [] } }), { status: 200 }),
    });
    expect(await addTalkMeeting(okRefusal, { title: 'Planning' })).toBeUndefined();
    expect(okRefusal.calls('toast.error')[0].args[0]).toContain(manifest.locales.en['error.forbidden']);
    expect(okRefusal.calls('toast.error')[0].args[0]).toContain('Not allowed');
  });
});
