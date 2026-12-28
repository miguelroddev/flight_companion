// Lists airports that sit almost on top of each other.
//
//   npm run data:close            within 15 km
//   npm run data:close -- 5       within 5 km
//
// Two pins in one place usually mean one of two data problems: one airport
// listed under two codes (BSL and MLH are both EuroAirport Basel-Mulhouse), or
// an airport the borrowed data put at another airport's coordinates. Further apart,
// they are mostly real neighbours: a city's second airport, a seaplane base,
// two towns either side of a border. Fix what it finds in AIRPORT_MERGES and
// AIRPORT_FIXES in build-data.ts.
//
// Reads the file build-data.ts writes.
import { readFileSync } from "node:fs";
import { haversineDistanceKm } from "../src/data/geo.ts";
import { decodeNetwork } from "../worker/network.ts";

// Closer than this, two airports are practically the same spot: no two real
// airports' reference points sit this close together.
const SAME_SPOT_KM = 1;

const DEFAULT_MAX_KM = 15;

const maxKm = Number(process.argv[2] ?? DEFAULT_MAX_KM);
if (!(maxKm > 0)) throw new Error(`Not a distance in km: ${process.argv[2]}`);

const file = readFileSync(new URL("../backend/data/network.bin", import.meta.url));
const { airports, airlines, routes } = decodeNetwork(new Uint8Array(file).buffer);

// What flies to and from each airport, in either direction.
const served = airports.map(() => new Set<number>());
const flownBy = airports.map(() => new Set<number>());
for (let i = 0; i < routes.length; i++) {
  const [from, to] = [routes.source[i], routes.destination[i]];
  served[from].add(to);
  served[to].add(from);
  flownBy[from].add(routes.airline[i]);
  flownBy[to].add(routes.airline[i]);
}

const pairs: { one: number; other: number; km: number }[] = [];
for (let one = 0; one < airports.length; one++) {
  for (let other = one + 1; other < airports.length; other++) {
    const km = haversineDistanceKm(airports[one], airports[other]);
    if (km <= maxKm) pairs.push({ one, other, km });
  }
}
pairs.sort((a, b) => a.km - b.km);

function describe(index: number): string {
  const { iata, name, city } = airports[index];
  return `${iata}  ${name}, ${city} · ${served[index].size} airports served`;
}

function verdict({ one, other, km }: (typeof pairs)[number]): string {
  if (km < SAME_SPOT_KM) {
    return "SAME SPOT: one airport under two codes, or one of them at the wrong coordinates";
  }
  if (served[one].has(other)) return "separate: there are flights between them";
  return "nearby: most likely two real airports";
}

const indent = " ".repeat(11);
for (const pair of pairs) {
  const { one, other, km } = pair;
  const shared = [...flownBy[one]].filter((airline) => flownBy[other].has(airline));
  console.log(`${km.toFixed(2).padStart(6)} km  ${describe(one)}`);
  console.log(`${indent}${describe(other)}`);
  console.log(
    `${indent}airlines in common: ${shared.map((i) => airlines[i].name).join(", ") || "none"}`,
  );
  console.log(`${indent}-> ${verdict(pair)}\n`);
}
const sameSpot = pairs.filter(({ km }) => km < SAME_SPOT_KM).length;
console.log(`${pairs.length} pairs within ${maxKm} km, ${sameSpot} of them on the same spot.`);
