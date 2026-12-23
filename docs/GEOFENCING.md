# Geofencing and boundary awareness (Phase 8C)

How SaagarDrishti tells a fisherman how near a maritime boundary or a restricted
area is, and what it refuses to say. Data sources and their standing are in
[BOUNDARY_DATA_REGISTER.md](BOUNDARY_DATA_REGISTER.md).

> **Advisory only.** No dataset loaded today is operational. The app never says
> that a boat crossed a border, that water is legally clear, or which country a
> boat is in. It is not suitable for legal boundary enforcement or navigation.

## What was wrong before, and what changed

| Earlier assumption                          | Now                                                                                                                                       |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Every zone was a polygon, "official" or not | Lines (`maritime_lines`) are kept apart from areas (`maritime_zones`). A line gives a distance, never a side.                             |
| A derived 200 nm band's edge was the border | Beside a neighbour whose treaty line is loaded, the line decides; the derived edge is a fallback, labelled approximate.                   |
| "Official" flag gave a zone power           | Power comes from per-dataset capability flags, all off by default (`geo_datasets.can_*`).                                                 |
| A protected area meant no entry             | An area's `fishing_rule` and `transit_rule` are separate and default to `unknown`. Only `prohibited` with an enforcing dataset closes it. |
| No boundary near = safe                     | Gaps are named: "not loaded" (e.g. Maldives) and "unresolved" (Sir Creek / Pakistan). Never "safe".                                       |
| PFZ judged by one point                     | `pfzRestrictions` tests the advisory's whole line set (`MultiLineString`) against areas.                                                  |

## Pieces

| Concern                                         | Where                                                                             |
| ----------------------------------------------- | --------------------------------------------------------------------------------- |
| Types, classes, coverage gaps                   | `packages/shared/src/geofence.ts`                                                 |
| Dataset register (code)                         | `backend/src/db/boundarySources.ts`                                               |
| Schema                                          | `backend/migrations/015_boundary_datasets.sql`                                    |
| Import / dry run / rollback                     | `backend/src/db/importBoundaries.ts` (`npm run db:boundaries`)                    |
| One view of the tables, pre- and post-migration | `backend/src/db/boundaryTables.ts`                                                |
| Point checks, track measurement                 | `backend/src/services/zoneService.ts`                                             |
| GPS track cleaning, crossing test               | `backend/src/services/track.ts`                                                   |
| Notice / close / urgent, hysteresis             | `backend/src/services/zoneProximity.ts`                                           |
| Safety watch integration                        | `backend/src/services/safetyMonitor.ts` (`boundaryGaps`)                          |
| PFZ exclusion                                   | `backend/src/services/pfzRestrictions.ts`, used by `pfzAgent`                     |
| Route checks                                    | `backend/src/services/routeNetwork.ts`, `routeAssessment.ts`                      |
| Answers                                         | `backend/src/agents/boundaryTalk.ts`, capability `CHECK_BOUNDARY`                 |
| Map                                             | `frontend/src/components/map/Boundaries.tsx`, `lib/boundaryLook.ts`               |
| Words (ten languages)                           | `packages/shared/src/safetyAlertText.ts`, `frontend/src/lib/i18nBoundary.ts`      |
| Simulation                                      | `backend/src/services/geofenceSimulation.ts`, `db/sandbox.ts`, `/simulation` page |

There is one geofencing system: the existing `checkGeofence` and safety watch were
extended, not duplicated.

## Decision rules

All of these are code. No language model takes part in any geographical decision.

**Position.** A fix is judged only if the user consented to the watch, it is under
5 minutes old (`SAFETY_RULES.checkStaleMs`) and its accuracy is better than 10 km
(`unusableAccuracyM`; worse is a cell tower). Over 1 km (`poorAccuracyM`) the user
is told, and every boundary reading becomes uncertain.

**Line proximity.** Distance is to the line itself (PostGIS geography, metres),
never to a polygon that encloses the boat. If the distance is within the fix's own
accuracy, the reading is "uncertain: which side cannot be confirmed". Dataset
accuracy is unknown for every dataset and is not invented; it is reported as unknown.

**Levels (demonstration thresholds, not government limits).** Lines: notice 10 km,
close 5 km, urgent 2 km (`SAFETY_BOUNDARY_*_KM`). Areas: notice 5 km, close 2 km
(`SAFETY_AREA_*_KM`). A level is left only 20% further out than it was entered
(`HYSTERESIS = 1.2`), so a boat on the edge is not warned on and off. One distance
does not suit every boat, speed or GPS; these are for the prototype.

**Movement.** The phone keeps its last 6 fixes (`TRACK_FIXES`) in memory and sends
them with a check; the server uses them for that check only and stores none. Fixes
older than 20 minutes, worse than 1 km, or within 2 s of another are dropped. A fix
that would need more than 90 km/h is a jump: one wild fix among good ones is
removed; a jump at the newest fix means no movement is judged. "Closer" or "moving
away" needs a change bigger than the two fixes' combined error. An approach time is
said only with a measured approach, and always as "roughly, at this pace".

**Possible crossing.** Needs the track to start clearly on one side and the last two
fixes clearly on the other, each further from the line than its own error. One fix
across is noise. Even then it is only "you **may** have crossed the mapped boundary;
this app cannot confirm it", with the Coast Guard advice.

**Areas.** "Inside" uses `ST_Covers` on the area. It becomes "no entry" or "no
fishing" only when the area's rule is `prohibited` and its dataset may enforce.
No loaded dataset may, so today this is reached only in the simulation.

**Out of date.** A dataset past `expires_on` still draws, and every reading from it
says it is out of date. A restriction past `valid_to` or outside its season is not in force.

**Gaps.** Inside a neighbour's region with no line loaded: `boundary_not_loaded`.
Off Sir Creek: `boundary_unresolved`, "India and Pakistan have no agreed sea
boundary in this water". Neither is ever worded as safe.

## Safety watch

The existing watch runs the boundary checks on its own schedule and after a move of
1 km (`recheckMoveKm`). There is no second poller. Boundary alerts use the existing
alert life cycle: same id for the same hazard, kept after acknowledgement, raised
again (and read aloud again) when the level goes up or the situation changes. The
browser cannot watch when the page is closed or the phone suspends it, and the app
says so. No coordinate is stored in `safety_monitors`, and nothing here starts
community position sharing.

## Fishing zones and routes

- **PFZ.** Each advisory's own lines are tested against areas in force for the trip
  days. A zone is excluded from recommendation only by an area whose dataset may
  decide PFZs (none today); otherwise an overlap is a caution on the zone. The reason
  is named in the answer and on the card.
- **Routes.** Every segment of the final line is checked again, after smoothing, for
  land, areas in force at passage time, and international lines. Beside a loaded
  line the search keeps to India's side of it. If the only way out crosses a mapped
  line, the route gets `insufficient_evidence` and no suggestion. A way **home** that
  crosses one is drawn with a caution: a boat on the far side must be able to get back.
- **Clearance (simulation only).** `tracePath({ clearanceM })` closes grid cells within
  the margin of an area a verified source closes to boats (`no_route`, not out of date),
  then measures every segment of the finished line, first and last included, after
  smoothing (`ST_DWithin` and `ST_Distance` on geography, metres). A line that comes too
  close is rejected and searched again; with no way left, nothing is drawn. The margin is
  a demonstration setting, never an official limit, and never includes GPS error, which
  the watch judges separately. Measured on the "route around" scenario: the planned way
  passes 217 m from the area (217.77 m measured; figures are shown rounded down), so it is kept at 100 m and replaced at 250 m and 500 m by a
  way 762 m clear (36.46 km against 35.72 km).
- **Dataset changes.** Trips carry `boundaryVersion` (a digest of datasets, rules and
  shapes). When it changes, an older route is marked outdated and a recheck offered;
  it is never swapped silently.

## Answers

`CHECK_BOUNDARY` is detected by rules (`llm/capabilities.ts`), including native
words (ಗಡಿ, எல்லை, सीमा …) and transliterations ("gadi", "seema", "ellai",
"Naanu border hatra iddina?"). A personal question ("am I near the border?") needs a
current GPS fix; a picked harbour is named as the harbour ("about 18 km from
Rameswaram"), never as the boat's position. From inland the answer says the phone is
on land. Wording comes from `boundaryTalk.ts` and the ten-language sentences; a model
never words a boundary reading.

## Migration and import

```bash
# 1. Additive migration (adds geo_datasets, geo_dataset_revisions, maritime_lines,
#    rule columns on maritime_zones; RLS on every new table).
npm run db:migrate

# 2. The built-in treaty lines and the 2014 award (also run by db:seed:geo).
npm run db:boundaries -- un-treaty-lines
npm run db:boundaries -- bay-of-bengal-award-2014

# 3. Optional research layers, downloaded at import, never committed.
npm run db:boundaries -- marine-regions-v12 --dry-run
npm run db:boundaries -- marine-regions-v12
npm run db:boundaries -- osm-protected-areas

# List, or go back to the previous revision.
npm run db:boundaries -- --list
npm run db:boundaries -- marine-regions-v12 --rollback
```

An import validates coordinate ranges, axis order, `ST_IsValid`, empty and duplicate
shapes, and refuses a set that would lose features (`--allow-fewer` to accept). It
never repairs or simplifies a shape. It is staged and activated in one transaction;
the previous revision is kept. `--dry-run` runs every check and rolls back. Same
checksum: nothing changes.

## Simulation (development only)

`http://localhost:3000/simulation`, with the API in development mode. Fourteen
scenarios (`SIMULATION_SCENARIOS`): far from a boundary, approaching a reference
boundary, approaching a test restriction, moving away, possible crossing, GPS
uncertainty, inside a restricted area, PFZ crossing a restriction, route around an
area, no route, expired restriction, connection lost, dataset missing, datasets
conflicting.

- The page always shows **"SIMULATION — NOT LIVE MARINE DATA"**.
- The API takes a scenario name only: no position, area or warning can be sent in.
- Invented areas and tracks are written into temporary tables on one connection,
  inside a transaction that is always rolled back (`db/sandbox.ts`). No watch,
  account, report, trip or community record is touched.
- The real queries, thresholds and alert rules judge the invented positions.
- The only real geometry shown is the published India–Sri Lanka line.
- Off in production: the API route is not mounted, and the page returns 404.

### Showing it to judges

1. `npm run demo:geofencing` (local test database only; stop with
   `npm run demo:geofencing:stop`).
2. Open `http://127.0.0.1:3100/simulation`.
3. Pick "Approaching a reference boundary" and step through: notice → close →
   urgent, with distance and "roughly N minutes at this pace".
4. "Possible crossing": only "may have crossed", never "crossed".
5. "GPS uncertainty": "which side cannot be confirmed".
6. "PFZ crossing a restriction" and "No route": the zone excluded and the route
   withheld, each with its reason.
7. "Dataset missing": the honest "boundary data not loaded" state.
8. On the real app, ask "Am I near the border?" from a harbour (Rameswaram) and from
   Gujarat to show the held line and the unresolved-boundary wording.

### Fishing zones and other boats

The same demonstration has a second page, `http://127.0.0.1:3100/simulation/zones`, for
which the app does not yet have enough real fishermen. The zones, sea and boats are
invented; the privacy rules, the order, the trip judgement and the sentences are the app's
own (`services/zoneSimulation.ts`). Each scenario lists what it proves, checked from its
own result.

| Scenario             | What to point at                                                     |
| -------------------- | -------------------------------------------------------------------- |
| 1. Fewer boats       | The zone 3 km farther comes first, and the nearer is still "nearest" |
| 2. No reports        | The usual order; boats "unknown", not "none"                         |
| 3. Dangerous         | Fewer boats never put a zone under a warning first                   |
| 4. Expired           | Old positions count for nothing                                      |
| 5. Small group       | Two boats and no boats give the very same answer                     |
| 6. Boats move        | The answer changes; zone numbers and the open route do not           |
| 7. No bulletin       | Boats are compared, the trip is still not recommended                |
| 8. Overlapping zones | Boats near both make neither busier                                  |
| 9. Three wishes      | Nearest, fewer boats and lower waves each give another first zone    |
| 10. Another coast    | Nothing of the first coast is carried over                           |

## Limitations

- No authoritative operational boundary or restricted-area data exists in the app.
- Treaty coordinates match the printed UN texts (checked 2026-12-21, see
  [PHASE_8C1_VERIFICATION.md](PHASE_8C1_VERIFICATION.md)); their datum is unstated and
  their accuracy at sea unknown.
- Real routes keep no clearance margin from a closed area: no official margin is known.
  The simulation demonstrates one (100, 250 or 500 m), which is not an official limit.
- A point check takes 120–150 ms (median) on a local database, most of it measuring to
  the derived outlines (the EEZ outline has 8,101 points).
- The basemap draws its own boundary lines.
- No Maldives line; no Pakistan line (none agreed).
- No seasonal fishing bans, port restrictions or MPA rules are loaded.
- The browser cannot track in the background.
- PostGIS integration tests need a database whose name contains "test"
  (`TEST_DATABASE_URL`); they pass on a local one.
