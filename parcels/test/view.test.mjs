import { describe, expect, it } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import manifest from '../manifest.json' with { type: 'json' };
import { detectParcels } from '../src/lib/detect.js';
import { errorText, formatDate, formatTime, notificationFor, publicTrackingUrl, shortNumber, statusLabel, trackLabel } from '../src/lib/view.js';

const api = fakeApi({ translations: manifest.locales });
const t = api.i18n.t;

describe('view text', () => {
  it('names statuses and errors, with a fallback for unknown codes', () => {
    expect(statusLabel(t, 'out_for_delivery')).toBe('Out for delivery');
    expect(statusLabel(t, 'something-new')).toBe('Waiting for the first update');
    expect(errorText(t, 'auth')).toMatch(/administrator/);
    expect(errorText(t, 'weird')).toBe('The tracking service had a problem. Try again later.');
  });

  it('keeps notifications inside the host limits', () => {
    const n = notificationFor(t, {
      number: 'JJD000390007878901234', carrierName: 'DHL', status: 'delivered',
      subject: 'x'.repeat(400), text: 'Delivered\nat the door',
    });
    expect(n.title).toBe('Parcel update: Delivered');
    expect(n.body.length).toBeLessThanOrEqual(300);
    expect(n.body).not.toMatch(/\n/);
    expect(n.body.startsWith('DHL JJD000390007878901234, xxx')).toBe(true);
    expect(n.tag).toBe('parcel-JJD000390007878901234');
    expect(notificationFor(t, { number: 'A B/C', status: 'failed' }).tag).toBe('parcel-ABC');
  });

  it('names the site a tracking link from the message leads to', () => {
    const label = (trackingUrl) => trackLabel(t, detectParcels({
      html: `<script type="application/ld+json">${JSON.stringify({ '@type': 'ParcelDelivery', trackingNumber: '00340434161094042557', carrier: 'DHL', ...(trackingUrl ? { trackingUrl } : {}) })}</script>`,
    })[0]);
    expect(label()).toBe('Track at DHL');
    expect(label('https://shop.example/track/1')).toBe('Track at shop.example');
    const long = label(`https://www.dhl.com.${'a'.repeat(50)}.shop.example/`);
    expect(long).toHaveLength(40);
    expect(long).toMatch(/^Track at ….*\.shop\.example$/);
  });

  it('says Track online when the link opens 17TRACK, even with a carrier name', () => {
    const number = '800000000000000012';
    const other = { number, carrier: 'other', carrierName: 'Swiss Post', trackingUrl: publicTrackingUrl(number) };
    expect(trackLabel(t, other)).toBe('Track online');
    expect(trackLabel(t, detectParcels({ text: 'Your parcel RR123456785CH is on its way' })[0])).toBe('Track online');
  });

  it('gives the delivery day as the carrier says it, whatever the time zones', () => {
    for (const value of ['2026-10-13', '2026-10-13T00:00:00Z', '2026-10-13T00:00:00+14:00', '2026-10-13T00:00:00-11:00', '2026-10-13T00:00']) {
      expect(formatDate(value, 'en')).toBe('Tue, Oct 13');
    }
    expect(formatDate('2026-10-13T12:00:00', 'en')).toBe('Tue, Oct 13');
  });

  it('formats numbers and times', () => {
    expect(shortNumber('00340434161094042557')).toBe('0034…2557');
    expect(shortNumber('1Z999AA1')).toBe('1Z999AA1');
    expect(formatTime('not a date', 'en')).toBe('');
    expect(formatTime('2026-10-12T07:55:00Z', 'de')).toMatch(/12\.10\.2026/);
  });
});
