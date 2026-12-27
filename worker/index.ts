// The API, on Cloudflare Workers. Only /api/* reaches this: the frontend's
// files are served without it (see "assets" in wrangler.jsonc).
import { getBestRoute, getPuzzle, scoreRoute } from "./game.ts";
import { HttpError } from "./http.ts";
import { airportsJson, decodeNetwork, type Network } from "./network.ts";
import {
  getAirline,
  getAirport,
  getRoute,
  getTopHub,
  listAirports,
  listConnectedAirports,
  listItineraries,
  listNetwork,
} from "./routes.ts";

type Env = { DATA: KVNamespace };

// Loaded on the first request and kept while Cloudflare keeps this copy of the
// Worker running. New data is picked up by copies started after it is uploaded.
let file: ArrayBuffer | null = null;
// Decoded from the file when an answer first needs it.
let network: Network | null = null;

async function loadFile(env: Env): Promise<ArrayBuffer> {
  file ??= await env.DATA.get("network", "arrayBuffer");
  if (file === null) throw new HttpError(503, "No flight data loaded: run npm run data:local");
  return file;
}

function answer(network: Network, path: string[], params: URLSearchParams): unknown {
  const [resource, code, detail] = path;
  switch (path.length) {
    case 1:
      if (resource === "airports") return listAirports(network, params);
      if (resource === "airlines") return network.airlines;
      if (resource === "routes") return getRoute(network, params);
      if (resource === "itineraries") return listItineraries(network, params);
      if (resource === "network") return listNetwork(network, params);
      if (resource === "top-hub") return getTopHub(network);
      break;
    case 2:
      if (resource === "airports") return getAirport(network, code);
      if (resource === "airlines") return getAirline(network, code);
      if (resource === "game" && code === "puzzle") return getPuzzle(network, params);
      if (resource === "game" && code === "best") return getBestRoute(network, params);
      if (resource === "game" && code === "score") return scoreRoute(network, params);
      break;
    case 3:
      if (resource === "airports" && detail === "routes") {
        return listConnectedAirports(network, code, params);
      }
  }
  throw new HttpError(404, "Not Found");
}

export default {
  async fetch(request, env) {
    try {
      if (request.method !== "GET" && request.method !== "HEAD") {
        throw new HttpError(405, "Method Not Allowed");
      }
      const { pathname, search, searchParams } = new URL(request.url);
      const file = await loadFile(env);
      if (pathname === "/api/airports" && search === "") {
        return new Response(airportsJson(file), {
          headers: { "Content-Type": "application/json" },
        });
      }
      network ??= decodeNetwork(file);
      const path = pathname.slice("/api/".length).split("/");
      return Response.json(await answer(network, path, searchParams));
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      return Response.json({ detail: error.message }, { status: error.status });
    }
  },
} satisfies ExportedHandler<Env>;
