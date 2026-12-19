# SaagarDrishti

**Agentic AI marine intelligence platform for the Indian coastline.**

A conversational, multi-agent system that gives fishermen and marine
stakeholders real-time, explainable, source-attributed marine intelligence:
fishing zones, weather and sea state, official warnings, maritime boundaries,
hazard assessment and sea-route comparison — in their own language.

The five roadmap phases are implemented. It is a **research prototype**: not
certified for navigation, not reviewed by a marine authority, and not for use as
the only source of safety information at sea.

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
| 4 — Route & Advanced Reasoning | Route Agent (A* route comparison), multi-agent collaboration, interactive map layers, dashboard and history    | Done   |
| 5 — Polish & Deploy            | Caching, rate limiting, automated tests, deployment configs, documentation                                     | Done   |

---

## The six agents

| Agent          | What it does                                                             | Sources                             |
| -------------- | ------------------------------------------------------------------------ | ----------------------------------- |
| **PFZ**        | INCOIS Potential Fishing Zone advisory lines, with distance and bearing  | INCOIS WFS (see below)              |
| **Weather**    | Waves, swell, wind, rain, visibility, cyclone tracks, official bulletins | Open-Meteo Marine + Forecast, IMD   |
| **Ocean Data** | Sea surface temperature, satellite chlorophyll, tide estimate            | Open-Meteo Marine, NOAA CoastWatch  |
| **GIS & Risk** | Geofencing against maritime zones, conservative hazard scoring           | PostGIS, NDMA SACHET                |
| **Route**      | Compares checked sea paths and harbours by forecast along the way        | PostGIS + Natural Earth, Open-Meteo |
| **Response**   | Builds a deterministic brief, then renders it in the user's language     | —                                   |

Orchestrated by LangGraph.js, with Gemini (primary) or Groq (alternative) for
planning and language. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the graph.

---

## Technology stack

| Component             | Choice                         | Where                                   |
| --------------------- | ------------------------------ | --------------------------------------- |
| Frontend              | Next.js + Tailwind CSS         | `frontend/`                             |
| Backend               | Node.js + Express + TypeScript | `backend/`                              |
| AI framework          | LangGraph.js                   | `backend/src/orchestrator/graph.ts`     |
| Primary LLM           | Gemini free tier               | `backend/src/llm/providers.ts`          |
| Alternative LLM       | Groq free tier                 | `backend/src/llm/providers.ts`          |
| Database              | PostgreSQL + PostGIS           | `backend/migrations/`                   |
| Cloud database        | Supabase Free (optional)       | `DATABASE_URL` in `backend/.env`        |
| Geospatial processing | Turf.js (+ PostGIS for zones)  | `backend/src/utils/geo.ts`, `services/` |
| Interactive map       | Leaflet + OpenStreetMap        | `frontend/src/components/MarineMap.tsx` |
| Testing               | Vitest + Supertest             | `backend/tests/`                        |

PostgreSQL runs as a normal local install or on Supabase.

---

## Prerequisites

- **Node.js 20.9+** (22 LTS recommended) and npm 10+
- **PostgreSQL 16 + PostGIS**, installed locally, **or** a free Supabase project

Gemini and Groq keys are **optional** — see "Running without an API key" below.
Full Windows instructions: [`docs/SETUP.md`](docs/SETUP.md).

---

## Quick start

Two terminals, one for each side.

**Backend**

```powershell
cd backend
npm install
copy .env.example .env      # then set DATABASE_URL (and optional AI keys)
npm run db:migrate          # schema
npm run db:seed             # 30 coastal reference points
npm run db:seed:geo         # Natural Earth coastline + maritime zones (~1 min)
npm run dev                 # http://localhost:4000
```

**Frontend**

```powershell
cd frontend
npm install
copy .env.example .env.local
npm run dev                 # http://localhost:3000
```

Or run both from the repository root with `npm install` then `npm run dev`.

- Web app: <http://localhost:3000>
- Operations dashboard: <http://localhost:3000/dashboard>
- API: <http://localhost:4000>
- Health: <http://localhost:4000/health>

Try asking:

- _"Is it safe to go fishing tomorrow near Chennai?"_
- _"Where are the nearest fishing harbours?"_
- _"Plan a route to Kochi"_
- _"मौसम कैसा है"_ (needs a Gemini or Groq key to answer in Hindi)

Click **Use my location** first — most agents need a position.

---

## Running without an API key

The platform is fully functional with no `GEMINI_API_KEY` or `GROQ_API_KEY`:

|                 | With a key                          | Without             |
| --------------- | ----------------------------------- | ------------------- |
| Query planning  | LLM, widened from the rule baseline | Deterministic rules |
| Agents and data | Identical                           | Identical           |
| Hazard scoring  | Identical                           | Identical           |
| Answer content  | Identical facts                     | Identical facts     |
| Answer language | User's own language                 | User's own language |

Every reply records which path produced it — Gemini, Groq or the
deterministic writer — visible in the **Agents** tab (add `?dev=1` to the address). `LLM_PROVIDER` picks
which model is tried first; if it fails (quota, timeout, outage) the other is
tried, then the deterministic writer. A failure is never reported as success.

Google's model line changes often, and a stale model id is the usual reason the
language path falls back. After adding a key:

```bash
npm run models:list     # prints exactly which models your key can call
```

Then set `GEMINI_MODEL` to one of them.

---

## Scripts

Each side has its own scripts (`cd backend` or `cd frontend`). From the
repository root:

| Script                                         | What it does                                     |
| ---------------------------------------------- | ------------------------------------------------ |
| `npm run dev`                                  | Shared watch + backend (tsx watch) + frontend    |
| `npm run dev:backend` / `npm run dev:frontend` | Run one side only                                |
| `npm run build`                                | Builds shared → backend → frontend, in order     |
| `npm run typecheck`                            | `tsc --noEmit` across every workspace            |
| `npm test`                                     | Vitest suites in `backend/` and `frontend/`      |
| `npm run lint`                                 | ESLint, for mistakes rather than style           |
| `npm run format` / `format:check`              | Prettier                                         |
| `npm run db:migrate`                           | Apply pending migrations                         |
| `npm run db:seed`                              | Coastal reference points (safe to re-run)        |
| `npm run db:seed:geo`                          | Coastline + maritime zones (safe to re-run)      |
| `npm run db:reset`                             | Drop, re-migrate, re-seed (**development only**) |
| `npm run models:list`                          | List Gemini models your key can call             |
| `npm run clean`                                | Remove build output                              |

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

| Method | Path                                        | Notes                                                                    |
| ------ | ------------------------------------------- | ------------------------------------------------------------------------ |
| `GET`  | `/api/v1/alerts?limit=`                     | Active official alerts with severity counts                              |
| `GET`  | `/api/v1/alerts/nearby?lat=&lon=&radiusKm=` | Alerts affecting a position                                              |
| `POST` | `/api/v1/alerts/refresh`                    | Pull the official feed now                                               |
| `POST` | `/api/v1/route/plan`                        | `{ origin, destination?, destinationName?, mode?: 'return', speedKmh? }` |
| `GET`  | `/api/v1/dashboard`                         | Activity, source health, agent telemetry                                 |
| `GET`  | `/api/v1/dashboard/history`                 | Recent conversations                                                     |

### Safety watch

| Method   | Path                                                  | Notes                                                                      |
| -------- | ----------------------------------------------------- | -------------------------------------------------------------------------- |
| `POST`   | `/api/v1/safety/check`                                | `{ position, source, locatedAt, accuracyM, monitorId? … }`; 12 a minute    |
| `GET`    | `/api/v1/safety/monitors/:id`                         | Last check and what it could not read; 404 for anyone but the watch's user |
| `GET`    | `/api/v1/safety/monitors/:id/alerts`                  | Active alerts with their evidence                                          |
| `POST`   | `/api/v1/safety/monitors/:id/alerts/:aid/acknowledge` | Marks as seen; never removes                                               |
| `DELETE` | `/api/v1/safety/monitors/:id`                         | Stops the watch and forgets it                                             |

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

The **safety watch** follows the same rules while a trip is under way: started by
the user, deterministic, no position stored, separate from sharing with other
fishermen, and only while the page is open. See
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#safety-watch).

An official IMD bulletin warning is scored **at least high** regardless of what
the numerical models say.

Maritime boundaries seeded by this project are **derived approximations**, not
legal boundaries — labelled as such in the API, drawn dashed on the map, and
carried as a caveat in the answer. The India–Sri Lanka IMBL is deliberately not
shipped. See [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md).

---

## Deployment

| Component | Target                                          | Config                                            |
| --------- | ----------------------------------------------- | ------------------------------------------------- |
| Backend   | Any Node.js host (e.g. Render free web service) | `render.yaml`                                     |
| Frontend  | Vercel                                          | `frontend/vercel.json`, root directory `frontend` |
| Database  | Supabase Free (PostGIS)                         | `DATABASE_URL`, `DATABASE_SSL=true`               |

[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) has the first release, the release
checklist, monitoring, and backup and restore. It has not been tried on a hosted
server yet: use a staging address first.

---

## Troubleshooting

| Symptom                                | Fix                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------ |
| `extension "postgis" is not available` | Install PostGIS via Stack Builder, or use Supabase — see `docs/SETUP.md` |
| Health shows `"postgis": "down"`       | Run `npm run db:migrate`                                                 |
| `Spatial tables are missing`           | Run `npm run db:migrate && npm run db:seed`                              |
| Empty map, no harbours                 | Run `npm run db:seed`                                                    |
| No boundaries on the map               | Run `npm run db:seed:geo`                                                |
| Replies are English despite a locale   | No `GEMINI_API_KEY`/`GROQ_API_KEY`; see "Running without an API key"     |
| Language path silently falls back      | Run `npm run models:list` and fix `GEMINI_MODEL`                         |
| "INCOIS PFZ could not be retrieved"    | Expected until `INCOIS_PFZ_WFS_URL` is set — see `docs/DATA_SOURCES.md`  |
| `Cannot reach the API` banner          | Start the backend, or fix `NEXT_PUBLIC_API_URL` in `frontend/.env.local` |
| Migration checksum error               | You edited an applied migration. Add a new one, or `npm run db:reset`    |

---

## Repository layout

```
SaagarDrishti/
├── frontend/                     Next.js App Router + Tailwind + Leaflet
│   ├── src/
│   │   ├── app/                  pages: chat + map, dashboard, login
│   │   ├── components/           map, chat, alerts, route panel, charts
│   │   ├── hooks/                useAuth, useGeolocation, useVoiceInput
│   │   ├── lib/                  API client, i18n, speech, PFZ ranking, report
│   │   └── types/
│   ├── public/
│   └── .env.example
├── backend/                      Express 5 + TypeScript + LangGraph.js
│   ├── data/zones/               drop official GeoJSON here
│   ├── migrations/               forward-only PostGIS migrations
│   ├── seeds/                    coastal reference points, place names
│   ├── tests/                    Vitest + Supertest
│   ├── src/
│   │   ├── agents/               the six agents
│   │   ├── orchestrator/         LangGraph state and graph
│   │   ├── llm/                  Gemini + Groq providers, planner, language detection
│   │   ├── datasources/          Open-Meteo, IMD, SACHET, INCOIS + cache
│   │   ├── routes/ services/     REST API and business logic
│   │   ├── middleware/ db/ jobs/ utils/ types/
│   │   ├── app.ts
│   │   └── server.ts
│   └── .env.example
├── packages/shared/              types and constants used by both sides
└── docs/                         ARCHITECTURE.md, DATA_SOURCES.md, DEPLOYMENT.md, SETUP.md
```

## Data credits

Forecasts by [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Place names from
[GeoNames](https://www.geonames.org/) (CC BY 4.0). Map © OpenStreetMap
contributors. Coastline from Natural Earth. Advisories and warnings belong to
INCOIS, IMD and NDMA, and are quoted with their source.
