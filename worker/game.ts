// The route game: fly from one airport to another with no direct flight between
// them, one leg at a time, and be scored against the best route there is.
//
// The best route is the one with the fewest flights, and of those the shortest
// by distance. Flights come first: every extra connection is time and hassle
// that a shorter way cannot make up for, so distance only settles between
// routes with as many flights.
import type { Difficulty, GamePuzzle, GameResult, GameRoute } from "../src/api/flights.ts";
import { haversineDistanceKm } from "../src/data/geo.ts";
import { choiceParam, countParam, HttpError, requiredParam } from "./http.ts";
import type { Network } from "./network.ts";
import { PythonRandom } from "./pythonRandom.ts";

// Taken off the score for every flight more than the best route takes.
const FLIGHT_PENALTY = 150;

// Longest route a player may fly, and so the longest puzzle there can be.
const MAX_FLIGHTS = 6;

// Routes with as many flights as the best one, and within this fraction of its
// distance, count as the best: two routes can differ by a few km through
// neighbouring hubs, and rounding the distances to whole km should never cost a
// perfect score.
const PERFECT_MARGIN = 0.005;

const PERFECT_SCORE = 1000;

type PuzzleRules = {
  // Both ends of the puzzle are airports with this many outbound routes, the
  // same measure the map sizes its pins by.
  minRoutes: number;
  maxRoutes: number;
  // The fewest flights the trip can be made in, whatever their cost.
  minFlights: number;
  maxFlights: number;
  // Straight-line distance between the ends: close pairs make dull puzzles.
  minKm: number;
};

// Changing these, or the data, changes which puzzle a shared link opens.
const RULES: Record<Difficulty, PuzzleRules> = {
  // Hub to hub, one stop away.
  easy: { minRoutes: 100, maxRoutes: Infinity, minFlights: 2, maxFlights: 2, minKm: 1500 },
  medium: { minRoutes: 25, maxRoutes: Infinity, minFlights: 2, maxFlights: 3, minKm: 2500 },
  // Regional airports, at least two stops apart.
  hard: { minRoutes: 8, maxRoutes: 24, minFlights: 3, maxFlights: 4, minKm: 3000 },
};

const DIFFICULTIES = Object.keys(RULES) as Difficulty[];

// Tries at a departure with a destination that fits the rules before giving up.
const PUZZLE_ATTEMPTS = 100;

const RANDOM_SEEDS = 1_000_000_000;

const DAY_MS = 86_400_000;

// 1 January 1970, counting days from 1 January of the year 1, as Python's
// date.toordinal() did when the first daily puzzles were dealt.
const EPOCH_DAY = 719_163;

// A route game. The daily one is the same for everyone all day (UTC); otherwise
// the seed picks it, or a random one is dealt without one.
export async function getPuzzle(network: Network, params: URLSearchParams): Promise<GamePuzzle> {
  const difficulty = choiceParam(params, "difficulty", DIFFICULTIES, "medium");
  const isDaily = choiceParam(params, "daily", ["true", "false"], "false") === "true";
  const now = Date.now();
  const seed = isDaily
    ? Math.floor(now / DAY_MS) + EPOCH_DAY
    : (countParam(params, "seed") ?? Math.floor(Math.random() * RANDOM_SEEDS));

  const [departure, arrival] = await makePuzzle(network, difficulty, seed);
  return {
    difficulty,
    seed,
    daily: isDaily ? new Date(now).toISOString().slice(0, 10) : null,
    departure: network.airports[departure],
    arrival: network.airports[arrival],
    maxFlights: MAX_FLIGHTS,
  };
}

// The best route between two airports, for a player who gives up.
export function getBestRoute(network: Network, params: URLSearchParams): GameRoute {
  const from = gameAirport(network, requiredParam(params, "from"));
  const to = gameAirport(network, requiredParam(params, "to"));
  return gameRoute(network, bestRoute(network, from, to));
}

// A finished route, scored against the best one between its ends.
export function scoreRoute(network: Network, params: URLSearchParams): GameResult {
  // Repeated, in flying order: ?path=LIS&path=FRA&path=NRT
  const codes = params.getAll("path").map((iata) => iata.toUpperCase());
  if (codes.length < 2 || codes.length > MAX_FLIGHTS + 1) {
    throw new HttpError(422, `path must name 2 to ${MAX_FLIGHTS + 1} airports`);
  }
  if (codes[0] === codes[codes.length - 1]) {
    throw new HttpError(422, "The route must end somewhere else");
  }
  const path = codes.map((iata) => network.airportIndex.get(iata) ?? -1);
  for (let i = 1; i < path.length; i++) {
    if (legKm(network, path[i - 1], path[i]) === null) {
      throw new HttpError(422, `No flight from ${codes[i - 1]} to ${codes[i]}`);
    }
  }

  const route = gameRoute(network, path);
  const best = gameRoute(network, bestRoute(network, path[0], path[path.length - 1]));
  return { route, best, score: score(best, route) };
}

function gameAirport(network: Network, iata: string): number {
  const index = network.airportIndex.get(iata.toUpperCase());
  if (index === undefined) throw new HttpError(404, `Airport ${iata.toUpperCase()} not found`);
  return index;
}

// The distance of the flight, or null when there is no such flight.
function legKm(network: Network, from: number, to: number): number | null {
  if (from < 0 || to < 0) return null;
  const { destination, distanceKm } = network.routes;
  for (let route = network.firstRoute[from]; route < network.firstRoute[from + 1]; route++) {
    if (destination[route] === to) return distanceKm[route];
  }
  return null;
}

// Of a route known to be flyable.
function gameRoute(network: Network, path: number[]): GameRoute {
  const legs = path.slice(1).map((to, i) => legKm(network, path[i], to)!);
  return {
    airports: path.map((airport) => network.airports[airport]),
    legKm: legs,
    totalKm: legs.reduce((total, km) => total + km, 0),
  };
}

// The best route, ends included: the fewest flights, then the shortest
// distance. Works outwards one flight at a time, keeping the shortest way to
// each airport first reached with that many.
//
// Equal routes are settled by the codes along the way, so the answer never
// changes between calls.
function bestRoute(network: Network, departure: number, arrival: number): number[] {
  const { source, destination, distanceKm } = network.routes;
  const count = network.airports.length;
  const flights = new Int8Array(count).fill(-1);
  const km = new Float64Array(count);
  const previous = new Int32Array(count).fill(-1);
  flights[departure] = 0;

  let reached = [departure];
  for (let flight = 1; flights[arrival] === -1 && reached.length > 0; flight++) {
    // Shortest first, then by code, which is the order airports are indexed in.
    reached.sort((a, b) => km[a] - km[b] || a - b);
    const next: number[] = [];
    for (const from of reached) {
      for (let route = network.firstRoute[from]; route < network.firstRoute[from + 1]; route++) {
        const to = destination[route];
        const total = km[from] + distanceKm[route];
        if (flights[to] === -1) {
          flights[to] = flight;
          next.push(to);
        } else if (flights[to] !== flight || total >= km[to]) {
          continue;
        }
        km[to] = total;
        previous[to] = source[route];
      }
    }
    reached = next;
  }
  if (flights[arrival] === -1) {
    const [from, to] = [departure, arrival].map((airport) => network.airports[airport].iata);
    throw new HttpError(404, `No way to fly from ${from} to ${to}`);
  }

  const path = [arrival];
  while (path[0] !== departure) path.unshift(previous[path[0]]);
  return path;
}

// The fewest flights to every airport reachable from the departure in at most
// limit of them; -1 for the others.
function flightsFrom(network: Network, departure: number, limit: number): Int8Array {
  const { destination } = network.routes;
  const flights = new Int8Array(network.airports.length).fill(-1);
  flights[departure] = 0;
  let reached = [departure];
  for (let flight = 1; flight <= limit; flight++) {
    const next: number[] = [];
    for (const from of reached) {
      for (let route = network.firstRoute[from]; route < network.firstRoute[from + 1]; route++) {
        const to = destination[route];
        if (flights[to] !== -1) continue;
        flights[to] = flight;
        next.push(to);
      }
    }
    reached = next;
  }
  return flights;
}

// A departure and an arrival fitting the difficulty's rules. The same seed
// always gives the same pair, as long as the network is unchanged.
async function makePuzzle(
  network: Network,
  difficulty: Difficulty,
  seed: number,
): Promise<[number, number]> {
  const rules = RULES[difficulty];
  const fits = network.airports.map(
    ({ routeCount }) => routeCount >= rules.minRoutes && routeCount <= rules.maxRoutes,
  );
  const pool = [...fits.keys()].filter((airport) => fits[airport]);
  const random = await PythonRandom.fromSeed(`${difficulty}:${seed}`);

  for (let attempt = 0; pool.length > 0 && attempt < PUZZLE_ATTEMPTS; attempt++) {
    const departure = random.choice(pool);
    const flights = flightsFrom(network, departure, rules.maxFlights);
    const arrivals = pool.filter(
      (airport) =>
        flights[airport] >= rules.minFlights &&
        Math.round(haversineDistanceKm(network.airports[departure], network.airports[airport])) >=
          rules.minKm,
    );
    if (arrivals.length > 0) return [departure, random.choice(arrivals)];
  }
  throw new HttpError(503, `No ${difficulty} puzzle fits this network`);
}

// Out of PERFECT_SCORE: in proportion to how close the distance came, less
// FLIGHT_PENALTY for every flight more than the best route takes.
//
// A route with more flights can be shorter than the best one, but being shorter
// never makes up for a flight: its distance then scores in full, and the extra
// flights still cost what they cost.
function score(best: GameRoute, route: GameRoute): number {
  const distanceScore =
    route.totalKm <= best.totalKm * (1 + PERFECT_MARGIN)
      ? PERFECT_SCORE
      : Math.round((PERFECT_SCORE * best.totalKm) / route.totalKm);
  const extraFlights = Math.max(0, route.legKm.length - best.legKm.length);
  return Math.max(0, distanceScore - extraFlights * FLIGHT_PENALTY);
}
