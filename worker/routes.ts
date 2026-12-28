// The map's endpoints: airports, airlines, the routes between them, and ways
// to fly with stops where there is no direct route.
import type {
  Airline,
  Airport,
  Itineraries,
  Itinerary,
  Route,
  RouteDirection,
  TopHub,
} from "../src/api/flights.ts";
import { routeFilter, type RouteFilter } from "./filters.ts";
import { choiceParam, HttpError, requiredParam } from "./http.ts";
import { UNKNOWN, type Network } from "./network.ts";

// Two-stop combinations between big airports run into the thousands; only the
// fastest are worth showing. One-stop options are always returned in full.
const MAX_TWO_STOP_ITINERARIES = 10;

const DIRECTIONS: readonly RouteDirection[] = ["outbound", "inbound"];

function airportIndex(network: Network, iata: string): number {
  const index = network.airportIndex.get(iata.toUpperCase());
  if (index === undefined) throw new HttpError(404, `Airport ${iata.toUpperCase()} not found`);
  return index;
}

// The airports at these indexes, by IATA code, each once.
function airportsAt(network: Network, indexes: Iterable<number>): Airport[] {
  return [...new Set(indexes)].sort((a, b) => a - b).map((index) => network.airports[index]);
}

export function getAirport(network: Network, iata: string): Airport {
  return network.airports[airportIndex(network, iata)];
}

export function getAirline(network: Network, code: string): Airline {
  const airline = network.airlines.find(({ iata }) => iata === code.toUpperCase());
  if (!airline) throw new HttpError(404, `Airline ${code.toUpperCase()} not found`);
  return airline;
}

export function listAirports(network: Network, params: URLSearchParams): Airport[] {
  const filter = routeFilter(network, params);
  if (!filter.active) return network.airports;

  const { length, source, destination } = network.routes;
  const departs = new Uint8Array(network.airports.length);
  const arrives = new Uint8Array(network.airports.length);
  for (let route = 0; route < length; route++) {
    if (!filter.matches(route)) continue;
    departs[source[route]] = 1;
    arrives[destination[route]] = 1;
  }

  // Served in either direction, so an airport that matching routes only fly
  // into still gets a pin, but is marked as such.
  return network.airports.flatMap((airport, index) => {
    if (departs[index]) return airport;
    if (arrives[index]) return { ...airport, arrivalsOnly: true as const };
    return [];
  });
}

// Airports reachable from (outbound) or flying into (inbound) this airport.
export function listConnectedAirports(
  network: Network,
  iata: string,
  params: URLSearchParams,
): Airport[] {
  const airport = airportIndex(network, iata);
  const direction = choiceParam(params, "direction", DIRECTIONS, "outbound");
  const filter = routeFilter(network, params);
  const { length, source, destination } = network.routes;
  const connected: number[] = [];

  if (direction === "outbound") {
    for (let route = network.firstRoute[airport]; route < network.firstRoute[airport + 1]; route++) {
      if (filter.matches(route)) connected.push(destination[route]);
    }
  } else {
    for (let route = 0; route < length; route++) {
      if (destination[route] === airport && filter.matches(route)) connected.push(source[route]);
    }
  }
  return airportsAt(network, connected);
}

// The airport with direct flights to the most others; the first by code on a tie.
export function getTopHub(network: Network): TopHub {
  const { destination } = network.routes;
  let top: TopHub | null = null;
  network.airports.forEach((airport, index) => {
    // An airport's routes are sorted by destination, so the airlines flying to
    // the same one are next to each other.
    let destinations = 0;
    const first = network.firstRoute[index];
    for (let route = first; route < network.firstRoute[index + 1]; route++) {
      if (route === first || destination[route] !== destination[route - 1]) destinations++;
    }
    if (top === null || destinations > top.destinations) top = { airport, destinations };
  });
  if (top === null) throw new HttpError(404, "No airports");
  return top;
}

// All airline services flying departure -> arrival (one direction only).
export function getRoute(network: Network, params: URLSearchParams): Route {
  const from = airportIndex(network, requiredParam(params, "from"));
  const to = airportIndex(network, requiredParam(params, "to"));
  const filter = routeFilter(network, params);
  const departure = network.airports[from];
  const arrival = network.airports[to];

  // Already by airline name, the order airlines are indexed in.
  const services: number[] = [];
  for (let route = network.firstRoute[from]; route < network.firstRoute[from + 1]; route++) {
    if (network.routes.destination[route] === to && filter.matches(route)) services.push(route);
  }
  if (services.length === 0) {
    throw new HttpError(404, `No route from ${departure.iata} to ${arrival.iata}`);
  }

  const durations = services
    .map((route) => network.routes.durationMinutes[route])
    .filter((minutes) => minutes !== UNKNOWN);
  return {
    departure,
    arrival,
    durationMinutes: durations.length > 0 ? Math.min(...durations) : null,
    services: services.map((route) => ({
      airline: network.airlines[network.routes.airline[route]],
      // The borrowed data carries no schedules.
      operatingDays: null,
    })),
  };
}

// Ways to fly departure -> arrival with one stop, or, only if there are none,
// with two. Every leg must satisfy the filters.
//
// All one-stop options are returned; of two-stop ones only the fastest few.
// Ranked by total flying time: with no schedules, layovers are unknown. Legs of
// unknown duration cannot be ranked, so they are left out.
export function listItineraries(network: Network, params: URLSearchParams): Itineraries {
  const from = airportIndex(network, requiredParam(params, "from"));
  const to = airportIndex(network, requiredParam(params, "to"));
  const filter = routeFilter(network, params);
  if (from === to) return { stops: null, itineraries: [] };

  // First legs by where they land, last legs by where they leave from. A first
  // leg straight to the arrival is a direct flight, not a stop, and a last leg
  // from the departure would double back through it.
  const { first, last } = endLegs(network, filter, from, to);

  let stops: 1 | 2 = 1;
  let found: { via: number[]; legMinutes: number[] }[] = [];
  for (const [stop, minutes] of first) {
    const onward = last.get(stop);
    if (onward !== undefined) found.push({ via: [stop], legMinutes: [minutes, onward] });
  }
  if (found.length === 0) {
    stops = 2;
    found = twoStops(network, filter, first, last);
  }

  const itineraries = found
    .map(
      ({ via, legMinutes }): Itinerary => ({
        via: via.map((stop) => network.airports[stop]),
        legMinutes,
        totalMinutes: sum(legMinutes),
      }),
    )
    // Ties broken by the stops' codes, so the order is stable between calls.
    .sort((a, b) => a.totalMinutes - b.totalMinutes || (stopCodes(a) < stopCodes(b) ? -1 : 1));
  if (stops === 2) itineraries.splice(MAX_TWO_STOP_ITINERARIES);
  return { stops: itineraries.length > 0 ? stops : null, itineraries };
}

function endLegs(network: Network, filter: RouteFilter, from: number, to: number) {
  const { length, source, destination, durationMinutes } = network.routes;
  const first = new Map<number, number>();
  const last = new Map<number, number>();
  for (let route = network.firstRoute[from]; route < network.firstRoute[from + 1]; route++) {
    if (destination[route] !== to && filter.matches(route)) {
      keepFastest(first, destination[route], durationMinutes[route]);
    }
  }
  for (let route = 0; route < length; route++) {
    if (destination[route] === to && source[route] !== from && filter.matches(route)) {
      keepFastest(last, source[route], durationMinutes[route]);
    }
  }
  return { first, last };
}

function twoStops(
  network: Network,
  filter: RouteFilter,
  first: Map<number, number>,
  last: Map<number, number>,
) {
  const { destination, durationMinutes } = network.routes;
  const found: { via: number[]; legMinutes: number[] }[] = [];
  for (const [one, minutes] of first) {
    const middle = new Map<number, number>();
    for (let route = network.firstRoute[one]; route < network.firstRoute[one + 1]; route++) {
      if (last.has(destination[route]) && filter.matches(route)) {
        keepFastest(middle, destination[route], durationMinutes[route]);
      }
    }
    for (const [two, middleMinutes] of middle) {
      found.push({ via: [one, two], legMinutes: [minutes, middleMinutes, last.get(two)!] });
    }
  }
  return found;
}

function keepFastest(fastest: Map<number, number>, airport: number, minutes: number) {
  if (minutes === UNKNOWN) return;
  const known = fastest.get(airport);
  if (known === undefined || minutes < known) fastest.set(airport, minutes);
}

function stopCodes(itinerary: Itinerary): string {
  return itinerary.via.map(({ iata }) => iata).join();
}

function sum(numbers: number[]): number {
  return numbers.reduce((total, number) => total + number, 0);
}

// Every airport pair the chosen airlines fly between, once per pair whichever
// direction is flown. The other filters narrow it as usual.
//
// Only answers for an airline filter: unfiltered, this would be every one of
// the ~30k pairs in the dataset, far more than the map should draw.
export function listNetwork(network: Network, params: URLSearchParams): [string, string][] {
  const filter = routeFilter(network, params);
  if (!filter.byAirline) return [];

  const { length, source, destination } = network.routes;
  const count = network.airports.length;
  const pairs = new Set<number>();
  for (let route = 0; route < length; route++) {
    if (!filter.matches(route)) continue;
    const [low, high] = [source[route], destination[route]].sort((a, b) => a - b);
    pairs.add(low * count + high);
  }
  return [...pairs]
    .sort((a, b) => a - b)
    .map((pair) => [
      network.airports[Math.floor(pair / count)].iata,
      network.airports[pair % count].iata,
    ]);
}
