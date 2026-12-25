// @vitest-environment jsdom
import { createElement as h } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { makeDialog } from '../src/lib/ui.js';
import { zonedToUtc } from '../src/lib/time.js';
import manifest from '../manifest.json' with { type: 'json' };

afterEach(cleanup);

const zone = 'Europe/Berlin';
const berlin = (year, month, day, hour, minute = 0) => zonedToUtc({ year, month, day, hour, minute }, zone);
// Wednesday 16 December 2026, 10:00 in Berlin.
const now = berlin(2026, 12, 16, 10);

function open(props = {}, apiOptions = {}) {
  const api = fakeApi({ translations: manifest.locales, locale: 'en', dateLocale: 'en', ...apiOptions });
  const Dialog = makeDialog(api);
  const onResult = vi.fn();
  // The browser is in the zone of the plugin unless a test says otherwise.
  render(h(Dialog, { onResult, zone, localZone: zone, now, ...props }));
  return { onResult, api };
}

describe('the snooze dialog', () => {
  it('offers the quick choices, each with its time', () => {
    open();
    for (const [label, time] of [['This evening', '6:00 PM'], ['Tomorrow', '8:00 AM'], ['Next Monday', '8:00 AM'], ['In one week', '8:00 AM']]) {
      const button = screen.getByRole('button', { name: new RegExp(`^${label} · .*${time}`) });
      expect(button).toBeTruthy();
    }
  });

  it('shows the times by the 24 hour clock when the user chose it', () => {
    open({}, { timeFormat: '24h' });
    expect(screen.getByRole('button', { name: /^This evening · .*18:00$/ })).toBeTruthy();
  });

  it('leaves out this evening when it is over', () => {
    open({ now: berlin(2026, 12, 16, 19) });
    expect(screen.queryByRole('button', { name: /This evening/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Tomorrow/ })).toBeTruthy();
  });

  it('hands back the time of a quick choice at once', () => {
    const { onResult } = open();
    fireEvent.click(screen.getByRole('button', { name: /^Tomorrow/ }));
    expect(onResult).toHaveBeenCalledWith({ at: berlin(2026, 12, 17, 8) });
  });

  it('uses the hours of the settings', () => {
    const { onResult } = open({ morningHour: 6, eveningHour: 20 });
    fireEvent.click(screen.getByRole('button', { name: /^Next Monday/ }));
    expect(onResult).toHaveBeenCalledWith({ at: berlin(2026, 12, 21, 6) });
  });

  it('starts the date and time fields at tomorrow morning', () => {
    open();
    expect(screen.getByLabelText('Date').value).toBe('2026-12-17');
    expect(screen.getByLabelText('Time').value).toBe('08:00');
  });

  it('hands back the date and time that were typed', () => {
    const { onResult } = open();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2027-01-05' } });
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '14:30' } });
    expect(screen.getByText(/Comes back .*January 5, 2027/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Snooze' }));
    expect(onResult).toHaveBeenCalledWith({ at: berlin(2027, 1, 5, 14, 30) });
  });

  it('refuses a time that has passed, and says so', () => {
    const { onResult } = open();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-15' } });
    expect(screen.getByText('Pick a time in the future.')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Snooze' });
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onResult).not.toHaveBeenCalled();
  });

  it('refuses an empty field', () => {
    open();
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Snooze' }).disabled).toBe(true);
  });

  it('hands back nothing on Cancel', () => {
    const { onResult } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onResult).toHaveBeenCalledWith(null);
  });

  it('starts at the time a message is snoozed to when the time is changed', () => {
    open({ current: berlin(2026, 12, 24, 9, 15), change: true });
    expect(screen.getByLabelText('Date').value).toBe('2026-12-24');
    expect(screen.getByLabelText('Time').value).toBe('09:15');
    expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy();
  });

  it('ignores a current time that has passed', () => {
    open({ current: berlin(2026, 12, 1, 9, 15), change: true });
    expect(screen.getByLabelText('Date').value).toBe('2026-12-17');
  });

  it('says how many messages are meant', () => {
    open({ count: 1 });
    expect(screen.getByText('Choose when this message comes back to your inbox.')).toBeTruthy();
    cleanup();
    open({ count: 7 });
    expect(screen.getByText('Choose when these 7 messages come back to your inbox.')).toBeTruthy();
  });

  it('does not name the zone when it is the one of the browser', () => {
    open();
    expect(screen.queryByText(/Europe\/Berlin/)).toBeNull();
    expect(screen.getByLabelText('Time')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Tomorrow · .*8:00 AM$/ })).toBeTruthy();
  });

  it('names the zone on the quick choices, the time field and the "Comes back" line when it is not the one of the browser', () => {
    const newYork = 'America/New_York';
    open({ zone: newYork, localZone: zone, now: zonedToUtc({ year: 2026, month: 12, day: 12, hour: 15, minute: 0 }, newYork) });
    for (const label of ['This evening', 'Tomorrow', 'Next Monday', 'In one week']) {
      expect(screen.getByRole('button', { name: new RegExp(`^${label} · .*\\d:00 [AP]M \\(America/New_York\\)$`) })).toBeTruthy();
    }
    expect(screen.getByLabelText('Time (America/New_York)').value).toBe('08:00');
    expect(screen.getByText(/^Comes back .*8:00 AM \(America\/New_York\)\.$/)).toBeTruthy();
  });

  it('hands back the instant in the zone of the plugin, whatever the zone of the browser', () => {
    const newYork = 'America/New_York';
    const { onResult } = open({ zone: newYork, localZone: zone, now: zonedToUtc({ year: 2026, month: 12, day: 12, hour: 15, minute: 0 }, newYork) });
    fireEvent.click(screen.getByRole('button', { name: /^Tomorrow/ }));
    expect(onResult).toHaveBeenCalledWith({ at: zonedToUtc({ year: 2026, month: 12, day: 13, hour: 8, minute: 0 }, newYork) });
  });

  it('says that a zone from the settings is not valid, and which zone is used instead', () => {
    open({ badZone: 'Mars/Olympus' });
    expect(screen.getByText('The time zone “Mars/Olympus” in the plugin settings is not valid. Times are shown in Europe/Berlin instead.')).toBeTruthy();
    // The dialog still works.
    fireEvent.click(screen.getByRole('button', { name: /^Tomorrow/ }));
  });

  it('shows no hint when the zone is fine', () => {
    open();
    expect(screen.queryByText(/is not valid/)).toBeNull();
  });

  it('speaks the language of the user', () => {
    open({}, { locale: 'de', dateLocale: 'de' });
    expect(screen.getByRole('button', { name: /^Morgen/ })).toBeTruthy();
    expect(screen.getByLabelText('Uhrzeit')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Zurückstellen' })).toBeTruthy();
  });

  it('falls back to English for a language it does not have', () => {
    open({}, { locale: 'sw' });
    expect(screen.getByRole('button', { name: /^Tomorrow/ })).toBeTruthy();
  });
});
