// Turns a refresh of the route data into the file build-data.ts reads.
//
//   npm run data:convert                        the newest refresh
//   npm run data:convert -- refresh-20261224    a given one
//
// Since December 2026 the borrowed is a folder, backend/data/refresh-<date>, with
// the list of airports (listing.json) and one page per airport (checkpoints/).
// This writes them as backend/data/airline_routes.json, replacing it: keep a
// copy of the old one to compare against.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const DATA = new URL("../backend/data/", import.meta.url);
const OUTPUT = new URL("airline_routes.json", DATA);

// Airlines the source does not mark as carrying passengers, though they do,
// checked by hand. Every other unmarked airline is left out: among them are
// cargo and charter operators, and airlines that only sell others' flights.
const PASSENGER_AIRLINES = new Set([
  "TOM", // TUI, from the UK
  "IU", // Super Air Jet
  "QP", // Akasa Air
  "2T", // BermudAir
  "KR", // Cambodia Airways
  "RF", // Aero K Airlines
  "GV", // Grant Aviation
  "VRH", // Varesh Airlines
  "TBZ", // ATA Airlines
]);

type Text = string | null;

type ListedAirport = {
  IATA: string;
  name: Text;
  city_name: Text;
  country: Text;
  latitude: Text;
  longitude: Text;
};

type AirlineFlags = {
  name: Text;
  active: string | number | null;
  is_scheduled_passenger: string | number | null;
  is_nonscheduled_passenger: string | number | null;
};

type Page = {
  iata: string;
  // The airlines on this page, by code
  flags: Record<string, AirlineFlags>;
  routes: {
    iata: string;
    min: number;
    // Every airline on the route, passenger or not
    listed: string[];
    airport: Pick<ListedAirport, "name" | "city_name" | "country"> | null;
  }[];
};

type ConvertedAirport = {
  name: Text;
  city_name: Text;
  country: Text;
  latitude: Text;
  longitude: Text;
  routes: { iata: string; min: number; carriers: { iata: string; name: Text }[] }[];
};

function readJson<T>(url: URL): T {
  return JSON.parse(readFileSync(url, "utf8"));
}

function newestRefresh(): string {
  const newest = readdirSync(DATA)
    .filter((name) => /^refresh-\d{8}$/.test(name))
    .sort()
    .at(-1);
  if (!newest) throw new Error("No backend/data/refresh-<date> folder to convert.");
  return newest;
}

function isPassengerAirline(code: string, flags: AirlineFlags): boolean {
  if (String(flags.active) !== "1") return false;
  return (
    PASSENGER_AIRLINES.has(code) ||
    String(flags.is_scheduled_passenger) === "1" ||
    String(flags.is_nonscheduled_passenger) === "1"
  );
}

function main() {
  const refresh = process.argv[2] ?? newestRefresh();
  const folder = new URL(`${refresh}/`, DATA);
  const listing = readJson<ListedAirport[]>(new URL("listing.json", folder));
  const checkpoints = new URL("checkpoints/", folder);
  const pages = readdirSync(checkpoints)
    .filter((file) => file.endsWith(".json"))
    .map((file) => readJson<Page>(new URL(file, checkpoints)));

  // From every page together: a page sometimes lists an airline without
  // describing it, and another page does.
  const airlines = new Map<string, AirlineFlags>();
  for (const page of pages) {
    for (const [code, flags] of Object.entries(page.flags)) airlines.set(code, flags);
  }

  const converted: Record<string, ConvertedAirport> = {};
  for (const { IATA, name, city_name, country, latitude, longitude } of listing) {
    // The list repeats a code now and then; the first entry stands.
    converted[IATA] ??= { name, city_name, country, latitude, longitude, routes: [] };
  }

  // Some destinations are missing from the list. Their routes give a name but
  // no coordinates, which the previous data may have.
  const previous: Record<string, ConvertedAirport> = existsSync(OUTPUT) ? readJson(OUTPUT) : {};
  const unplaced = new Set<string>();
  for (const { iata, airport } of pages.flatMap((page) => page.routes)) {
    if (iata in converted) continue;
    const known = previous[iata];
    converted[iata] = {
      name: airport?.name ?? known?.name ?? null,
      city_name: airport?.city_name ?? known?.city_name ?? null,
      country: airport?.country ?? known?.country ?? null,
      latitude: known?.latitude ?? null,
      longitude: known?.longitude ?? null,
      routes: [],
    };
    if (!known?.latitude) unplaced.add(iata);
  }

  const undescribed = new Set<string>();
  for (const page of pages) {
    converted[page.iata].routes = page.routes.map(({ iata, min, listed }) => ({
      iata,
      min,
      carriers: [...new Set(listed)].flatMap((code) => {
        const flags = airlines.get(code);
        if (!flags) undescribed.add(code);
        return flags && isPassengerAirline(code, flags) ? [{ iata: code, name: flags.name }] : [];
      }),
    }));
  }

  writeFileSync(OUTPUT, JSON.stringify(converted));
  console.log(
    `${refresh}: ${pages.length} airport pages converted to backend/data/airline_routes.json`,
  );
  if (unplaced.size > 0) {
    console.log(
      `  No coordinates, so off the map unless AIRPORT_FIXES has them: ${[...unplaced].sort().join(", ")}`,
    );
  }
  if (undescribed.size > 0) {
    console.log(`  Airlines no page describes, left out: ${[...undescribed].sort().join(", ")}`);
  }
}

main();
