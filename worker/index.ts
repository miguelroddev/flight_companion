// The API, on Cloudflare Workers. Only /api/* reaches this: the frontend's
// files are served without it (see "assets" in wrangler.jsonc).
import { decodeNetwork, type Network } from "./network.ts";

type Env = { DATA: KVNamespace };

// Loaded on the first request and kept while Cloudflare keeps this copy of the
// Worker running. New data is picked up by copies started after it is uploaded.
let network: Network | null = null;

async function loadNetwork(env: Env): Promise<Network | null> {
  if (network === null) {
    const file = await env.DATA.get("network", "arrayBuffer");
    if (file !== null) network = decodeNetwork(file);
  }
  return network;
}

function errorResponse(status: number, detail: string): Response {
  return Response.json({ detail }, { status });
}

export default {
  async fetch(request, env) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return errorResponse(405, "Method Not Allowed");
    }
    const network = await loadNetwork(env);
    if (network === null) {
      return errorResponse(503, "No flight data loaded: run npm run data:local");
    }

    switch (new URL(request.url).pathname) {
      case "/api/airports":
        return Response.json(network.airports);
      case "/api/airlines":
        return Response.json(network.airlines);
      default:
        return errorResponse(404, "Not Found");
    }
  },
} satisfies ExportedHandler<Env>;
