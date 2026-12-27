// The whole flight network in memory: every airport, airline and route.
//
// It is read-only and small (under 1.5 MB), so the Worker loads it once and
// answers from memory instead of querying a database. Scanning every route
// takes about a millisecond, and Cloudflare's free plan bills a D1 database
// per row scanned, which filtering the map would exhaust in a few clicks.
//
// Stored as one file: a JSON header with the airports and airlines, then the
// routes as packed 16-bit columns, which need no parsing. encodeNetwork runs in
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

type Header = {
  airports: Omit<Airport, "routeCount">[];
  airlines: Airline[];
  routeCount: number;
};

export function encodeNetwork(
  { airports, airlines }: Pick<Header, "airports" | "airlines">,
  routes: Routes,
): Uint8Array {
  const header = new TextEncoder().encode(
    JSON.stringify({ airports, airlines, routeCount: routes.length } satisfies Header),
  );
  const start = columnsStart(header.length);
  const columnBytes = routes.length * Uint16Array.BYTES_PER_ELEMENT;
  const file = new Uint8Array(start + COLUMNS.length * columnBytes);
  new DataView(file.buffer).setUint32(0, header.length, true);
  file.set(header, 4);
  COLUMNS.forEach((name, i) => {
    new Uint16Array(file.buffer, start + i * columnBytes, routes.length).set(routes[name]);
  });
  return file;
}

export function decodeNetwork(file: ArrayBuffer): Network {
  const headerLength = new DataView(file).getUint32(0, true);
  const header: Header = JSON.parse(
    new TextDecoder().decode(new Uint8Array(file, 4, headerLength)),
  );
  const length = header.routeCount;
  const start = columnsStart(headerLength);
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

  const firstRoute = new Uint32Array(header.airports.length + 1);
  for (const source of routes.source) firstRoute[source + 1]++;
  for (let i = 1; i < firstRoute.length; i++) firstRoute[i] += firstRoute[i - 1];
  return {
    airports: header.airports.map((airport, i) => ({
      ...airport,
      routeCount: firstRoute[i + 1] - firstRoute[i],
    })),
    airlines: header.airlines,
    routes,
    airportIndex: new Map(header.airports.map(({ iata }, i) => [iata, i])),
    firstRoute,
  };
}

// The header follows its own 4-byte length, padded to an even offset because
// 16-bit columns cannot start on an odd one.
function columnsStart(headerLength: number): number {
  return 4 + headerLength + (headerLength % 2);
}
