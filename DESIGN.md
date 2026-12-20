# DESIGN.md

Product, UX, and visual design for **SaagarDrishti**. Pairs with
[CLAUDE.md](CLAUDE.md) (engineering guide). This is the source of truth for how
the app should look and behave — especially the **interactive map**.

---

## 1. Design principles

1. **Advisory, never authoritative.** The UI helps a fisherman decide; it never
   pretends to be a navigation system or official bulletin. Safety text and
   caveats are always visible where a recommendation appears.
2. **Explainable.** Every recommendation can answer "why am I seeing this?" —
   which agent, which source, how fresh (`SourceChip`, "Why am I seeing this?").
3. **Honest about uncertainty.** Computed/estimated values look visibly different
   from sourced facts and are labelled. (See the honesty principle in CLAUDE.md.)
4. **Glanceable for sea use.** Big tap targets, high contrast, works one-handed on
   a phone, legible in sunlight; the dark theme is the default.
5. **Multilingual & voice-first friendly.** Layouts must survive long translated
   strings; key actions are reachable by voice and by the quick-action chips.

---

## 2. Visual language

Dark marine theme (the live app). Palette tokens (see `globals.css`, `mapLayers.ts`):

| Token group              | Use                                 | Examples                                 |
| ------------------------ | ----------------------------------- | ---------------------------------------- |
| `abyss-*` (900/800/700…) | backgrounds, panels, borders        | page bg, card bg, dividers               |
| `foam-*` (100/300…)      | text, on-dark foreground            | headings, body, muted labels             |
| `signal-teal`            | brand / primary action / "you"      | logo accent, route line, primary buttons |
| `signal-lime`            | positive / safe / PFZ               | "safe to go", fishing-zone green         |
| `signal-amber`           | caution                             | moderate waves, caveats                  |
| `signal-coral` / rose    | danger / restricted / alerts        | restricted zones, severe alerts          |
| `violet` (`c084fc`)      | boundaries                          | EEZ / maritime zone outlines             |
| `orange` (`f97316`)      | cyclone track, restricted-area fill | —                                        |

Map layer colours are centralised in `mapLayers.ts` — reuse them; do not invent
new per-component colours.

Branding: **SaagarDrishti · AI-Powered Marine Intelligence**, tagline
_"Smarter Seas. Safer Decisions."_ Wave motif in the logo.

Layout: two-pane on desktop (`lg:` grid `chat | map`), tabbed (Chat / Map /
Dashboard) on mobile. Header carries live location, weather chip, language select,
light/dark, connection status.

---

## 3. The interactive map (primary feature)

> **As built (December 2026).** The white "chips" described below were replaced: they were
> wide pills on one point of each zone and covered one another and the harbours. Zones are
> now the INCOIS lines themselves with a small number, grouped with a count when zoomed out.
> A chosen zone is highlighted, the others fade, and a card (a low sheet on a phone) gives
> distance, waves, wind and "View trip plan". Layers, legends and map styles are behind one
> button. Pictures: `docs/screenshots/map/`. Rules: CLAUDE.md section 6.

Goal: a Leaflet map that behaves like a familiar maps app — you can **see the
fishing zones, tap one, and get a routed, weather-analysed path to it** — while
staying honest and safe.

### 3.1 Layers (toggleable, in `mapLayers.ts`)

- **You** — live position marker + search-radius ring (exists).
- **PFZ (Fishing Zones)** — official INCOIS advisory lines, rendered as lines
  **plus** a tappable zone chip/marker at each advisory's representative point
  (today they are lines only). The chip shows accessibility info we can honestly
  compute (distance, bearing, reachability, route risk) — **not** an invented
  "High/Moderate potential" grade unless we have a real source for it. See §3.4.
- **Weather & Waves / SST / Chlorophyll / Ocean currents** — overlay layers
  (where data exists); otherwise the toggle is present but shows "no source".
- **Restricted Zones** — red, `Do Not Enter`; used both as a visual warning and as
  a hard avoid-area in routing (already excluded by the A* grid).
- **Coastal Ports / Harbours** — reference points (exists).
- **Cyclone track** — IMD track when active (exists).
- **Recommended Route** — the drawn path with distance + ETA badge (exists; make
  it interactive — see §3.2).

### 3.2 Routing — "Google-Maps-like"

Interaction:

1. User taps a PFZ chip, a harbour, or long-presses a sea point → it becomes the
   **destination**; origin defaults to the live position (or a chosen harbour).
2. Web calls `POST /api/v1/route/plan` (`{ origin, destination, speedKmh }`).
3. Map draws the path with a floating badge: `Recommended Route | 81 km · ~5.4 hrs`
   (matches the live mockup), colour `signal-teal`.
4. A route detail sheet lists per-leg wave risk, the overall risk badge, what was
   avoided (land, restricted areas), ETA at assumed boat speed, and the mandatory
   caveats + `SAFETY_DISCLAIMER`.

The A* planner already **avoids land and restricted/marine-protected areas** and
samples marine conditions along the path. "Safest route" is expressed through the
per-leg and overall `RiskLevel` (`low/moderate/high/severe`) from wave thresholds.

**Shortest vs safest:** offer up to two options when they differ —
"Shortest" (A* least-distance, current behaviour) and "Calmest" (penalise legs by
wave risk so the planner prefers lower sea state). Label each with distance, ETA,
and max wave height so the fisherman chooses. (Calmest = a cost tweak in
`routeService.ts`: add a wave-risk penalty to edge cost; backend change required.)

### 3.3 Weather analysis & go/no-go

Reuse existing agents: wave height (Douglas scale thresholds in `constants.ts`),
wind thresholds, cyclone proximity, geofence. The home card already summarises
"Safe to go / with caution / do not go". The map's route sheet should echo the
same verdict for the specific route, not a generic one.

### 3.4 "Best potential fishing" + crowding (the new idea)

The problem the user raised: _the app is used by many fishermen at once, so if we
always point everyone at the single "best" PFZ, they all converge there — which is
bad (overfishing, congestion, wasted fuel, conflict)._ So the map should:

- Show **how many good zones there are**, ranked, not just one.
- Show **how crowded / under pressure** each zone is.
- Offer a **route to the next-best zone** when the top one is crowded or far, so
  effort spreads across zones.

Honest ranking inputs we _can_ compute without fabricating INCOIS data:

- **Reachability** — can the A* planner reach it; route distance & ETA from origin.
- **Route safety** — overall `RiskLevel` along the route (lower is better).
- **Proximity** — distance/bearing from the user (already in `PfzAdvisory`).
- **Boundary safety** — does the route or zone sit near EEZ/international limits or
  restricted areas (geofence).
- **Freshness** — advisory date.

**Crowding / "pressure"** needs a data decision (see §3.5) because we have no
real-time vessel feed today. Two honest options:

- **A. Real presence (preferred if in scope):** track opted-in SaagarDrishti users'
  current target zone (anonymised, aggregated) and show a live count per zone. A
  "pressure" badge then reflects actual app users heading there. Requires a new
  `zone_interest`/presence table + endpoint + privacy handling.
- **B. Modelled pressure (good for demo, must be labelled):** a computed
  **Zone Pressure Index** from proxies — distance from major fishing harbours
  (closer ⇒ more boats), zone capacity/area, advisory popularity. Clearly labelled
  "estimated pressure", never shown as a real boat count.

Either way the UX is: each PFZ chip gets a small **pressure meter** (low/med/high)
and the "Recommended" one balances _good conditions_ against _low pressure_, with a
one-line "why": e.g. _"PFZ-2 — calmer route and less crowded than PFZ-1."_ A
"Spread out" / "next best zone" button routes to the runner-up.

> Do not display a fabricated vessel count as if it were real. Option B is a model
> and must say so.

### 3.5 Decisions (locked)

- **PFZ ranking = honest accessibility rank.** Zones are ranked by what we can
  truthfully compute (route distance/ETA, route wave-risk, proximity, boundary
  safety, advisory freshness) and labelled _"best for you to reach safely"_ — **not**
  "High/Moderate Potential." We do not invent fishing-productivity grades.
- **Crowding = modelled pressure (Option B), clearly labelled.** Use the computed
  **Zone Pressure Index** (proxies: distance from major fishing harbours, zone
  area/capacity, advisory popularity). It is shown as an **estimate**, never as a
  real boat count. The data layer is designed so real presence (Option A) can
  replace the proxy later without changing the UI contract.

---

## 4. Component map (where things live)

| UI piece                                  | File                                                             |
| ----------------------------------------- | ---------------------------------------------------------------- |
| Home (chat + map, mobile tabs)            | `frontend/src/app/page.tsx`                                      |
| Map render (Leaflet)                      | `frontend/src/components/MarineMap.tsx`, `components/map/*`      |
| Map panel + layers panel                  | `frontend/src/components/MapPanel.tsx`, `map/LayerPanel.tsx`     |
| Zone list, pressure meters, route summary | `frontend/src/components/RoutePanel.tsx`                         |
| PFZ ranking + Zone Pressure Index         | `frontend/src/lib/pfzRanking.ts`                                 |
| Ocean overlay sampling (SST/current/wave) | `backend/src/services/oceanFieldService.ts`, `GET /marine/field` |
| Layer registry & colours                  | `frontend/src/components/mapLayers.ts`                           |
| Chat panel / messages                     | `frontend/src/components/ChatPanel.tsx`, `MessageBubble.tsx`     |
| Alerts strip                              | `frontend/src/components/AlertStrip.tsx`                         |
| Ops dashboard                             | `frontend/src/app/dashboard/page.tsx`                            |
| API client + `ZoneGeometry`               | `frontend/src/lib/api.ts`                                        |
| Route planner (A*)                        | `backend/src/services/routeService.ts`                           |
| Zones / geofence                          | `backend/src/services/zoneService.ts`                            |

---

## 5. Build order for the interactive map

1. ✅ **PFZ chips + tap-to-select** — tappable pills drawn at each zone's point
   (`MarineMap.tsx` divIcon markers; `lib/pfzRanking.ts`).
2. ✅ **Tap-to-route** — `/route/plan` on selection; path + route badge + route summary
   card with risk, ETA, max wave, avoided areas, caveats (`RoutePanel.tsx`).
3. ✅ **Rank nearby PFZs** by reachability/freshness/proximity; ranked list + "next best
   zone" / "spread out" (`rankPfz` in `lib/pfzRanking.ts`).
4. ✅ **Zone Pressure Index** (Option B) — modelled from harbour proximity, shown as a
   labelled estimate with a 3-bar pressure meter per zone.
5. ✅ **Calmest route option** — wave-field sampling + wave-risk penalty in A* cost
   (`routeService.ts`, `preferCalm`); honest caveat when marine data is missing.
6. ✅ Problem-statement capabilities (2026-12-07) — PFZ × geofencing "avoid"
   flags, regional chlorophyll/SST survey from chat, labelled tide estimate,
   multi-turn follow-ups, an inline forecast chart, downloadable Markdown
   reports, real Web Speech voice in/out, and an `explain` intent for "why has
   the catch declined" that reports observations and refuses to invent a cause.
   See the git history for the full test writeup.

7. ✅ Overlay data layers.
   - **Sea temp / Currents / Waves** — sampled as a coarse grid of real Open-Meteo
     points (`GET /marine/field`, `oceanFieldService.ts`, drawn in `MarineMap.tsx`;
     land points removed via the PostGIS mask; fetched only when a layer is on).
   - **Chlorophyll** — a real NASA GIBS satellite raster (`VIIRS_NOAA20_Chlorophyll_a`,
     configurable via `NEXT_PUBLIC_GIBS_CHLOROPHYLL_LAYER`), drawn as a tile layer in
     its own Leaflet pane (so the basemap wash doesn't touch ocean-colour), with
     NASA attribution. Chosen over INCOIS ERDDAP because INCOIS's only chlorophyll
     dataset is a 2003–2006 archive, and current ocean-colour exists only as gappy
     satellite swaths — better as a raster field than fabricated point values.

Each step is shippable on its own and keeps the chat-driven map working. PFZ chips,
ranking and pressure need no new backend; routing uses the existing `/route/plan`
(now with `preferCalm`). To see live data the full stack must run (API + PostGIS).
