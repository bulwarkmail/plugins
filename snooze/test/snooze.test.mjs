import { describe, expect, it } from 'vitest';
import { bringBack, findFolder, schedule, SnoozeError } from '../src/lib/snooze.js';
import { cfg, mailApi, utc } from './helpers.mjs';

const at = utc(2026, 11, 21, 7, 0); // snooze-20261221t0700

describe('findFolder', () => {
  const boxes = [
    { id: 'a', name: 'Inbox', parentId: null },
    { id: 'b', name: 'Snooze', parentId: null },
    { id: 'c', name: 'Snooze', parentId: 'a' },
    { id: 'd', name: 'Later', parentId: 'b' },
  ];

  it('finds a top-level folder, ignoring case and spaces around the name', () => {
    expect(findFolder(boxes, 'Snooze').id).toBe('b');
    expect(findFolder(boxes, ' snooze ').id).toBe('b');
  });

  it('does not take a folder of the same name from another level', () => {
    expect(findFolder(boxes, 'Snooze').id).toBe('b');
    expect(findFolder(boxes, 'Inbox/Snooze').id).toBe('c');
  });

  it('follows a path', () => {
    expect(findFolder(boxes, 'Snooze/Later').id).toBe('d');
  });

  it('is null for a folder that is not there, or no name', () => {
    expect(findFolder(boxes, 'Wiedervorlage')).toBeNull();
    expect(findFolder(boxes, 'Snooze/Nope')).toBeNull();
    expect(findFolder(boxes, '')).toBeNull();
    expect(findFolder(undefined, 'Snooze')).toBeNull();
  });
});

describe('schedule', () => {
  it('gives the due keyword and moves the message into the snooze folder', async () => {
    const api = mailApi({ emails: { m1: { keywords: ['$seen'] } } });
    const result = await schedule(api, cfg, { emailIds: ['m1'], at });
    expect(result).toEqual({ done: 1, failed: 0 });
    expect(api.mail.get('m1').keywords).toEqual(['$seen', 'snooze-20261221t0700']);
    expect(api.mail.get('m1').mailboxIds).toEqual(['snz']);
  });

  it('sets the keyword before it moves', async () => {
    const api = mailApi({ emails: { m1: {} } });
    await schedule(api, cfg, { emailIds: ['m1'], at });
    const order = api.calls().map((c) => c.method).filter((m) => m.startsWith('email.') && m !== 'email.get');
    expect(order).toEqual(['email.updateKeywords', 'email.move']);
  });

  it('moves a selection with one move, and sets each keyword', async () => {
    const api = mailApi({ emails: { m1: {}, m2: {}, m3: {} } });
    const result = await schedule(api, cfg, { emailIds: ['m1', 'm2', 'm3'], at });
    expect(result).toEqual({ done: 3, failed: 0 });
    expect(api.calls('email.move')).toHaveLength(1);
    expect(api.calls('email.move')[0].args[0]).toEqual(['m1', 'm2', 'm3']);
    expect(api.calls('email.updateKeywords')).toHaveLength(3);
  });

  it('moves a long selection 100 at a time', async () => {
    const emails = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`m${i}`, {}]));
    const api = mailApi({ emails });
    const result = await schedule(api, cfg, { emailIds: Object.keys(emails), at });
    expect(result).toEqual({ done: 250, failed: 0 });
    expect(api.calls('email.move').map((c) => c.args[0].length)).toEqual([100, 100, 50]);
  });

  it('changes the time of a message that is snoozed already, without moving it', async () => {
    const api = mailApi({ emails: { m1: { keywords: ['snooze-20261220t0900', '$seen'], mailboxIds: ['snz'] } } });
    const result = await schedule(api, cfg, { emailIds: ['m1'], at });
    expect(result).toEqual({ done: 1, failed: 0 });
    expect(api.mail.get('m1').keywords.sort()).toEqual(['$seen', 'snooze-20261221t0700']);
    expect(api.calls('email.move')).toHaveLength(0);
  });

  it('takes the old due time off a message that was snoozed and moved on', async () => {
    const api = mailApi({ emails: { m1: { keywords: ['snooze-20261220t0900'], mailboxIds: ['inbox'] } } });
    await schedule(api, cfg, { emailIds: ['m1'], at });
    expect(api.mail.get('m1').keywords).toEqual(['snooze-20261221t0700']);
    expect(api.mail.get('m1').mailboxIds).toEqual(['snz']);
  });

  it('keeps the keyword of a message snoozed to the same time again', async () => {
    const api = mailApi({ emails: { m1: { keywords: ['snooze-20261221t0700'], mailboxIds: ['snz'] } } });
    await schedule(api, cfg, { emailIds: ['m1'], at });
    expect(api.mail.get('m1').keywords).toEqual(['snooze-20261221t0700']);
  });

  it('leaves the other keywords alone', async () => {
    const api = mailApi({ emails: { m1: { keywords: ['$flagged', '$label:work', 'snooze-extra'] } } });
    await schedule(api, cfg, { emailIds: ['m1'], at });
    expect(api.mail.get('m1').keywords).toEqual(expect.arrayContaining(['$flagged', '$label:work', 'snooze-extra', 'snooze-20261221t0700']));
  });

  it('uses the prefix that is configured', async () => {
    const api = mailApi({ emails: { m1: {} } });
    await schedule(api, { folder: 'Snooze', prefix: 'wv-' }, { emailIds: ['m1'], at });
    expect(api.mail.get('m1').keywords).toEqual(['wv-20261221t0700']);
  });

  it('uses the folder that is configured', async () => {
    const api = mailApi({
      emails: { m1: {} },
      mailboxes: [{ id: 'inbox', name: 'Inbox', role: 'inbox', parentId: null }, { id: 'wv', name: 'Wiedervorlage', role: null, parentId: null }],
    });
    await schedule(api, { folder: 'Wiedervorlage', prefix: 'snooze-' }, { emailIds: ['m1'], at });
    expect(api.mail.get('m1').mailboxIds).toEqual(['wv']);
  });

  it('says so, and changes nothing, when the account has no snooze folder', async () => {
    const api = mailApi({ emails: { m1: {} }, mailboxes: [{ id: 'inbox', name: 'Inbox', role: 'inbox', parentId: null }] });
    await expect(schedule(api, cfg, { emailIds: ['m1'], at })).rejects.toMatchObject({ code: 'no-folder', detail: 'Snooze' });
    expect(api.calls('email.updateKeywords')).toHaveLength(0);
    expect(api.mail.get('m1').keywords).toEqual([]);
  });

  it('passes the account of a message on to every call', async () => {
    const api = mailApi({ emails: { m1: {} } });
    await schedule(api, cfg, { emailIds: ['m1'], accountId: 'acc-7', at });
    expect(api.calls('email.get')[0].args).toEqual(['m1', 'acc-7']);
    expect(api.calls('email.updateKeywords')[0].args[2]).toBe('acc-7');
    expect(api.calls('email.move')[0].args[2]).toBe('acc-7');
  });

  it('counts a message that is gone as failed and goes on with the others', async () => {
    const api = mailApi({ emails: { m1: {}, m3: {} } });
    const result = await schedule(api, cfg, { emailIds: ['m1', 'gone', 'm3'], at });
    expect(result).toEqual({ done: 2, failed: 1 });
    expect(api.mail.get('m3').mailboxIds).toEqual(['snz']);
  });

  it('does not call a message "gone" when it could not be loaded: Bulwark gives null on a network error too', async () => {
    const api = mailApi({ emails: { m1: {} } });
    await schedule(api, cfg, { emailIds: ['unloadable'], at });
    const [, , reason] = api.calls('log.warn')[0].args;
    expect(reason).toBe('could not load the message');
    expect(JSON.stringify(api.calls('log.warn'))).not.toMatch(/gone/);
  });

  it('counts a keyword change another plugin stopped as failed, and does not move that message', async () => {
    const stopped = mailApi({
      emails: { m1: {}, m2: {} },
      handlers: { 'email.updateKeywords': async (id) => id !== 'm1' },
    });
    const result = await schedule(stopped, cfg, { emailIds: ['m1', 'm2'], at });
    expect(result).toEqual({ done: 1, failed: 1 });
    expect(stopped.calls('email.move')[0].args[0]).toEqual(['m2']);
  });

  it('puts the keywords back and counts the messages as failed when the move fails', async () => {
    const api = mailApi({
      emails: { m1: { keywords: ['$seen', 'snooze-20261220t0900'] }, m2: {} },
      fail: (method) => { if (method === 'email.move') throw new Error('refused'); },
    });
    const result = await schedule(api, cfg, { emailIds: ['m1', 'm2'], at });
    expect(result).toEqual({ done: 0, failed: 2 });
    expect(api.mail.get('m1').keywords.sort()).toEqual(['$seen', 'snooze-20261220t0900']);
    expect(api.mail.get('m2').keywords).toEqual([]);
    expect(api.mail.get('m1').mailboxIds).toEqual(['inbox']);
  });

  it('puts the keywords back when another plugin stopped the move', async () => {
    const api = mailApi({ emails: { m1: { keywords: ['$seen'] } }, handlers: { 'email.move': async () => undefined } });
    expect(await schedule(api, cfg, { emailIds: ['m1'], at })).toEqual({ done: 0, failed: 1 });
    expect(api.mail.get('m1').keywords).toEqual(['$seen']);
  });

  it('keeps the due time of a message that is in the snooze folder although the move seemed to fail', async () => {
    const lost = mailApi({ emails: { m1: {} }, handlers: { 'email.move': async () => { lost.mail.get('m1').mailboxIds = ['snz']; throw new Error('timed out'); } } });
    // Bulwark gives the open message as it was before the move.
    const stale = mailApi({ emails: { m1: {} }, handlers: { 'email.get': async () => ({ id: 'm1', keywords: [], mailboxIds: ['inbox'] }) } });
    for (const api of [lost, stale]) {
      expect(await schedule(api, cfg, { emailIds: ['m1'], at })).toEqual({ done: 1, failed: 0 });
      expect(api.mail.get('m1')).toMatchObject({ keywords: ['snooze-20261221t0700'], mailboxIds: ['snz'] });
    }
  });

  it('keeps the due time when nobody can say where the message is', async () => {
    const api = mailApi({ emails: { m1: {} }, fail: (method) => { if (['email.move', 'email.list'].includes(method)) throw new Error('offline'); } });
    expect(await schedule(api, cfg, { emailIds: ['m1'], at })).toEqual({ done: 0, failed: 1 });
    expect(api.mail.get('m1').keywords).toEqual(['snooze-20261221t0700']);
  });

  it('does not remove a keyword the message had before, when it was snoozed to that time already', async () => {
    const api = mailApi({
      emails: { m1: { keywords: ['snooze-20261221t0700'], mailboxIds: ['inbox'] } },
      fail: (method) => { if (method === 'email.move') throw new Error('refused'); },
    });
    await schedule(api, cfg, { emailIds: ['m1'], at });
    expect(api.mail.get('m1').keywords).toEqual(['snooze-20261221t0700']);
  });

  it('keeps an upper-case matching keyword on move rollback', async () => {
    const api = mailApi({
      emails: { m1: { keywords: ['SNOOZE-20261221T0700'], mailboxIds: ['inbox'] } },
      fail: (method) => { if (method === 'email.move') throw new Error('refused'); },
    });
    await schedule(api, cfg, { emailIds: ['m1'], at });
    expect(api.mail.get('m1').keywords).toEqual(['SNOOZE-20261221T0700']);
  });
});

describe('bringBack', () => {
  it('moves the message to the Inbox, unread, without the snooze keyword', async () => {
    const api = mailApi({ emails: { m1: { keywords: ['$seen', '$flagged', 'snooze-20261221t0700'], mailboxIds: ['snz'] } } });
    const result = await bringBack(api, cfg, { emailIds: ['m1'] });
    expect(result).toEqual({ done: 1, failed: 0 });
    expect(api.mail.get('m1').keywords).toEqual(['$flagged']);
    expect(api.mail.get('m1').mailboxIds).toEqual(['inbox']);
  });

  it('does not move a message that is in the Inbox already', async () => {
    const api = mailApi({ emails: { m1: { keywords: ['snooze-20261221t0700'], mailboxIds: ['inbox'] } } });
    const result = await bringBack(api, cfg, { emailIds: ['m1'] });
    expect(result).toEqual({ done: 1, failed: 0 });
    expect(api.calls('email.move')).toHaveLength(0);
    expect(api.mail.get('m1').keywords).toEqual([]);
  });

  it('works for a message in a folder named after a date, which has no keyword', async () => {
    const api = mailApi({ emails: { m1: { keywords: ['$seen'], mailboxIds: ['sub'] } } });
    const result = await bringBack(api, cfg, { emailIds: ['m1'] });
    expect(result).toEqual({ done: 1, failed: 0 });
    expect(api.mail.get('m1').mailboxIds).toEqual(['inbox']);
    expect(api.mail.get('m1').keywords).toEqual([]);
  });

  it('keeps the due time, and the read state, of a message whose move fails or is stopped', async () => {
    const emails = { m1: { keywords: ['$seen', 'snooze-20261221t0700'], mailboxIds: ['snz'] } };
    const refused = mailApi({ emails, fail: (method) => { if (method === 'email.move') throw new Error('too many moves'); } });
    // Bulwark answers a move another plugin stopped like one that went through.
    const stopped = mailApi({ emails, handlers: { 'email.move': async () => undefined } });
    for (const api of [refused, stopped]) {
      expect(await bringBack(api, cfg, { emailIds: ['m1'] })).toEqual({ done: 0, failed: 1 });
      expect(api.mail.get('m1').keywords).toEqual(['$seen', 'snooze-20261221t0700']);
    }
  });

  it('keeps the due time and read state when the post-move read returns null', async () => {
    let gets = 0;
    const api = mailApi({
      emails: { m1: { keywords: ['$seen', 'snooze-20261221t0700'], mailboxIds: ['snz'] } },
      handlers: {
        'email.move': async () => undefined,
        'email.get': async (id) => (++gets === 1 ? { id, ...api.mail.get(id) } : null),
      },
    });
    expect(await bringBack(api, cfg, { emailIds: ['m1'] })).toEqual({ done: 0, failed: 1 });
    expect(api.mail.get('m1').keywords).toEqual(['$seen', 'snooze-20261221t0700']);
  });

  it('counts what failed and goes on', async () => {
    const api = mailApi({ emails: { m1: { mailboxIds: ['snz'] }, m3: { mailboxIds: ['snz'] } } });
    const result = await bringBack(api, cfg, { emailIds: ['m1', 'gone', 'm3'] });
    expect(result).toEqual({ done: 2, failed: 1 });
  });

  it('does not call a message "gone" when it could not be loaded', async () => {
    const api = mailApi({ emails: {} });
    const result = await bringBack(api, cfg, { emailIds: ['unloadable'] });
    expect(result).toEqual({ done: 0, failed: 1 });
    expect(api.calls('log.warn')[0].args[2]).toBe('could not load the message');
  });

  it('says so when the account has no Inbox', async () => {
    const api = mailApi({ emails: { m1: {} }, mailboxes: [{ id: 'snz', name: 'Snooze', role: null, parentId: null }] });
    await expect(bringBack(api, cfg, { emailIds: ['m1'] })).rejects.toBeInstanceOf(SnoozeError);
  });

  it('passes the account on', async () => {
    const api = mailApi({ emails: { m1: { mailboxIds: ['snz'] } } });
    await bringBack(api, cfg, { emailIds: ['m1'], accountId: 'acc-7' });
    expect(api.calls('email.move')[0].args[2]).toBe('acc-7');
  });
});
