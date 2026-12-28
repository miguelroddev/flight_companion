export type Airport = {
  iata: string;
  name: string;
  city: string;
  lat: number;
  lng: number;
  // Outbound route rows: one per airline per destination.
  routeCount: number;
  // Set in a filtered list of airports when the matching routes only fly into
  // this one. Unfiltered, a routeCount of 0 says the same.
  arrivalsOnly?: true;
};

export type Airline = {
  iata: string | null;
  icao: string | null;
  name: string;
  alliance: Alliance | null;
};

export type DayOfWeek = "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat";

export const DAYS_OF_WEEK: readonly DayOfWeek[] = [
  "sun",
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
];

export type AirlineService = {
  airline: Airline;
  // null means "not available" (schedule unknown/not published), distinct
  // from [] which would mean the airline is known to operate zero days.
  operatingDays: DayOfWeek[] | null;
};

// A route only connects departure -> arrival in one direction; the reverse
// direction is a separate route.
export type Route = {
  departure: Airport;
  arrival: Airport;
  durationMinutes: number | null;
  services: AirlineService[];
};

// A way to fly between two airports with no direct route between them.
export type Itinerary = {
  // The stops in flying order, departure and arrival excluded
  via: Airport[];
  // Flying time of each leg: one more than there are stops
  legMinutes: number[];
  // Their sum. There are no schedules, so layovers are not included.
  totalMinutes: number;
};

export type Itineraries = {
  // null when nothing was found within two stops
  stops: 1 | 2 | null;
  // Fastest first. Every one-stop option, or the fastest two-stop ones.
  itineraries: Itinerary[];
};

// The airport with direct flights to the most others, each counted once however
// many airlines fly there. Not the one with the highest routeCount.
export type TopHub = { airport: Airport; destinations: number };

export type RouteDirection = "outbound" | "inbound";

export type Alliance = "star_alliance" | "oneworld" | "skyteam";

export const ALLIANCES: readonly { id: Alliance; label: string }[] = [
  { id: "star_alliance", label: "Star Alliance" },
  { id: "oneworld", label: "oneworld" },
  { id: "skyteam", label: "SkyTeam" },
];

// Inclusive on both ends.
export type NumberRange = { min: number; max: number };

// A range whose upper end may be open: { min: 1500, max: null } is 1,500 and up.
export type OpenRange = { min: number; max: number | null };

// What the map is narrowed to. A route must match every filter in use, and
// any of the alliances picked. Empty or null means unfiltered.
export type RouteFilters = {
  alliances: readonly Alliance[];
  // IATA codes
  airlines: readonly string[];
  distanceKm: OpenRange | null;
  durationMinutes: OpenRange | null;
};

export const NO_FILTERS: RouteFilters = {
  alliances: [],
  airlines: [],
  distanceKm: null,
  durationMinutes: null,
};

function appendFilters(params: URLSearchParams, filters: RouteFilters) {
  for (const alliance of filters.alliances) params.append("alliance", alliance);
  for (const airline of filters.airlines) params.append("airline", airline);
  const ranges = [
    ["distance", filters.distanceKm],
    ["duration", filters.durationMinutes],
  ] as const;
  for (const [name, range] of ranges) {
    if (!range) continue;
    if (range.min > 0) params.set(`min_${name}`, String(range.min));
    if (range.max !== null) params.set(`max_${name}`, String(range.max));
  }
  return params;
}

function withQuery(path: string, params: URLSearchParams): string {
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal });
  if (!response.ok) {
    throw new ApiError(response.status, `GET ${path} failed with ${response.status}`);
  }
  return response.json() as Promise<T>;
}

// The list never changes while the app is open, so it is fetched once and
// shared; a failed fetch is forgotten so the next caller can retry.
let airlinesRequest: Promise<Airline[]> | null = null;

export function fetchAirlines(): Promise<Airline[]> {
  airlinesRequest ??= getJson<Airline[]>("/api/airlines").catch((error) => {
    airlinesRequest = null;
    throw error;
  });
  return airlinesRequest;
}

// Every airport, unfiltered: what both the explore map and the route game
// open with. Fetched once and shared like the airlines, so going from one to
// the other never downloads the ~390KB list again.
let allAirportsRequest: Promise<Airport[]> | null = null;

// A shared request cannot be cancelled for one caller, so a caller's abort
// only rejects its own wait for it, as a fetch of its own would.
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export function fetchAirports(
  filters: RouteFilters,
  signal?: AbortSignal,
): Promise<Airport[]> {
  if (filters === NO_FILTERS) {
    allAirportsRequest ??= getJson<Airport[]>("/api/airports").catch((error) => {
      allAirportsRequest = null;
      throw error;
    });
    return untilAborted(allAirportsRequest, signal);
  }
  const params = appendFilters(new URLSearchParams(), filters);
  return getJson(withQuery("/api/airports", params), signal);
}

export function fetchConnectedAirports(
  iata: string,
  direction: RouteDirection,
  filters: RouteFilters,
  signal?: AbortSignal,
): Promise<Airport[]> {
  const params = appendFilters(new URLSearchParams({ direction }), filters);
  return getJson(
    `/api/airports/${encodeURIComponent(iata)}/routes?${params}`,
    signal,
  );
}

export function fetchTopHub(signal?: AbortSignal): Promise<TopHub> {
  return getJson("/api/top-hub", signal);
}

// Airport pairs flown by the filtered airlines, one per pair whichever way
// it is flown. Empty unless an airline filter is set.
export function fetchNetwork(
  filters: RouteFilters,
  signal?: AbortSignal,
): Promise<[string, string][]> {
  const params = appendFilters(new URLSearchParams(), filters);
  return getJson(withQuery("/api/network", params), signal);
}

export function fetchItineraries(
  fromIata: string,
  toIata: string,
  filters: RouteFilters,
  signal?: AbortSignal,
): Promise<Itineraries> {
  const params = appendFilters(
    new URLSearchParams({ from: fromIata, to: toIata }),
    filters,
  );
  return getJson(`/api/itineraries?${params}`, signal);
}

// Resolves to null when no route exists between the two airports.
export async function fetchRoute(
  fromIata: string,
  toIata: string,
  filters: RouteFilters,
  signal?: AbortSignal,
): Promise<Route | null> {
  const params = appendFilters(
    new URLSearchParams({ from: fromIata, to: toIata }),
    filters,
  );
  try {
    return await getJson<Route>(`/api/routes?${params}`, signal);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export type Difficulty = "easy" | "medium" | "hard";

// A route game: get from departure to arrival, which have no direct flight.
export type GamePuzzle = {
  difficulty: Difficulty;
  // Asking again with this seed and difficulty gives the same puzzle
  seed: number;
  // The day (YYYY-MM-DD, UTC) it is the daily puzzle of, or null
  daily: string | null;
  departure: Airport;
  arrival: Airport;
  maxFlights: number;
};

export type GameRoute = {
  // In flying order, departure and arrival included
  airports: Airport[];
  // The distance of each flight: one fewer than there are airports
  legKm: number[];
  totalKm: number;
};

export type GameResult = {
  route: GameRoute;
  best: GameRoute;
  // Out of 1000; 1000 for the best route or one as good
  score: number;
};

// The daily puzzle, the one a seed picks, or a random one.
export function fetchGamePuzzle(
  difficulty: Difficulty,
  pick: { daily: true } | { seed: number | null },
  signal?: AbortSignal,
): Promise<GamePuzzle> {
  const params = new URLSearchParams({ difficulty });
  if ("daily" in pick) params.set("daily", "true");
  else if (pick.seed !== null) params.set("seed", String(pick.seed));
  return getJson(`/api/game/puzzle?${params}`, signal);
}

export function fetchBestGameRoute(
  fromIata: string,
  toIata: string,
  signal?: AbortSignal,
): Promise<GameRoute> {
  const params = new URLSearchParams({ from: fromIata, to: toIata });
  return getJson(`/api/game/best?${params}`, signal);
}

// A finished route as IATA codes in flying order, ends included.
export function fetchGameScore(path: string[], signal?: AbortSignal): Promise<GameResult> {
  const params = new URLSearchParams();
  for (const iata of path) params.append("path", iata);
  return getJson(`/api/game/score?${params}`, signal);
}
