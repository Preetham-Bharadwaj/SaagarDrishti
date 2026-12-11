# SaagarDrishti

**Agentic AI marine intelligence platform for the Indian coastline.**

A conversational, multi-agent system that gives fishermen and marine
stakeholders real-time, explainable, source-attributed marine intelligence:
fishing zones, weather and sea state, official warnings, maritime boundaries,
hazard assessment and safe-route planning — in their own language.

All five roadmap phases are implemented.

---

## The one thing to know

**SaagarDrishti never invents marine data.**

When a source is unreachable the answer says so, the hazard reading is marked
incomplete, and the affected source is labelled `unavailable` in the reply.
There is no code path that substitutes a plausible wave height, fishing zone or
warning for a real one. That constraint shaped most of the design, and
[`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md) records exactly which sources
were verified and which were not.

---

## Phases

| Phase                          | Scope                                                                                                          | Status |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------- | ------ |
| 1 — Setup & Foundation         | Monorepo, Next.js frontend, Node + TypeScript API, PostgreSQL + PostGIS, chat UI + map                         | Done   |
| 2 — Core Agents (MVP)          | Weather Agent, PFZ Agent, language detection, multilingual replies, end-to-end LangGraph flow                  | Done   |
| 3 — Geospatial & Risk          | GIS & Risk Agent (geofencing, hazard scoring), Ocean Data Agent, real-time alerts, evidence and source display | Done   |
| 4 — Route & Advanced Reasoning | Route Agent (A* safe navigation), multi-agent collaboration, interactive map layers, dashboard and history     | Done   |
| 5 — Polish & Deploy            | Caching, rate limiting, 57 automated tests, deployment configs, documentation                                  | Done   |

---

## The six agents

| Agent          | What it does                                                             | Sources                             |
| -------------- | ------------------------------------------------------------------------ | ----------------------------------- |
| **PFZ**        | INCOIS Potential Fishing Zone advisory lines, with distance and bearing  | INCOIS WFS (see below)              |
| **Weather**    | Waves, swell, wind, rain, visibility, cyclone tracks, official bulletins | Open-Meteo Marine + Forecast, IMD   |
| **Ocean Data** | Sea surface temperature, thermal fronts, chlorophyll-a                   | Open-Meteo Marine, INCOIS ERDDAP    |
| **GIS & Risk** | Geofencing against maritime zones, conservative hazard scoring           | PostGIS, NDMA SACHET                |
| **Route**      | A* sea route avoiding land and restricted areas, graded by sea state     | PostGIS + Natural Earth, Open-Meteo |
| **Response**   | Builds a deterministic brief, then renders it in the user's language     | —                                   |

Orchestrated by LangGraph.js with Gemini for planning and language.
See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the graph.

---

## Prerequisites

- **Node.js 20.9+** (22 LTS recommended) and npm 10+
- **Docker** (for PostgreSQL + PostGIS)

A Gemini API key is **optional** — see "Running without an API key" below.

---

## Quick start

```bash
# 1. install everything (one install covers all workspaces)
npm install

# 2. create your environment file
cp .env.example .env

# 3. start PostgreSQL + PostGIS (host port 5433)
npm run db:up

# 4. create the schema and load reference data
npm run db:migrate     # schema
npm run db:seed        # 30 coastal reference points
npm run db:seed:geo    # Natural Earth coastline + maritime zones (takes ~1 min)

# 5. run the API and the web app together
npm run dev
```

- Web app: <http://localhost:3000>
- Operations dashboard: <http://localhost:3000/dashboard>
- API: <http://localhost:4000>
- Health: <http://localhost:4000/health>

Try asking:

- _"Is it safe to go fishing tomorrow near Chennai?"_
- _"Where are the nearest fishing harbours?"_
- _"Plan a route to Kochi"_
- _"मौसम कैसा है"_ (needs a Gemini key to answer in Hindi)

Click **Use my location** first — most agents need a position.

---

## Running without an API key

The platform is fully functional with no `GEMINI_API_KEY`:

|                 | With a key                          | Without             |
| --------------- | ----------------------------------- | ------------------- |
| Query planning  | LLM, widened from the rule baseline | Deterministic rules |
| Agents and data | Identical                           | Identical           |
| Hazard scoring  | Identical                           | Identical           |
| Answer content  | Identical facts                     | Identical facts     |
| Answer language | User's own language                 | English             |

Every reply records which path produced it, visible in the **Agents** tab.

Google's model line changes often, and a stale model id is the usual reason the
language path falls back. After adding a key:

```bash
npm run models:list     # prints exactly which models your key can call
```

Then set `GEMINI_MODEL` to one of them.

---

## Scripts

Run from the repository root.

| Script                                | What it does                                     |
| ------------------------------------- | ------------------------------------------------ |
| `npm run dev`                         | Shared watch + API (tsx watch) + web (Next dev)  |
| `npm run dev:api` / `npm run dev:web` | Run one side only                                |
| `npm run build`                       | Builds shared → api → web, in order              |
| `npm run typecheck`                   | `tsc --noEmit` across every workspace            |
| `npm test`                            | Vitest suite (57 tests)                          |
| `npm run format` / `format:check`     | Prettier                                         |
| `npm run db:up` / `db:down`           | Start / stop the PostGIS container               |
| `npm run db:migrate`                  | Apply pending migrations                         |
| `npm run db:seed`                     | Coastal reference points (safe to re-run)        |
| `npm run db:seed:geo`                 | Coastline + maritime zones (safe to re-run)      |
| `npm run db:reset`                    | Drop, re-migrate, re-seed (**development only**) |
| `npm run models:list`                 | List Gemini models your key can call             |
| `npm run clean`                       | Remove all build output and `node_modules`       |

---

## API reference

Base URL: `http://localhost:4000`

### Health

| Method | Path            | Notes                                                           |
| ------ | --------------- | --------------------------------------------------------------- |
| `GET`  | `/health`       | Always 200; reports database, PostGIS and language-model status |
| `GET`  | `/health/ready` | 200 when usable, 503 otherwise (readiness probe)                |

### Chat

| Method | Path                                 | Notes                                                           |
| ------ | ------------------------------------ | --------------------------------------------------------------- |
| `POST` | `/api/v1/chat/sessions`              | `{ title?, locale? }` → `201 { session }`                       |
| `GET`  | `/api/v1/chat/sessions?limit=50`     | Most recently updated first                                     |
| `GET`  | `/api/v1/chat/sessions/:id`          | 404 when unknown                                                |
| `GET`  | `/api/v1/chat/sessions/:id/messages` | Oldest first                                                    |
| `POST` | `/api/v1/chat/messages`              | `{ sessionId, content, location? }` → runs the full agent graph |

### Geo

| Method | Path                                              | Notes                                  |
| ------ | ------------------------------------------------- | -------------------------------------- |
| `GET`  | `/api/v1/geo/features?bbox=&kind=&limit=`         | GeoJSON FeatureCollection              |
| `GET`  | `/api/v1/geo/features/nearby?lat=&lon=&radiusKm=` | Nearest first, with `distanceKm`       |
| `GET`  | `/api/v1/geo/zones?kind=&simplify=`               | Zone outlines for the map              |
| `GET`  | `/api/v1/geo/geofence?lat=&lon=&radiusKm=`        | Which zones a position sits in or near |

### Marine

| Method | Path                                      | Notes                                                    |
| ------ | ----------------------------------------- | -------------------------------------------------------- |
| `GET`  | `/api/v1/marine/forecast?lat=&lon=&days=` | Marine + atmospheric forecast                            |
| `GET`  | `/api/v1/marine/pfz?lat=&lon=`            | PFZ advisories; always 200, `source` says if unavailable |
| `GET`  | `/api/v1/marine/ocean?lat=&lon=`          | SST and chlorophyll                                      |

### Alerts, routing, dashboard

| Method | Path                                        | Notes                                         |
| ------ | ------------------------------------------- | --------------------------------------------- |
| `GET`  | `/api/v1/alerts?limit=`                     | Active official alerts with severity counts   |
| `GET`  | `/api/v1/alerts/nearby?lat=&lon=&radiusKm=` | Alerts affecting a position                   |
| `POST` | `/api/v1/alerts/refresh`                    | Pull the official feed now                    |
| `POST` | `/api/v1/route/plan`                        | `{ origin, destination? , destinationName? }` |
| `GET`  | `/api/v1/dashboard`                         | Activity, source health, agent telemetry      |
| `GET`  | `/api/v1/dashboard/history`                 | Recent conversations                          |

### Errors

Every failure returns the same envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [{ "path": "lat", "message": "Too big: expected number to be <=90" }]
  }
}
```

Codes: `VALIDATION_ERROR` (400), `NOT_FOUND` (404), `RATE_LIMITED` (429),
`DATABASE_UNAVAILABLE` (503), `INTERNAL_ERROR` (500). Every response carries an
`X-Request-Id`, echoed from the request when you send one.

---

## Safety design

This platform advises people who go to sea in small boats. Four rules are
enforced in code and covered by tests:

1. **Nothing is invented.** Unreachable source → the answer says so.
2. **The worst factor wins.** Hazard level is never an average; a calm sea
   cannot hide a cyclone.
3. **Missing data never improves a rating.** It marks the reading incomplete.
4. **Nothing tells anyone it is safe to sail.** Every answer defers to IMD and
   the harbour authority, and carries the safety disclaimer.

An official IMD bulletin warning is scored **at least high** regardless of what
the numerical models say.

Maritime boundaries seeded by this project are **derived approximations**, not
legal boundaries — labelled as such in the API, drawn dashed on the map, and
carried as a caveat in the answer. The India–Sri Lanka IMBL is deliberately not
shipped. See [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md).

---

## Deployment

| Component | Target                                       | Config                                            |
| --------- | -------------------------------------------- | ------------------------------------------------- |
| API       | Render (free tier)                           | `render.yaml`                                     |
| API       | Any container host                           | `apps/api/Dockerfile`                             |
| Web       | Vercel                                       | `apps/web/vercel.json`, root directory `apps/web` |
| Database  | Render Postgres / Supabase (PostGIS enabled) | —                                                 |

After the first deploy, run `npm run db:migrate && npm run db:seed && npm run db:seed:geo`
once. Set `DATABASE_SSL=true` and `TRUST_PROXY=true` in production, and point
`CORS_ORIGINS` at the deployed web origin.

---

## Troubleshooting

| Symptom                                | Fix                                                                     |
| -------------------------------------- | ----------------------------------------------------------------------- |
| `extension "postgis" is not available` | Use `npm run db:up` (the `postgis/postgis` image) or install PostGIS    |
| Health shows `"postgis": "down"`       | Run `npm run db:migrate`                                                |
| `Spatial tables are missing`           | Run `npm run db:migrate && npm run db:seed`                             |
| Empty map, no harbours                 | Run `npm run db:seed`                                                   |
| No boundaries on the map               | Run `npm run db:seed:geo`                                               |
| Replies are English despite a locale   | No `GEMINI_API_KEY`; see "Running without an API key"                   |
| Language path silently falls back      | Run `npm run models:list` and fix `GEMINI_MODEL`                        |
| "INCOIS PFZ could not be retrieved"    | Expected until `INCOIS_PFZ_WFS_URL` is set — see `docs/DATA_SOURCES.md` |
| `Cannot reach the API` banner          | Start the API, or fix `NEXT_PUBLIC_API_URL`                             |
| Migration checksum error               | You edited an applied migration. Add a new one, or `npm run db:reset`   |

---

## Repository layout

```
saagardrishti/
├── apps/
│   ├── api/                      Express 5 + TypeScript
│   │   ├── data/zones/           drop official GeoJSON here
│   │   ├── migrations/           six forward-only migrations
│   │   ├── seeds/                coastal reference points
│   │   ├── tests/                57 vitest tests
│   │   └── src/
│   │       ├── agents/           the six agents
│   │       ├── datasources/      Open-Meteo, IMD, SACHET, INCOIS + cache
│   │       ├── llm/              Gemini client, planner, language detection
│   │       ├── orchestrator/     LangGraph state and graph
│   │       ├── services/         chat, geo, zones, risk, routing, alerts
│   │       └── jobs/             alert poller
│   └── web/                      Next.js App Router client
├── packages/shared/              types and constants used by both
└── docs/                         ARCHITECTURE.md, DATA_SOURCES.md
```
