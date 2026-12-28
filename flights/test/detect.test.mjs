import { describe, expect, it } from 'vitest';
import { detectFlights } from '../src/lib/detect.js';

const mail = (text, extra = {}) => ({ subject: '', from: [], text, receivedAt: '2026-12-20T10:00:00Z', source: '', ...extra });
const brief = (m) => detectFlights(m).map((f) => [f.code + f.number, f.from, f.to, f.dep || f.date, f.arr].join(' ').trim());

describe('flights in the text', () => {
  it('reads a German booking with everything the card needs', () => {
    const [f] = detectFlights(mail('Ihr Flug OU 415 mit Croatia Airlines\nFrankfurt (FRA), Terminal 1 - Zagreb (ZAG)\nAbflug: Fr, 1. Januar 2027 um 20:55 Uhr\nAnkunft: 22:20 Uhr'));
    expect(f).toMatchObject({ code: 'OU', number: '415', airline: 'Croatia Airlines', from: 'FRA', to: 'ZAG', depTerminal: '1', dep: '2027-01-01T20:55', arr: '2027-01-01T22:20' });
  });

  it('gives each flight of a round trip its own date and route', () => {
    expect(brief(mail('Flight LH400\n12 Mar 2027\nFrankfurt (FRA) 10:55 - New York (JFK) 13:45\n\nFlight LH401\n20 Mar 2027\nNew York (JFK) 16:10 - Frankfurt (FRA) 05:30')))
      .toEqual(['LH400 FRA JFK 2027-03-12T10:55 2027-03-12T13:45', 'LH401 JFK FRA 2027-03-20T16:10 2027-03-21T05:30']);
  });

  it('handles numbers that stand under their route', () => {
    expect(brief(mail('Lufthansa\n12.03.2027 FRA - MUC 08:00 09:00\nLH 100\n14.03.2027 MUC - FRA 18:00 19:05\nLH 119')))
      .toEqual(['LH100 FRA MUC 2027-03-12T08:00 2027-03-12T09:00', 'LH119 MUC FRA 2027-03-14T18:00 2027-03-14T19:05']);
  });

  it('reads 12-hour clocks, month-first dates and leaves boarding times out', () => {
    expect(brief(mail('Your flight UA 900\nMarch 5, 2027\nBoarding 1:20 PM\nSan Francisco (SFO) 2:05 PM to London (LHR) 8:15 AM')))
      .toEqual(['UA900 SFO LHR 2027-03-05T14:05 2027-03-06T08:15']);
  });

  it('takes the next year for a date without one', () => {
    expect(brief(mail('Flight OU415 on 1 Jan, FRA - ZAG'))).toEqual(['OU415 FRA ZAG 2027-01-01']);
  });

  it.each([
    ['paper sizes and prices', 'Order of 12 January 2027: A4 500 sheets, 20:00 delivery, US 100'],
    ['a flight number without a date', 'Flight LH400 from FRA to JFK'],
    ['an order number', 'Invoice AB 1234 of 3 March 2027, ship to BER'],
    ['a meeting room', 'Meeting in EN 101 on 4 March 2027 at 10:00'],
  ])('finds nothing in %s', (_name, text) => {
    expect(brief(mail(text))).toEqual([]);
  });

  it('stays fast on a long message', () => {
    const start = performance.now();
    detectFlights(mail('LH 400 flight 12 March 2027 FRA (FRA) 10:55 ( '.repeat(3000)));
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('schema.org markup', () => {
  const html = (o) => `--- HTML Version ---\n<script type="application/ld+json">${JSON.stringify(o)}</script>`;
  it('wins over the text', () => {
    const source = html({ '@type': 'FlightReservation', reservationFor: { '@type': 'Flight', flightNumber: '415', airline: { name: 'Croatia Airlines', iataCode: 'OU' },
      departureAirport: { iataCode: 'FRA' }, arrivalAirport: { iataCode: 'ZAG' }, departureTime: '2027-01-01T20:55:00+01:00', arrivalTime: '2027-01-01T22:20:00+01:00', departureTerminal: 'Terminal 1' } });
    expect(detectFlights(mail('Flight LH400 on 1 Jan 2027 FRA - JFK', { source }))).toEqual([{ code: 'OU', number: '415', airline: 'Croatia Airlines',
      date: '2027-01-01', from: 'FRA', to: 'ZAG', dep: '2027-01-01T20:55', arr: '2027-01-01T22:20', depTerminal: '1', arrTerminal: '' }]);
  });
});
