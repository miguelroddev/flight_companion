// Turns the borrowed routes into the single data file the Worker serves from.
//
//   npm run data:local    builds it and loads it for "npm run dev"
//   npm run data:remote   builds it and uploads it to the live site
//
// Reads backend/data/airline_routes.json, which convert-refresh.ts makes from a
// local refresh, and writes backend/data/network.bin. Both stay out of git:
// the data stays separate from the code.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Airline, Airport } from "../src/api/flights.ts";
import { haversineDistanceKm } from "../src/data/geo.ts";
import { encodeNetwork, UNKNOWN, type Routes } from "../worker/network.ts";
import { assignAlliances } from "./alliances.ts";

const SOURCE = new URL("../backend/data/airline_routes.json", import.meta.url);
const OUTPUT = new URL("../backend/data/network.bin", import.meta.url);

type BorrowedAirport = {
  name?: string | null;
  city_name?: string | null;
  latitude?: string | number | null;
  longitude?: string | number | null;
  routes?: {
    iata?: string;
    min?: string | number | null;
    carriers?: { iata?: string | null; name?: string | null }[] | null;
  }[] | null;
};

type AirportRow = Omit<Airport, "routeCount">;
type AirlineIdentity = { iata: string; name: string };

// Airport pairs the borrowed data has routes between that no airline flies, checked by
// hand. Dropped in both directions.
const BOGUS_ROUTES: readonly (readonly [string, string])[] = [
  // Karshi, Uzbekistan to Resende, a small airfield in Brazil: a 19-hour
  // "Uzbekistan Airways" flight that does not exist.
  ["KSQ", "REZ"],
  // United Nigeria's flights to Bayelsa, Nigeria, whose airport has no code of
  // its own, filed under Bastia's in Corsica.
  ["LOS", "BIA"],
  ["ABV", "BIA"],
  // Myanmar domestic flights of 40 to 90 minutes, filed under Noosa's code in
  // Australia. The times fit Mandalay, but nothing confirms it.
  ["NSA", "RGN"],
  ["NSA", "THL"],
  ["NSA", "NYU"],
  ["NSA", "HEH"],
];

// Airport pairs whose flying times are wrong, checked by hand. They are left
// unknown in both directions, whatever the airline.
const BOGUS_DURATIONS: readonly (readonly [string, string])[] = [
  // Anambra to Lagos and Abuja, under 400 km: 3 hours out and 23 back.
  ["ANA", "LOS"],
  ["ANA", "ABV"],
  // Two Kodiak Island seaplane bases 16 km apart: 23 hours.
  ["KOY", "KMY"],
];

// No airliner covers the ground faster than this, takeoff and landing included.
// A shorter flying time is an error in the borrowed data (Cancun to Havana in 7
// minutes, mostly time zones) and is left unknown.
const MAX_SPEED_KMH = 1150;

// Airlines the borrowed data names wrongly, checked by hand: the code has moved on to
// another airline.
const AIRLINE_NAMES: Record<string, string> = {
  BB: "Fly Erbil", // Seaborne Airlines
  LI: "Air Liaison", // LIAT
};

// Seaborne Airlines still shares BB with Fly Erbil. Its one route in the data,
// the St. Thomas to St. Croix seaplane, goes under its ICAO code instead.
const SEABORNE: AirlineIdentity = { iata: "SBS", name: "Seaborne Airlines" };
const SEABORNE_AIRPORTS = new Set(["SPB", "SSB"]);

// One airport the borrowed data lists under two codes, checked by hand (found with
// close-airports.ts): the first code's routes move onto the second
// and the first is dropped, so the map shows one pin.
const AIRPORT_MERGES: Record<string, string> = {
  // Palm Beach's code changed from PBI to DJT in 2026, and a few routes are
  // still filed under the old one.
  PBI: "DJT",
  // EuroAirport Basel-Mulhouse-Freiburg has a Swiss code (BSL) and a French one
  // (MLH), and airlines file under either. BSL's city already names Mulhouse,
  // so a search for it still finds the airport.
  MLH: "BSL",
  // Alexandria's airport, Borg El Arab, took over the code of the closed one in
  // the city in 2026.
  HBE: "ALY",
};

// Airports the borrowed data describes wrongly, checked by hand: these fields replace
// the dataset's.
const AIRPORT_FIXES: Record<string, Partial<AirportRow>> = {
  // Itilleq's heliport, 45 km south of Sisimiut (its one route), was put on top
  // of Ilulissat airport, 300 km north.
  QJG: { lat: 66.57778, lng: -53.5 },
  // AHA is Maa Mahamaya Airport in Ambikapur, India, as its Alliance Air routes
  // to Delhi and Kolkata say. The borrowed data had it as Naha Air Force Base, on top
  // of Okinawa's airport.
  AHA: { name: "Maa Mahamaya Airport", city: "Ambikapur", lat: 22.98725, lng: 83.196139 },
  // Still at the closed airport the code used to belong to (see HBE above).
  ALY: { lat: 30.932481, lng: 29.696462 },
  // ANA is Anambra's airport in Nigeria, as its United Nigeria routes to Lagos
  // and Abuja say. The borrowed data has it as an airstrip in Kenya.
  ANA: {
    name: "Chinua Achebe International Airport",
    city: "Anambra",
    lat: 6.2672,
    lng: 6.8713,
  },
  // Three degrees too far east: it is 27 km from Gizo, its one route.
  VEV: { lat: -7.9128, lng: 156.706 },
  // Was put next to Chub Cay, 145 km to the east.
  CXY: { name: "Cat Cay Airport", lat: 25.555, lng: -79.276 },
  // In the right place, under the name of a coast guard station in Alaska.
  SKJ: { name: "Singkawang Airport" },
  // The borrowed data has no coordinates for these. Leshan opened in December 2026.
  LSG: { lat: 29.4425, lng: 103.7389 },
  DEJ: { lat: 28.121, lng: 108.1631 },
  PSD: { lat: 31.2794, lng: 32.24 },
};

// The borrowed data occasionally yields null, or a stray trailing comma.
function parseCoordinate(value: string | number | null | undefined): number | null {
  const text = String(value ?? "").split(",")[0].trim();
  const parsed = Number(text);
  return text === "" || Number.isNaN(parsed) ? null : parsed;
}

// Airports usable as a map pin, by IATA code. Merged-away codes are left out.
function collectAirports(borrowed: Record<string, BorrowedAirport>): Map<string, AirportRow> {
  const airports = new Map<string, AirportRow>();
  for (const [iata, entry] of Object.entries(borrowed)) {
    if (iata in AIRPORT_MERGES) continue;
    const lat = AIRPORT_FIXES[iata]?.lat ?? parseCoordinate(entry.latitude);
    const lng = AIRPORT_FIXES[iata]?.lng ?? parseCoordinate(entry.longitude);
    if (lat === null || lng === null) continue;
    airports.set(iata, {
      iata,
      name: entry.name || iata,
      city: entry.city_name || "",
      ...AIRPORT_FIXES[iata],
      lat,
      lng,
    });
  }
  return airports;
}

// The pairs as "FROM-TO" keys, in both directions.
function bothWays(pairs: readonly (readonly [string, string])[]): Set<string> {
  return new Set(pairs.flatMap(([a, b]) => [`${a}-${b}`, `${b}-${a}`]));
}

// The airline to show for a borrowed one on a given route.
function identifyAirline(
  code: string,
  name: string | null | undefined,
  source: string,
  destination: string,
): AirlineIdentity {
  if (code === "BB" && SEABORNE_AIRPORTS.has(source) && SEABORNE_AIRPORTS.has(destination)) {
    return SEABORNE;
  }
  return { iata: code, name: AIRLINE_NAMES[code] ?? (name || code) };
}

type Service = { source: string; destination: string; airline: string; minutes: number | null };

// One service per airline per direction between two airports, plus the airlines.
function collectServices(
  borrowed: Record<string, BorrowedAirport>,
  airports: Map<string, AirportRow>,
): { services: Service[]; airlines: Airline[] } {
  const bogus = bothWays(BOGUS_ROUTES);
  const bogusDurations = bothWays(BOGUS_DURATIONS);
  const services = new Map<string, Service>();
  const airlines = new Map<string, Airline>();

  for (const [borrowedIata, entry] of Object.entries(borrowed)) {
    // Routes filed under a merged-away code belong to the airport kept.
    const source = AIRPORT_MERGES[borrowedIata] ?? borrowedIata;
    if (!airports.has(source)) continue;
    for (const route of entry.routes ?? []) {
      if (!route.iata) continue;
      const destination = AIRPORT_MERGES[route.iata] ?? route.iata;
      if (destination === source || !airports.has(destination)) continue;
      if (bogus.has(`${source}-${destination}`)) continue;

      const borrowedMinutes = route.min == null ? null : Math.trunc(Number(route.min));
      const km = haversineDistanceKm(airports.get(source)!, airports.get(destination)!);
      const credible =
        borrowedMinutes !== null &&
        !bogusDurations.has(`${source}-${destination}`) &&
        km <= (borrowedMinutes / 60) * MAX_SPEED_KMH;
      const minutes = credible ? borrowedMinutes : null;
      for (const carrier of route.carriers ?? []) {
        if (!carrier.iata) continue;
        const { iata: airline, name } = identifyAirline(
          carrier.iata,
          carrier.name,
          source,
          destination,
        );
        if (!airlines.has(airline)) {
          airlines.set(airline, { iata: airline, icao: null, name, alliance: null });
        }
        const key = `${source}-${destination}-${airline}`;
        if (!services.has(key)) services.set(key, { source, destination, airline, minutes });
      }
    }
  }
  return { services: [...services.values()], airlines: [...airlines.values()] };
}

function indexByIata(rows: { iata: string | null }[]): Map<string | null, number> {
  return new Map(rows.map((row, i) => [row.iata, i]));
}

// A value a 16-bit column can hold: a silent overflow would corrupt the data.
function uint16(value: number, what: string): number {
  if (!Number.isInteger(value) || value < 0 || value >= UNKNOWN) {
    throw new Error(`${what} does not fit the data file: ${value}`);
  }
  return value;
}

function main() {
  if (!existsSync(SOURCE)) {
    throw new Error(
      "backend/data/airline_routes.json not found. Make it from a local refresh with: npm run data:convert",
    );
  }
  const borrowed: Record<string, BorrowedAirport> = JSON.parse(readFileSync(SOURCE, "utf8"));
  const usable = collectAirports(borrowed);
  const { services, airlines } = collectServices(borrowed, usable);

  // An airport earns its place only if something flies out of it or into it.
  const connected = new Set(services.flatMap(({ source, destination }) => [source, destination]));
  const airports = [...usable.values()]
    .filter(({ iata }) => connected.has(iata))
    .sort((a, b) => (a.iata < b.iata ? -1 : 1));
  // Then by code: two carriers can share a name.
  const sortKey = (airline: Airline) => `${airline.name}\n${airline.iata}`;
  airlines.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));
  const allianceProblems = assignAlliances(airlines);

  const airportIndex = indexByIata(airports);
  const airlineIndex = indexByIata(airlines);
  const rows = services
    .map(({ source, destination, airline, minutes }) => ({
      source: airportIndex.get(source)!,
      destination: airportIndex.get(destination)!,
      airline: airlineIndex.get(airline)!,
      minutes,
    }))
    .sort(
      (a, b) =>
        a.source - b.source || a.destination - b.destination || a.airline - b.airline,
    );

  const routes: Routes = {
    length: rows.length,
    source: Uint16Array.from(rows, (row) => uint16(row.source, "airport")),
    destination: Uint16Array.from(rows, (row) => uint16(row.destination, "airport")),
    airline: Uint16Array.from(rows, (row) => uint16(row.airline, "airline")),
    durationMinutes: Uint16Array.from(rows, (row) =>
      row.minutes === null ? UNKNOWN : uint16(row.minutes, "duration"),
    ),
    distanceKm: Uint16Array.from(rows, (row) =>
      uint16(
        Math.round(haversineDistanceKm(airports[row.source], airports[row.destination])),
        "distance",
      ),
    ),
  };

  const routeCounts = new Uint32Array(airports.length);
  for (const source of routes.source) routeCounts[source]++;
  const file = encodeNetwork(
    airports.map((airport, i) => ({ ...airport, routeCount: routeCounts[i] })),
    airlines,
    routes,
  );
  writeFileSync(OUTPUT, file);
  console.log(
    `${airports.length} airports, ${airlines.length} airlines, ${rows.length} routes: ` +
      `${Math.round(file.length / 1024)} KB in backend/data/network.bin`,
  );
  for (const problem of allianceProblems) console.log(`  Alliance: ${problem}`);
}

main();
