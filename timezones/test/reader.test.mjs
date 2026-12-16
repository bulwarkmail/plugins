// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { findDateHeader, parseDateHeader, senderClock } from '../src/lib/date-header.js';
import { senderTime, worthShowing } from '../src/lib/sender.js';
import { setApi } from '../src/host.js';
import { SenderDetails } from '../src/ui/sender-time.jsx';
import plugin from '../src/index.js';
import manifest from '../manifest.json' with { type: 'json' };
import { button, click, mount, pickOption } from './dom.mjs';

describe('parseDateHeader', () => {
  it('reads the instant and the offset', () => {
    expect(parseDateHeader('Tue, 14 Oct 2026 23:40:00 -0500')).toEqual({ instant: Date.parse('2026-10-15T04:40:00Z'), offsetMinutes: -300 });
    expect(parseDateHeader('14 Oct 2026 09:05 +0530')).toEqual({ instant: Date.parse('2026-10-14T03:35:00Z'), offsetMinutes: 330 });
  });
  it('copes with folding, comments and odd spacing', () => {
    expect(parseDateHeader(' Wed,\r\n 14 Oct 2026  15:00:00 +0200 (CEST)')).toEqual({ instant: Date.parse('2026-10-14T13:00:00Z'), offsetMinutes: 120 });
  });
  it('knows the old US zone names and two-digit years', () => {
    expect(parseDateHeader('Mon, 5 Jan 26 08:00:00 EST')).toEqual({ instant: Date.parse('2026-01-05T13:00:00Z'), offsetMinutes: -300 });
    expect(parseDateHeader('5 Jan 99 08:00 GMT').instant).toBe(Date.parse('1999-01-05T08:00:00Z'));
  });
  it('treats -0000 and unknown names as an unknown zone', () => {
    expect(parseDateHeader('14 Oct 2026 10:00:00 -0000').offsetMinutes).toBeNull();
    expect(parseDateHeader('14 Oct 2026 10:00:00 XYZ').offsetMinutes).toBeNull();
    expect(senderClock(parseDateHeader('14 Oct 2026 10:00:00 -0000'))).toBeNull();
  });
  it('refuses garbage', () => {
    expect(parseDateHeader('yesterday')).toBeNull();
    expect(parseDateHeader('32 Oct 2026 10:00 +0000')).toBeNull();
    expect(parseDateHeader('14 Foo 2026 10:00 +0000')).toBeNull();
    expect(parseDateHeader('14 Oct 2026 10:00 +9900')).toBeNull();
    expect(parseDateHeader(undefined)).toBeNull();
  });
  it('finds the header whatever its case', () => {
    expect(findDateHeader({ DATE: 'x' })).toBe('x');
    expect(findDateHeader({ date: ['a', 'b'] })).toBe('a');
    expect(findDateHeader({ Subject: 'x' })).toBeNull();
    expect(findDateHeader(undefined)).toBeNull();
  });
});

const mail = (date, from = 'bob@example.org') => ({ id: 'm1', from: [{ name: 'Bob', email: from }], headers: { Date: date } });

describe('senderTime', () => {
  it('gives the sender\'s clock and offset', () => {
    const info = senderTime(mail('Wed, 14 Oct 2026 23:40:00 -0500'), { home: 'Europe/Berlin', locale: 'de' });
    expect(info).toMatchObject({ sent: '23:40', yours: '06:40', offset: 'UTC−5', sameAsYours: false, savedZone: null, nowThere: null });
    expect(worthShowing(info, 'Europe/Berlin')).toBe(true);
  });
  it('is not worth a line when the sender was on your clock', () => {
    const info = senderTime(mail('Wed, 14 Oct 2026 15:00:00 +0200'), { home: 'Europe/Berlin', locale: 'de' });
    expect(info.sameAsYours).toBe(true);
    expect(worthShowing(info, 'Europe/Berlin')).toBe(false);
  });
  it('adds the time now in a zone saved for the sender', () => {
    const info = senderTime(mail('Wed, 14 Oct 2026 15:00:00 +0200', 'Bob@Example.org'), {
      home: 'Europe/Berlin', locale: 'de', addressZones: { 'bob@example.org': 'America/Chicago' }, now: Date.parse('2026-10-14T15:00:00Z'),
    });
    expect(info.nowThere).toBe('10:00');
    expect(worthShowing(info, 'Europe/Berlin')).toBe(true);
  });
  it('is null without a usable Date header', () => {
    expect(senderTime({ headers: {} }, { home: 'UTC' })).toBeNull();
    expect(senderTime(mail('14 Oct 2026 10:00 -0000'), { home: 'UTC' })).toBeNull();
    expect(senderTime(null, {})).toBeNull();
  });
});

describe('reader', () => {
  afterEach(() => setApi(null));
  const setup = async (zones = {}, opts = {}) => {
    const api = fakeApi({ settings: { homeZone: 'Europe/Berlin' }, translations: manifest.locales, locale: 'en-GB', ...opts });
    await api.storage.set('addressZones', zones);
    setApi(api);
    return api;
  };
  const notices = (email) => plugin.hooks.onReaderNotices([], { email });

  it('has no frame above the message: the line is a notice the host draws', () => {
    expect(plugin.slots['email-banner']).toBeUndefined();
    expect(plugin.slots['reader-below-subject']).toBeUndefined();
    expect(manifest.permissions).toEqual(expect.arrayContaining(['ui:email-banner', 'email:read']));
  });

  it('says when the sender wrote, on their clock and on yours', async () => {
    await setup();
    expect(await notices(mail('Wed, 14 Oct 2026 23:40:00 -0500'))).toEqual([
      { id: 'sender-time', tone: 'neutral', icon: 'clock', text: 'Sent at 23:40 their time (UTC−5), 06:40 your time' },
    ]);
  });

  it('follows the webmail\'s 24 hour clock in an English that writes 12 hour times', async () => {
    await setup({}, { locale: 'en-US', timeFormat: '24h' });
    const [n] = await notices(mail('Wed, 14 Oct 2026 21:04:00 +0000'));
    expect(n.text).toBe('Sent at 21:04 their time (UTC), 23:04 your time');
  });

  it('adds the time there now once a zone is saved for the sender', async () => {
    await setup({ 'bob@example.org': 'America/Chicago' });
    const [n] = await notices(mail('Wed, 14 Oct 2026 15:00:00 +0200'));
    const [line, there] = n.text.split('\n');
    expect(line).toBe('Sent at 15:00 their time (UTC+2), 15:00 your time');
    expect(there).toMatch(/^now \d\d:\d\d in Chicago$/);
  });

  it('shows nothing when there is nothing to tell', async () => {
    await setup();
    expect(await notices(mail('Wed, 14 Oct 2026 15:00:00 +0200'))).toEqual([]);
    expect(await notices({ headers: {} })).toEqual([]);
  });

  it('offers the details row under recipients and routing only', async () => {
    await setup();
    const { shouldShow } = plugin.slots['email-details-section'];
    const email = mail('Wed, 14 Oct 2026 15:00:00 +0200');
    expect(shouldShow({ email, category: 'recipients_routing' })).toBe(true);
    expect(shouldShow({ email, category: null })).toBe(false);
    expect(shouldShow({ email: { headers: {} }, category: 'recipients_routing' })).toBe(false);
  });

  it('sets the sender\'s zone from the details, then shows the time there and updates the notice', async () => {
    const api = await setup();
    const email = { id: 'm1', ...mail('Wed, 14 Oct 2026 23:40:00 -0500') };
    const ui = await mount(SenderDetails, { email });
    expect(ui.text()).toContain('Their time');
    expect(ui.text()).toContain('23:40 (UTC−5)');
    expect(ui.text()).not.toContain('·');
    await click(button(ui.container, 'Set time zone'));
    await pickOption(ui.container, 'Chicago');
    await click(button(ui.container, 'Save'));
    expect(api.storageSnapshot().addressZones).toEqual({ 'bob@example.org': 'America/Chicago' });
    expect(ui.text()).toMatch(/now \d\d:\d\d in Chicago/);
    expect(button(ui.container, 'Change time zone')).toBeTruthy();
    const [target, list] = api.calls('ui.setReaderNotices').at(-1).args;
    expect(target).toEqual({ id: 'm1', accountId: undefined });
    expect(list[0].text).toMatch(/\nnow \d\d:\d\d in Chicago$/);
    await ui.unmount();
  });
});
