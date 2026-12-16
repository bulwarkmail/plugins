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
    expect(api.ui.setActions).toHaveBeenCalledWith('calendar-event-actions', [expect.objectContaining({ id: 'event-meet' })]);
  });

  it('still starts on a webmail without the data surfaces', async () => {
    const api = { log: { info: vi.fn() }, ui: { setActions: vi.fn(async () => { throw new Error('not a surface that takes actions'); }) } };
    await expect(activateDataSurfaces(api)).resolves.toBeUndefined();
  });

  it('answers notices and detail rows per message', () => {
    expect(readerNotices({ subject: 'Hello' }).map((n) => n.id)).toEqual(['showcase']);
    expect(readerNotices({ subject: 'Verify your account now' }).map((n) => n.tone)).toEqual(['info', 'warning']);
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
});
