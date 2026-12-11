# Architecture

## The graph

```
                                    ┌──────────────────┐
  user question ──► detect_language ►   plan_query     │
                                    └────────┬─────────┘
                                             │  conditional fan-out
                      ┌──────────────────────┼──────────────────────┐
                      ▼                      ▼                      ▼
               ┌─────────────┐       ┌─────────────┐        ┌──────────────┐
               │ weather     │       │ pfz         │        │ ocean_data   │
               │ agent       │       │ agent       │        │ agent        │
               └──────┬──────┘       └──────┬──────┘        └──────┬───────┘
                      └──────────────────────┼──────────────────────┘
                                             ▼
                                        ┌─────────┐
                                        │ gather  │
                                        └────┬────┘
                                             ▼
                                  ┌────────────────────┐
                                  │  gis_risk_agent    │   geofence + hazard score
                                  └─────────┬──────────┘
                                             ▼
                                  ┌────────────────────┐
                                  │   route_agent      │   A* over a sea grid
                                  └─────────┬──────────┘
                                             ▼
                                  ┌────────────────────┐
                                  │  response_agent    │   brief → language
                                  └─────────┬──────────┘
                                             ▼
                                          answer
```

Built with LangGraph.js (`@langchain/langgraph`). The three data agents fan out
in parallel because they call independent upstream providers — the slowest sets
the latency, not the sum. `gis_risk_agent` and `route_agent` are sequential
because each consumes what the stage before it produced: risk scores the
retrieved conditions, and the route is graded against both those conditions and
the restricted areas the geofence found.

Conditional edges skip agents the plan did not select, and the graph still
converges on `gather`, so a weather-only question does not pay for a PFZ fetch.

> **Node naming:** LangGraph forbids a node name that collides with a state
> channel. `plan` is a channel, so the node is `plan_query`.

## Planning: rules first, model second

`planWithRules` runs on every question and produces the baseline plan. When a
Gemini key is configured the model may _widen_ that plan, never narrow it —
the two agent sets are unioned. A confused model therefore cannot strip the
safety agents out of a safety question.

With no key, the rule-based plan is the plan. Nothing else degrades.

## The model never produces facts

The Response Agent works in two separable steps:

1. `buildBrief()` assembles a deterministic brief from the agents' findings.
   Every number in the final answer originates here, and this step alone
   produces a complete, correct English answer.
2. Gemini rewrites that brief into the user's language.

The model is handed the brief, not the raw data, and is never asked a question
of fact. Its prompt forbids changing any number, changing the hazard level, or
stating that it is safe to sail. If the model is absent or fails, step 1's text
is what ships — and the metadata records that it did.

## Resilience

Every external call returns a `FetchOutcome`, never a thrown exception for an
unreachable provider:

```
live fetch succeeds      → { ok: true,  source.status: 'live' }
live fetch fails, cached → { ok: true,  source.status: 'cached', note: why + age }
live fetch fails, cold   → { ok: false, source.status: 'unavailable', note: why }
```

The cache has two tiers: an in-process map that absorbs the repeated lookups a
single multi-agent run produces, and the `external_cache` table, which survives
restarts and is shared across instances so a cold deploy does not hammer IMD.

`getStale` is what makes degradation honest — when a provider is down the agents
ask for the expired entry rather than inventing a value, and the answer is
labelled `cached` with its true age.

## Hazard scoring

Three deliberate rules in `riskService.ts`:

1. The overall level is the **worst** factor, never an average. Averaging lets
   a calm sea hide a cyclone.
2. A missing input never improves the score. Unknown waves mark the assessment
   incomplete rather than quietly reporting low.
3. The advice text never says it is safe to sail. It describes conditions and
   points at the authority whose call it actually is.

An official IMD bulletin warning is rated **at least high** regardless of what
the numerical models say, because IMD is the authority and the models are not.

## Data flow into the map

The newest assistant message carries a `layers` payload in its metadata — PFZ
lines, alerts, cyclone tracks, the planned route and the zone outlines the
geofence touched. The map renders that payload, so what you see is what the
agents actually used to answer, not a separate query that might disagree.

## Schema

| Table                            | Purpose                                                                                                                                      |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `chat_sessions`, `chat_messages` | Conversations. `seq` orders a thread, not `created_at` — both turns of an exchange are written in one transaction where `now()` is identical |
| `coastal_features`               | Ports, fishing harbours, landing centres (GiST-indexed)                                                                                      |
| `land_areas`                     | Natural Earth coastline, the Route Agent's land mask                                                                                         |
| `maritime_zones`                 | EEZ, territorial waters, MPAs. `official` distinguishes real boundaries from derived approximations                                          |
| `alerts`                         | Normalised NDMA SACHET CAP alerts, keyed on (source, upstream id)                                                                            |
| `pfz_snapshots`                  | Durable INCOIS advisory snapshots for the cached fallback                                                                                    |
| `external_cache`                 | Cross-instance response cache                                                                                                                |
| `source_health`                  | Per-source success/failure counters for the dashboard                                                                                        |
| `agent_runs`                     | Per-agent telemetry behind the dashboard's activity panel                                                                                    |

## Why the seed holds one client

`seedGeo.ts` builds temporary tables. Temporary tables live in a single session,
and `query()` draws an arbitrary connection from the pool — so the whole
derivation runs on one `PoolClient` held for its duration. Issuing those
statements through the pool would scatter them across connections and the table
would vanish between them.

## Routing

A* over a regular lat/lon grid (max 90×90) where cells within 2.5 km of land, or
inside a restricted area, are removed. The land mask is a single PostGIS query
per plan rather than one per cell.

Marine conditions are sampled at up to three points along the path and each leg
takes its nearest sample, so a 40-leg route costs three upstream calls, not 40.

**This is not a navigation system.** No bathymetry, draft, tide, current or
traffic-separation data is used, and the grid is kilometres wide. Every plan
carries those caveats and the UI is required to show them.
