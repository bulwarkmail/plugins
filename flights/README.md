# Flights

Finds the flights in your mail and shows each on a card: a map with the
route, airports, terminals, times and duration, and while the plane is in
the air, where it is and how long it still takes.

![The flight card, light](media/screenshots/1-flight.webp)
![The flight card, dark](media/screenshots/2-flight-dark.webp)

A mail about flights gets one notice above its text. *Show flight* opens the
card beside it, on a phone as a sheet. Several flights in one mail are tabs
on the same card.

Needs Bulwark 1.24.0 or later. Nothing has to be set up.

## Finding flights

Flights the airline marked up itself (schema.org `Flight` in JSON-LD) are
taken as they are. Otherwise the text is searched for flight numbers. Since
"A4 100" looks like one too, a number counts only with a date and two of
these: a word like "flight" before it, the airline's name in the mail, two
airports beside it.

## Where the data comes from

| What | From |
| --- | --- |
| Map | [OpenFreeMap](https://openfreemap.org) vector tiles, OpenStreetMap data, drawn by the plugin |
| Live position | [adsb.lol](https://www.adsb.lol) (ODbL), volunteers' ADS-B receivers |
| Route and radio callsign of a flight number | [adsbdb](https://www.adsbdb.com) |
| Airports | OurAirports (public domain), in the plugin |
| Airlines | Wikidata (CC0), in the plugin |

All of them are free and need no key. The *API key* field on the admin page
stays empty; the webmail asks for such a field with every service a plugin
reaches through its server.

ADS-B says where a plane is, not whether it is on time, so the card has no
delays, gates or baggage belts. Some airlines fly under a callsign that
differs from the flight number (LH900 as DLH4H), and there is little
reception over oceans: such a flight shows no live position.

## Privacy

Reading the mail happens in the browser. Nothing is sent before you press
*Show flight*. Then

- your browser loads the map around the route from OpenFreeMap,
- the webmail's server sends the flight number to adsbdb and the callsign to
  adsb.lol, from half an hour before the flight until some hours after it, or
  when the mail doesn't name the airports.

## Development

```
node flights/scripts/build-data.mjs <folder>   # airports and airlines, see the script
node scripts/build.mjs flights
npx vitest run flights
npx playwright test -c e2e/playwright.config.mjs flights.spec
```
