# ✈️ Flight Companion

https://flightcompanion.miguelrodrigues.dev

Flight Companion is a full-stack web application for exploring airports, flight routes, and connections on an interactive world map. It covers 3,755 airports, 618 airlines, and 89,183 airline routes.

It is inspired by platforms such as FlightConnections, and is also a practical way to learn modern web development, full-stack architecture, cloud deployment, and geospatial UI development.

## ✅ Features

### Explore Map

* Every airport on one map, sized and coloured by how many routes leave it.
* Every direct route from or to an airport, with the airlines that fly it, its distance, and its flying time.
* Connections with one or two stops where there is no direct flight, fastest first.
* Filters by alliance, airline, distance, and duration.
* Airport search by IATA code, name, and city.

### Route Game

* A game at `/play`: fly between two airports with no direct flight, one leg at a time on the map, and score up to 1000 against the best route.
* The best route takes the fewest flights, and of those the shortest distance, searched for over the whole route network (`worker/game.ts`). Each flight more than the best route takes costs 150 points; extra distance costs points in proportion.
* Easy, medium and hard puzzles, a daily route shared by everyone, and an optional no-hints mode where flights that don't exist cost points.
* `/play?difficulty=medium&seed=123` replays a given puzzle, which is what shared results link to.

## 🛠️ Tech Stack

* **Frontend:** React, TypeScript, Vite, React Router, MapLibre GL, CSS
* **API:** TypeScript on Cloudflare Workers
* **Data:** one file in Workers KV, held in memory by the Worker
* **Hosting:** Cloudflare Workers, which also serves the frontend's static files

## 🏗️ Architecture

```text
Browser
   │
   ├── /, /map, /play, assets ──► static files (dist/client)
   │
   └── /api/* ──────────────────► Worker (worker/) ──► Workers KV: the whole
                                                       network, one 1.3 MB file
```

There is no database. The data is read-only and small, so the Worker loads all of it once and answers every request from memory: scanning all 89,183 routes takes about a millisecond. The routes are stored as packed 16-bit columns that need no parsing (`worker/network.ts`).

An earlier version ran FastAPI and PostgreSQL in Docker on AWS EC2. It is in the git history, up to commit `c094a7a`.

### API

| Endpoint | Answers with |
|---|---|
| `GET /api/airports` | Every airport, or those the filtered routes serve |
| `GET /api/airports/{iata}` | One airport |
| `GET /api/airports/{iata}/routes?direction=outbound` | Airports with a direct flight from it, or to it with `inbound` |
| `GET /api/top-hub` | The airport with direct flights to the most others, and how many |
| `GET /api/routes?from=LIS&to=MUC` | The airlines flying a route |
| `GET /api/itineraries?from=LIS&to=NRT` | Ways there with one stop, or two if there are none |
| `GET /api/network?airline=TP` | Every pair of airports the chosen airlines fly between |
| `GET /api/airlines` | Every airline |
| `GET /api/airlines/{code}` | One airline |
| `GET /api/game/puzzle?difficulty=medium&daily=true` | A route game; pass `seed` for a given one |
| `GET /api/game/best?from=LIS&to=AKL` | The best route between two airports |
| `GET /api/game/score?path=LIS&path=DXB&path=AKL` | The score of a finished route |

The endpoints that list airports or routes also take the filters: `alliance` and `airline` (both repeatable), `min_distance`, `max_distance`, `min_duration`, and `max_duration`.

## 💻 Local Development

Needs Node.js 24.

```bash
npm install
npm run dev
```

The app and its API are then at http://localhost:5174. The port is strict: if something else holds it, Vite stops with an error instead of quietly moving elsewhere.

### Data

The route data is not in this repository, because it is kept separate from the code. Without it the app runs, but the API answers with an error. The scripts expect a downloaded refresh in `backend/data/refresh-<date>`:

| Command | What it does |
|---|---|
| `npm run data:convert` | Turns the newest refresh into `backend/data/airline_routes.json`, which the others read |
| `npm run data:local` | Builds the data file and loads it for `npm run dev` |
| `npm run data:remote` | Builds it and uploads it to the live site |
| `npm run data:close` | Lists airports suspiciously close together, to find duplicates |

Corrections to the borrowed data live in `scripts/build-data.ts`, airlines the source wrongly marks as not carrying passengers in `scripts/convert-refresh.ts`, and alliance membership in `scripts/alliances.ts`.

### Checks and Deployment

```bash
npm run lint
npm run build    # type checks, then builds
```

Every push to `main` is built and published by Cloudflare. `npm run deploy` does the same from your machine. New data is separate: `npm run data:remote` uploads it, and the site picks it up from its next deploy at the latest.

## 🗺️ Roadmap

* [x] Interactive map, airport search, and direct routes
* [x] Filters and connections with stops
* [x] Route game
* [x] Deployment to Cloudflare
* [ ] Keyboard navigation in the search suggestions
* [ ] Search by country
* [ ] Days of the week each airline flies

## 🧭 Development Philosophy

* Simplicity over unnecessary abstraction.
* Incremental development.
* Learning through practical implementation.
* Avoiding premature complexity.

## 📄 License

The code is under the [MIT License](LICENSE).
