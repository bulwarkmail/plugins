// Airports and airlines by IATA code, decoded on first use.
import { AIRPORTS, ZONES } from '../data/airports.js';
import { AIRLINES } from '../data/airlines.js';

let airports = null;
let airlines = null;

/** { code, city, lat, lon, zone } of an airport with scheduled flights, or null. */
export function airport(code) {
  if (!airports) {
    const zones = ZONES.split('|');
    airports = new Map(AIRPORTS.split('\n').map((line) => {
      const [id, city, lat, lon, zone] = line.split('|');
      return [id, { code: id, city, lat: Number(lat), lon: Number(lon), zone: zones[parseInt(zone, 36)] }];
    }));
  }
  return airports.get(code) ?? null;
}

/** Name of the airline with this two-character code, or ''. */
export function airlineName(code) {
  airlines ??= new Map(AIRLINES.split('\n').map((line) => line.split('|')));
  return airlines.get(code) ?? '';
}
