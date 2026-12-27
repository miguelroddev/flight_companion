// The route filters the map offers, shared by every endpoint that lists
// airports or routes.
//
// A route must satisfy every filter in use; within the alliance and airline
// filters, any of the picked options will do. Distance and duration are
// inclusive ranges, and either end may be left open. A route with no known
// duration fails any duration bound.
import { ALLIANCES } from "../src/api/flights.ts";
import { countParam, oneOf } from "./http.ts";
import { UNKNOWN, type Network } from "./network.ts";

export type RouteFilter = {
  // False when nothing is filtered, and every route matches.
  active: boolean;
  byAirline: boolean;
  // Whether the route at this index satisfies every filter.
  matches: (route: number) => boolean;
};

const ALLIANCE_IDS = ALLIANCES.map(({ id }) => id);

export function routeFilter(network: Network, params: URLSearchParams): RouteFilter {
  // Repeatable, e.g. ?alliance=oneworld&alliance=skyteam.
  const alliances = new Set<string | null>(
    params.getAll("alliance").map((value) => oneOf(value, "alliance", ALLIANCE_IDS)),
  );
  const airlineCodes = new Set<string | null>(
    params.getAll("airline").map((code) => code.toUpperCase()),
  );
  const minDistance = countParam(params, "min_distance");
  const maxDistance = countParam(params, "max_distance");
  const minDuration = countParam(params, "min_duration");
  const maxDuration = countParam(params, "max_duration");

  const { airline, distanceKm, durationMinutes } = network.routes;
  const airlineMatches = network.airlines.map(
    ({ iata, alliance }) =>
      (alliances.size === 0 || alliances.has(alliance)) &&
      (airlineCodes.size === 0 || airlineCodes.has(iata)),
  );
  const byDuration = minDuration !== null || maxDuration !== null;
  const lowDuration = minDuration ?? 0;
  const highDuration = maxDuration ?? Infinity;
  const lowDistance = minDistance ?? 0;
  const highDistance = maxDistance ?? Infinity;

  return {
    active:
      alliances.size > 0 ||
      airlineCodes.size > 0 ||
      minDistance !== null ||
      maxDistance !== null ||
      byDuration,
    byAirline: airlineCodes.size > 0,
    matches: (route) =>
      airlineMatches[airline[route]] &&
      distanceKm[route] >= lowDistance &&
      distanceKm[route] <= highDistance &&
      (!byDuration ||
        (durationMinutes[route] !== UNKNOWN &&
          durationMinutes[route] >= lowDuration &&
          durationMinutes[route] <= highDuration)),
  };
}
