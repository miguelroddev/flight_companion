// The whole flight network in memory: every airport, airline and route.
//
// It is read-only and small (under 1.5 MB), so the Worker loads it once and
// answers from memory instead of querying a database. Scanning every route
// takes about a millisecond, and Cloudflare's free plan bills a D1 database
// per row scanned, which filtering the map would exhaust in a few clicks.
//
// Stored as one file: the airports and the airlines as JSON, then the routes as
// packed 16-bit columns, which need no parsing. encodeNetwork runs in
// scripts/build-data.ts and decodeNetwork in the Worker.
import type { Airline, Airport } from "../src/api/flights.ts";

// The columns, in the order they are stored.
const COLUMNS = ["source", "destination", "airline", "durationMinutes", "distanceKm"] as const;

// In durationMinutes: the flying time is not known.
export const UNKNOWN = 0xffff;

// One entry per airline's service between two airports, in one direction.
// Entry i of every column describes the same route. Sorted by source, then
// destination, then airline.
export type Routes = {
  length: number;
  // Indexes into Network.airports
  source: Uint16Array;
  destination: Uint16Array;
  // Index into Network.airlines
  airline: Uint16Array;
  // UNKNOWN when it is not known
  durationMinutes: Uint16Array;
  distanceKm: Uint16Array;
};

export type Network = {
  // By IATA code
  airports: Airport[];
  // By name
  airlines: Airline[];
  routes: Routes;
  // Index into airports, by IATA code
  airportIndex: Map<string, number>;
  // The routes leaving airport i are firstRoute[i] up to, not including,
  // firstRoute[i + 1].
  firstRoute: Uint32Array;
};

// The lengths the file starts with: of both JSON lists, in bytes, and of every
// column.
const PREFIX_BYTES = 3 * Uint32Array.BYTES_PER_ELEMENT;

export function encodeNetwork(airports: Airport[], airlines: Airline[], routes: Routes): Uint8Array {
  const lists = [airports, airlines].map((list) => new TextEncoder().encode(JSON.stringify(list)));
  const lengths = [lists[0].length, lists[1].length, routes.length];
  const start = columnsStart(lengths[0], lengths[1]);
  const columnBytes = routes.length * Uint16Array.BYTES_PER_ELEMENT;
  const file = new Uint8Array(start + COLUMNS.length * columnBytes);
  new Uint32Array(file.buffer, 0, lengths.length).set(lengths);
  file.set(lists[0], PREFIX_BYTES);
  file.set(lists[1], PREFIX_BYTES + lengths[0]);
  COLUMNS.forEach((name, i) => {
    new Uint16Array(file.buffer, start + i * columnBytes, routes.length).set(routes[name]);
  });
  return file;
}

// The list of every airport as JSON, ready to send: the largest answer there is
// and the first one every visitor asks for, so it is never built from scratch.
export function airportsJson(file: ArrayBuffer): Uint8Array<ArrayBuffer> {
  const [airportsLength] = new Uint32Array(file, 0, 1);
  return new Uint8Array(file, PREFIX_BYTES, airportsLength);
}

export function decodeNetwork(file: ArrayBuffer): Network {
  const [airportsLength, airlinesLength, length] = new Uint32Array(file, 0, 3);
  const parse = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));
  const airports: Airport[] = parse(airportsJson(file));
  const airlines: Airline[] = parse(
    new Uint8Array(file, PREFIX_BYTES + airportsLength, airlinesLength),
  );

  const start = columnsStart(airportsLength, airlinesLength);
  const column = (name: (typeof COLUMNS)[number]) =>
    new Uint16Array(
      file,
      start + COLUMNS.indexOf(name) * length * Uint16Array.BYTES_PER_ELEMENT,
      length,
    );
  const routes: Routes = {
    length,
    source: column("source"),
    destination: column("destination"),
    airline: column("airline"),
    durationMinutes: column("durationMinutes"),
    distanceKm: column("distanceKm"),
  };

  const firstRoute = new Uint32Array(airports.length + 1);
  airports.forEach(({ routeCount }, i) => {
    firstRoute[i + 1] = firstRoute[i] + routeCount;
  });
  return {
    airports,
    airlines,
    routes,
    airportIndex: new Map(airports.map(({ iata }, i) => [iata, i])),
    firstRoute,
  };
}

// Right after the lists, padded to an even offset because 16-bit columns cannot
// start on an odd one.
function columnsStart(airportsLength: number, airlinesLength: number): number {
  const end = PREFIX_BYTES + airportsLength + airlinesLength;
  return end + (end % 2);
}
