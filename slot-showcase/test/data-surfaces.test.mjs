import { describe, expect, it, vi } from 'vitest';
import { activateDataSurfaces, dataAction, detailRows, readerNotices } from '../src/lib/data-surfaces.js';

function fakeApi(ui = {}) {
  return {
    toast: { info: vi.fn() },
    log: { info: vi.fn() },
    ui: {
      setActions: vi.fn(async () => {}),
      setSidebarSection: vi.fn(async () => {}),
      setKeywordBadges: vi.fn(async () => {}),
      setOfferedSlots: vi.fn(async () => {}),
      setReaderNotices: vi.fn(async () => {}),
      ...ui,
    },
  };
}

describe('slot showcase data surfaces', () => {
  it('declares rows, badges and event form buttons at start', async () => {
    const api = fakeApi();
    await activateDataSurfaces(api);
    expect(api.ui.setSidebarSection.mock.calls[0][0].rows.length).toBeGreaterThan(2);
    expect(api.ui.setKeywordBadges.mock.calls[0][0][0]).toMatchObject({ keyword: '$flagged', tone: 'info' });
    expect(api.ui.setActions).toHaveBeenCalledWith('calendar-event-actions', [
      expect.objectContaining({ id: 'event-meet', notMeetingLink: '*' }),
      expect.objectContaining({ id: 'event-join', hasMeetingLink: 'https://meet.example.com/' }),
    ]);
    expect(api.ui.setActions).toHaveBeenCalledWith('calendar-event-detail', [expect.objectContaining({ id: 'event-copy-link', hasMeetingLink: '*' })]);
  });

  it('still starts on a webmail without the data surfaces', async () => {
    const api = { log: { info: vi.fn() }, ui: { setActions: vi.fn(async () => { throw new Error('not a surface that takes actions'); }) } };
    await expect(activateDataSurfaces(api)).resolves.toBeUndefined();
  });

  it('answers notices and detail rows per message', () => {
    expect(readerNotices({ subject: 'Hello' }).map((n) => n.id)).toEqual(['showcase']);
    // The device the reader is laid out for reaches the notice.
    expect(readerNotices({ subject: 'Hello' }, 'mobile')[0].text).toBe('Drawn by the host for "Hello" (mobile).');
    expect(readerNotices({ subject: 'Your account is limited' }).map((n) => n.tone)).toEqual(['info', 'warning']);
    const groups = detailRows({ id: 'e1', attachments: [] });
    expect(groups[0].category).toBe('authentication_security');
    expect(groups[1].rows.find((r) => r.link).link).toMatch(/^https:/);
  });

  it('fills the event form\'s meeting link from the click\'s answer', async () => {
    const { handled, answer } = await dataAction(fakeApi(), { surface: 'calendar-event-actions', actionId: 'event-meet', context: {} }, []);
    expect(handled).toBe(true);
    expect(answer.virtualLocation).toMatch(/^https:\/\/meet\.example\.com\/showcase-/);
  });

  it('updates a notice in place: busy first, the result after', async () => {
    vi.useFakeTimers();
    try {
      const api = fakeApi();
      await dataAction(api, { surface: 'reader-notices', actionId: 'notice-translate', context: { emailId: 'e1' } }, []);
      expect(api.ui.setReaderNotices.mock.calls[0][1][0]).toMatchObject({ busy: true });
      vi.advanceTimersByTime(1600);
      expect(api.ui.setReaderNotices.mock.calls[1][1][0]).toMatchObject({ tone: 'success', title: expect.any(String) });
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes the sidebar widget away and back without a reload', async () => {
    const api = fakeApi();
    await dataAction(api, { surface: 'command-palette', actionId: 'data-toggle-widget', context: {} }, ['sidebar-widget', 'sidebar-section']);
    expect(api.ui.setOfferedSlots).toHaveBeenLastCalledWith(['sidebar-section']);
    await dataAction(api, { surface: 'command-palette', actionId: 'data-toggle-widget', context: {} }, ['sidebar-widget', 'sidebar-section']);
    expect(api.ui.setOfferedSlots).toHaveBeenLastCalledWith(null);
  });

  it("lists the next events under a heading in their calendars' colours, and a click opens the event", async () => {
    const getEvents = vi.fn(async () => [{ id: 'ev1', calendarId: 'cal-work', title: 'Standup', start: '2026-12-17T09:00:00', location: 'Room 4' }]);
    const api = { ...fakeApi({ openEvent: vi.fn(async () => true) }), calendar: { getEvents } };
    await activateDataSurfaces(api);
    const rows = api.ui.setSidebarSection.mock.calls.at(-1)[0].rows;
    expect(rows.find((r) => r.id === 'event:ev1')).toMatchObject({ calendarId: 'cal-work', group: 'Next events', detail: '09:00', title: 'Standup\nRoom 4' });
    expect(rows.filter((r) => r.group === 'Colour dots').map((r) => r.color)).toEqual([0, 6]);
    await dataAction(api, { surface: 'sidebar-rows', actionId: 'event:ev1', context: { place: 'row' } }, []);
    expect(api.ui.openEvent).toHaveBeenCalledWith('ev1');
  });

  it('copies the meeting link from the event details', async () => {
    const api = fakeApi({ copyText: vi.fn(async () => true) });
    await dataAction(api, { surface: 'calendar-event-detail', actionId: 'event-copy-link', context: { event: { virtualLocation: 'https://meet.example.com/a' } } }, []);
    expect(api.ui.copyText).toHaveBeenCalledWith('https://meet.example.com/a');
  });
});
