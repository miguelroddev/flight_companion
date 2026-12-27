// Turns the borrowed routes into the single data file the Worker serves from.
//
//   npm run data:local   builds it and loads it for "npm run dev"
//
// Reads backend/data/airline_routes.json, which borrowed_airline_routes.py in the
// same folder downloads, and writes backend/data/network.bin. Both stay out of
// git: the data is kept separate from the code.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Airline, Airport } from "../src/api/flights.ts";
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

// Airport pairs the borrowed has routes between that no airline flies, checked by
// hand. Dropped in both directions.
const BOGUS_ROUTES: readonly (readonly [string, string])[] = [
  // Karshi, Uzbekistan to Resende, a small airfield in Brazil: a 19-hour
  // "Uzbekistan Airways" flight that does not exist.
  ["KSQ", "REZ"],
];

// One airport the borrowed lists under two codes, checked by hand (found with
// backend/app/close_airports.py): the first code's routes move onto the second
// and the first is dropped, so the map shows one pin.
const AIRPORT_MERGES: Record<string, string> = {
  // Palm Beach's code changed from PBI to DJT in 2026, and a few routes are
  // still filed under the old one.
  PBI: "DJT",
  // EuroAirport Basel-Mulhouse-Freiburg has a Swiss code (BSL) and a French one
  // (MLH), and airlines file under either. BSL's city already names Mulhouse,
  // so a search for it still finds the airport.
  MLH: "BSL",
};

// Airports the borrowed describes wrongly, checked by hand: these fields replace
// the borrowed's.
const AIRPORT_FIXES: Record<string, Partial<AirportRow>> = {
  // Itilleq's heliport, 45 km south of Sisimiut (its one route), was put on top
  // of Ilulissat airport, 300 km north.
  QJG: { lat: 66.57778, lng: -53.5 },
  // AHA is Maa Mahamaya Airport in Ambikapur, India, as its Alliance Air routes
  // to Delhi and Kolkata say. The borrowed had it as Naha Air Force Base, on top
  // of Okinawa's airport.
  AHA: { name: "Maa Mahamaya Airport", city: "Ambikapur", lat: 22.98725, lng: 83.196139 },
};

// The borrowed occasionally yields null, or a stray trailing comma.
function parseCoordinate(value: string | number | null | undefined): number | null {
  const text = String(value ?? "").split(",")[0].trim();
  const parsed = Number(text);
  return text === "" || Number.isNaN(parsed) ? null : parsed;
}

function greatCircleKm(a: AirportRow, b: AirportRow): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const lat1 = radians(a.lat);
  const lat2 = radians(b.lat);
  const h =
    Math.sin((lat2 - lat1) / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(radians(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h))));
}

// Airports usable as a map pin, by IATA code. Merged-away codes are left out.
function collectAirports(borrowed: Record<string, BorrowedAirport>): Map<string, AirportRow> {
  const airports = new Map<string, AirportRow>();
  for (const [iata, borrowed] of Object.entries(borrowed)) {
    if (iata in AIRPORT_MERGES) continue;
    const lat = AIRPORT_FIXES[iata]?.lat ?? parseCoordinate(borrowed.latitude);
    const lng = AIRPORT_FIXES[iata]?.lng ?? parseCoordinate(borrowed.longitude);
    if (lat === null || lng === null) continue;
    airports.set(iata, {
      iata,
      name: borrowed.name || iata,
      city: borrowed.city_name || "",
      ...AIRPORT_FIXES[iata],
      lat,
      lng,
    });
  }
  return airports;
}

type Service = { source: string; destination: string; airline: string; minutes: number | null };

// One service per airline per direction between two airports, plus the airlines.
function collectServices(
  borrowed: Record<string, BorrowedAirport>,
  airports: Map<string, AirportRow>,
): { services: Service[]; airlines: Airline[] } {
  const bogus = new Set(BOGUS_ROUTES.flatMap(([a, b]) => [`${a}-${b}`, `${b}-${a}`]));
  const services = new Map<string, Service>();
  const airlines = new Map<string, Airline>();

  for (const [borrowedIata, borrowed] of Object.entries(borrowed)) {
    // Routes filed under a merged-away code belong to the airport kept.
    const source = AIRPORT_MERGES[borrowedIata] ?? borrowedIata;
    if (!airports.has(source)) continue;
    for (const route of borrowed.routes ?? []) {
      if (!route.iata) continue;
      const destination = AIRPORT_MERGES[route.iata] ?? route.iata;
      if (destination === source || !airports.has(destination)) continue;
      if (bogus.has(`${source}-${destination}`)) continue;

      const minutes = route.min == null ? null : Math.trunc(Number(route.min));
      for (const carrier of route.carriers ?? []) {
        const airline = carrier.iata;
        if (!airline) continue;
        if (!airlines.has(airline)) {
          airlines.set(airline, {
            iata: airline,
            icao: null,
            name: carrier.name || airline,
            alliance: null,
          });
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
      "backend/data/airline_routes.json not found. Download it first with: python backend/data/borrowed_airline_routes.py",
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
      uint16(greatCircleKm(airports[row.source], airports[row.destination]), "distance"),
    ),
  };

  const file = encodeNetwork({ airports, airlines }, routes);
  writeFileSync(OUTPUT, file);
  console.log(
    `${airports.length} airports, ${airlines.length} airlines, ${rows.length} routes: ` +
      `${Math.round(file.length / 1024)} KB in backend/data/network.bin`,
  );
  for (const problem of allianceProblems) console.log(`  Alliance: ${problem}`);
}

main();
