# CLAUDE.md

Operational guide for AI coding sessions on **SaagarDrishti** — an agentic AI
marine-intelligence platform for the Indian coastline. Read this before making
changes. Keep it current: when you change the stack, a command, or a core
principle, update this file in the same change.

See also [DESIGN.md](DESIGN.md) for the product/UX and the interactive-map design.

---

## 1. What this project is

A single platform that gives small-boat fishermen along the Indian coast
plain-language, explainable guidance: where the official Potential Fishing Zones
(PFZ) are, whether it is safe to go, what the weather and sea state are doing,
how to route there and back, and which maritime boundaries not to cross. It is
**multi-agent, multilingual, voice-capable, and advisory-only**.

Platform goals it must keep serving:

- Integrate real-time data from multiple official sources (INCOIS, IMD, Open-Meteo, SACHET).
- Voice and multilingual support (10 Indian locales — see `SUPPORTED_LOCALES`).
- Summaries and **explainable** advice (every answer cites which agent/source produced it).
- Proactive safety warnings (cyclones, gales, restricted zones via geofencing).
- Personalised PFZ guidance that helps fishermen fish more effectively **and** safely.

---

## 2. THE honesty principle (do not violate)

> SaagarDrishti never fabricates marine data. A made-up advisory "would send
> boats to burn fuel on empty water, and possibly into worse weather than the
> trip was worth."

Concretely, in this codebase:

- The **PFZ agent never derives its own "likely fishing zone."** It reports only
  real INCOIS advisory geometry. See `backend/src/agents/pfzAgent.ts`.
- When a source is unconfigured or unreachable, agents **say so plainly** and
  return `degraded`/`failed` status rather than inventing a value.
- Every route and go/no-go reading must display `SAFETY_DISCLAIMER`
  (`packages/shared/src/constants.ts`). The UI is _required_ to show route caveats.
- Derived geometry (e.g. approximate boundaries) is labelled "not an official boundary."

**When adding features (ranking PFZs, "best" zone, crowding, potential scores):**
anything the user could mistake for official data must be either (a) genuinely
sourced, or (b) clearly labelled as a SaagarDrishti-computed heuristic with its
inputs disclosed. Never present a computed guess as INCOIS/IMD fact. If a
feature needs data we don't have (e.g. real-time vessel positions), either wire a
real source or label it explicitly as a model/estimate — ask the user which.

---

## 3. Stack & layout

Monorepo (npm workspaces, Node ≥ 20.9). PostgreSQL is a local
install or Supabase (see `docs/SETUP.md`); the project does not use containers.

```
frontend/         # @saagardrishti/frontend — Next.js 16 (App Router), React 19, Tailwind v4, Leaflet
backend/          # @saagardrishti/backend — Express + TypeScript, PostgreSQL/PostGIS, LangGraph.js agents
packages/shared   # @saagardrishti/shared — TS types + constants shared by frontend & backend
docs/             # ARCHITECTURE.md, DATA_SOURCES.md, DEPLOYMENT.md, SETUP.md
```

Each side is installable and runnable on its own (`cd backend && npm install && npm run dev`);
`npm install` in a sub-folder still installs through the root workspace, and each
side's `predev`/`prebuild` builds `packages/shared` first. Frontend React hooks live
in `frontend/src/hooks/`, other client helpers in `frontend/src/lib/`.

- **Web:** Next.js App Router, React 19, Tailwind CSS v4, `react-leaflet` v5 / Leaflet 1.9.
  Map must be client-only (`dynamic(() => import(...), { ssr: false })`) — Leaflet touches `window`.
- **API:** Express, Zod validation (`parseOrThrow`), PostGIS for all spatial work
  (land mask, zones, nearest-feature, geofence). In-memory spherical maths
  (distance, bearing, destination) goes through Turf.js in `backend/src/utils/geo.ts`.
- **LLM:** Gemini primary, Groq alternative (`backend/src/llm/providers.ts`,
  `LLM_PROVIDER`). Call models only through `llm/client.ts` (`generateText`/
  `generateJson`), which falls through providers then to the deterministic path
  and reports which provider actually answered — never assume it was Gemini.
- **Agents:** `weatherAgent`, `oceanDataAgent`, `pfzAgent`, `gisRiskAgent`, `routeAgent`,
  `communityAgent`, `responseAgent`, coordinated by `orchestrator/graph.ts` (flow),
  `orchestrator/executionPlan.ts` (allowlisted tasks, limits) and
  `services/agentOrchestrator.ts` (metadata, map directives, memory).
- **Shared contract:** API paths live once in `API_ROUTES` (`packages/shared/src/constants.ts`);
  the web client imports them. Never hard-code a path in the web app.

---

## 4. Commands

```bash
npm run dev            # shared (watch) + backend + frontend together
npm run dev:frontend   # frontend only (localhost:3000)  — or: cd frontend && npm run dev
npm run dev:backend    # backend only (localhost:4000)   — or: cd backend && npm run dev
npm run build          # build shared -> backend -> frontend (in order)
npm run typecheck      # tsc --noEmit across workspaces
npm run test           # vitest in backend/ (with supertest) and frontend/ (jsdom)
npm run lint           # ESLint: correctness and safety rules only
npm run format         # prettier write
# Database tests: opt-in, set TEST_DATABASE_URL to a test database, never the live one

# Database (PostgreSQL + PostGIS, local or Supabase; DATABASE_URL in backend/.env)
npm run db:migrate
npm run db:seed        # reference data (harbours, zones)
npm run db:seed:geo    # geospatial seed (land mask etc.)
# On a server, after a build: npm run db:deploy -w @saagardrishti/backend
```

Always `npm run build:shared` (or `npm run dev`) after editing `packages/shared`,
or the web/api builds use stale types.

---

## 5. Conventions

- **TypeScript strict.** No `any` on public contracts; model only what the platform emits.
- **GeoJSON axis order is `[longitude, latitude]`** (type `Position`). Browser geolocation
  and `GeoPoint` use `{ latitude, longitude }`. Leaflet wants `[lat, lon]`. Convert at the
  boundary and keep it obvious — most map bugs here are swapped axes.
- **Validate every API input** with Zod via `parseOrThrow`; throw `HttpError` for client errors.
- **Spatial logic lives in PostGIS**, not JS, wherever a query can do it (`ST_DWithin`, `ST_Covers`, `ST_Distance`).
- **Map layers** are declared in `frontend/src/components/mapLayers.ts` (`MAP_LAYERS`, colours,
  `DEFAULT_VISIBLE_LAYERS`). Add new layers there so toggles/counts stay in sync.
- **Colours & theme:** dark "abyss/foam/signal" palette for the shell (see DESIGN.md and
  `globals.css`) — but **the map itself is light**. OSM tiles are washed out, not inverted
  (`.map-light-tiles`, `saturate(0.85) brightness(1.07) contrast(0.88)`); a provider whose
  tiles are already quiet sets `NEXT_PUBLIC_MAP_TILE_PREWASHED=true`. Keep the saturation
  high enough that the sea stays blue: a filter cannot pick out water, and below ~0.6 the
  Arabian Sea goes the same grey as the land, which on a fisherman's map is the one
  ambiguity that matters. Anything _drawn_ on the map takes its colour from `MAP_INK` /
  `MAP_ZONE_COLORS` / `MAP_ALERT_COLORS` in `MarineMap.tsx` (darker steps of the same hues),
  **not** from `MAP_LAYERS` — those stay bright because the legend chips sit on navy.
  Map furniture (popups, tooltips, zoom bar, attribution, PFZ chips) is light too, and each
  rule is scoped under `.map-light-tiles` because `leaflet.css` is imported from
  `MarineMap.tsx` and so lands _after_ `globals.css`, winning every specificity tie.
- **Comments explain _why_,** following the existing house style (see `routeService.ts`).
- **Prettier** is the formatter (`.prettierrc.json`); run `npm run format` before finishing.

---

## 6. How the map gets its data (important for map work)

Today the map's dynamic layers (PFZ, route, cyclones, answer-specific alerts) are
driven by the **latest assistant message metadata** (`latestMetadata.layers.*` in
`frontend/src/app/page.tsx`) — i.e. the agents decide what is relevant and the map
reflects the last answer. Static layers (harbours `features`, `zones`, baseline
`alerts`) are fetched directly on boot.

For a **Google-Maps-style interactive map** (click a PFZ → route to it) the web app
should also call the existing endpoints directly:

- `POST /api/v1/route/plan` — `RouteRequest` → `{ route, assessment, departureChoices? }`
  (several options compared; see "Route assessment" in 6a).
- `GET /api/v1/geo/features/nearby`, `/geo/zones`, `/geo/geofence`.
- `GET /api/v1/marine/pfz`, `/marine/forecast`, `/marine/ocean`.
- `GET /api/v1/marine/field?lat&lon&radiusKm` — coarse grid of real sampled sea
  conditions (SST, surface current, wave height) for the map overlays.
- Chlorophyll overlay is a NASA GIBS satellite raster (a Leaflet tile layer in
  `MarineMap.tsx`, in its own pane so the dark-tile filter doesn't invert it) —
  frontend-only, no API. INCOIS's own chlorophyll dataset is a 2003–2006 archive.
  Chlorophyll as a number comes from NOAA (see 6a).
- `ForecastChart.tsx` (Evidence tab) calls `/marine/forecast` directly for the
  answer's resolved point. Inline SVG — deliberately no chart library.

## 6a. Capabilities added for the problem statement

- **PFZ geofencing** — `pfzAgent` checks each advisory's own point via
  `zoneService.checkGeofence` and sets `PfzAdvisory.geofenceWarning`. Only flag
  the EEZ when a point is _outside_ it: `zoneService` measures distance to the
  whole polygon ring, whose landward side hugs the coast.
- **Regional survey** — `plan.surveyRegion` (rule-detected) makes
  `oceanDataAgent` call `sampleOceanField` instead of answering for one point.
- **Inland route origins** — someone inland is asked which harbour they leave
  from (`departureChoices`, ordered by user→harbour + harbour→destination);
  one is never picked for them, unless they are within 5 km of it.
- **Cyclone fallback** — `datasources/gdacs.ts` (UN/EU GDACS, keyless) is used
  only when the IMD cyclone feed fails; answers and risk factors name GDACS via
  `CycloneTrack.sourceId`, never IMD. Cached values must not hold per-caller
  data: tracks are cached without distances and `withDistances` adds them per
  request (a shared cache once served one boat's cyclone distance to everyone).
- **Tide** — `datasources/tide.ts` finds high and low water in Open-Meteo's
  sea-level model. Always worded as an estimate, never as a tide table.
- **Satellite chlorophyll** — `datasources/satelliteOcean.ts`, NOAA CoastWatch, no
  key. Rules to keep: a value always travels with its image dates and is never
  "now"; fewer than 3 clear cells means null; 5 mg/m³ and up is treated as
  probable mud; earlier years are compared in the same weeks only, and the
  answer never names a cause. A NASA GIBS picture is never read as a number.
- **Zones to avoid** — `FIND_ZONES_TO_AVOID` → `avoidLines`. Only reasons checked at
  the zone itself; none marked is never worded as the zones being safe.
- **Trip reading** — `originHint` ("from X to Y"); `destinationAssumed` only ever
  leads to a _recommended_ zone and is said in the answer; `relativeDay` ("the
  day after") counts from the window last answered for.
- **Script check** — `respellMixedWords` then `foreignWords` (`llm/grounding.ts`): a
  model reply with letters of another language is repaired only when one word
  mixes two Indian scripts, and otherwise rejected.
- **INCOIS is slow** — answers try for ~23 s and then use the stored advisory; the
  alert poller refreshes it in the background with a longer limit.
- **Multi-turn** — `conversationContext.ts` stores what a conversation
  established in `chat_sessions.context` (place, window, zones shown), never
  marine data: that is fetched again each turn. `applyFollowUp` completes a
  short follow-up from it. Rules to keep: load it only after `getSession`'s
  access check; a remembered GPS fix expires after 30 minutes; a shown zone is
  re-found by position, because INCOIS ids are not stable.
- **`explain` intent** — "why has the catch declined": lists real observations
  and states plainly that it is not an attribution.
- **Voice** — browser Web Speech API (`lib/speech.ts`, `lib/useVoiceInput.ts`).
  Feature-detect inside `useEffect`, never during render, or Next.js hydration
  mismatches. The mic appends to the input; the user still reviews and sends.
  Four rules the hook exists to keep, each one a bug that was shipped once:
  `continuous = true` (with `false` the recogniser stopped at the first breath,
  truncating any real sentence); read results from `event.resultIndex`, not
  from 0 (re-reading the whole list repeated words back into the box); never
  assume the chosen language is the one being heard — no browser ships a
  recogniser for all ten locales, so handle `language-not-supported` **and**
  check the returned script against `LOCALE_SCRIPTS`, because some browsers
  fall back silently; and always show which language it is listening in.
  Errors are returned as `UiKey`s, not sentences, so they reach the user in
  their own language.
- **Report export** — `lib/report.ts`, built only from an answer's own metadata.
- **Language badge** — `languageBadge()` in `MessageBubble.tsx` reports the
  language an answer is _actually_ in. `metadata.locale` is only the language it
  was _meant_ for: when the model is unreachable the deterministic writer gives
  a short summary in that language and the details in English, and the badge
  names both ("हिन्दी + English") rather than claiming the whole text.
- **Native-script place names** — `SCRIPT_ALIASES` in `geoService.ts` maps
  native spellings to the Latin ones the gazetteer holds. Two traps, both
  covered by `tests/geo.test.ts`: the text normaliser must keep `\p{M}`
  (Indic vowel signs are combining marks, not letters — dropping them turns
  "मंगलोर" into "म ग ल र"), and Indian languages attach case endings to the
  name itself ("ಮಂಗಳೂರು" → "ಮಂಗಳೂರಿನಲ್ಲಿ"), so matching is stem-prefix, not
  whole-word. Add only spellings you are sure of: a wrong transliteration
  routes a boat to the wrong harbour.
- **UI translation** — `frontend/src/lib/i18n.ts` holds every visible shell
  string, keyed, with English as the per-key fallback (`uiText(locale)`).
  Changing the language selector must change the _whole_ page, not just the
  answer. Strings with a number or a name in them carry `{n}`/`{d}`/`{name}`
  placeholders and are filled by `uiText`'s second argument, never assembled
  from fragments in JSX — Kannada and Tamil put the figure where English does
  not. A new visible string means a new key plus all ten locales. Deliberately
  excluded: diagnostic text (`StatusBadge`'s `PostGIS 4.4.3` detail, agency
  names, API error bodies) and `pfzRanking`'s English `why`/`label`, which are
  kept for the exported report.
- **Answer length** — `SECTIONS_BY_INTENT` in `responseAgent.ts` decides which
  brief sections are _said_. "Where is the nearest fishing zone" used to come
  back with the hazard rating, the wave and wind forecast, the warnings, the
  zones, the sea temperature, the tide and the maritime boundary. Dropping a
  section removes supporting detail only: the hazard verdict is the headline,
  `ALWAYS_KEEP` pins warnings and boundaries, and everything cut is still in
  the Evidence tab, on the map and in the report. Note the planner reads
  "fishing zone" as the `zone` intent, so that intent keeps `pfz` too.
- **Planning a regional-language question** — `NATIVE_TOPIC_WORDS` in
  `planner.ts` carries the topic vocabularies in all nine Indic scripts.
  Without them `planWithRules` matched nothing in a Kannada question, fell to
  `general` and dispatched one weather agent, so "which is the nearest fishing
  zone" came back as a wind forecast. Entries are STEMS matched as substrings,
  because these languages attach case endings to the word itself; Malayalam
  also needs the chillu form ("മീൻ" as well as "മീന"). The Gemini planner
  usually gets this right — these rules are the fallback that has to hold when
  it is slow or unreachable, which is when a boat at sea most needs it.

- **Fisherman-first shell** — desktop is ~35% chat / ~65% map; on a phone the
  map comes first and the chat is a bottom sheet (`page.tsx`). Quick actions in
  `ChatPanel.tsx` send fixed English questions the rule planner understands
  (Latin text is answered in the session locale); "Nearby fishermen" is
  answered by the Community Agent. `SafetyAlerts.tsx`
  keeps three states apart — loading, `unavailable` (feed unread: never shown
  as "no warnings") and none. Answers switch their own map layers on. The
  agent trace is not shown to fishermen (dashboard, or `?dev=1`). New shell
  strings live in `lib/i18nFisherman.ts`, merged into `UI_KEYS`. Contract gaps
  are listed at the end of `docs/ARCHITECTURE.md`.
- **Community Insights** — `communityService.ts`, `communityAgent.ts` (runs
  after the data agents so it can measure around PFZs), `/api/v1/community/*`,
  `CommunityControls.tsx`. Rules to keep: reports are published at ~1 km and
  shared positions only as ~5 km cell counts, and radius filters and distances
  use that published point, never the exact one; one share row per user,
  deleted on stop; no reports means crowding is `unknown`, never quiet; report
  descriptions never enter a prompt; findings never feed the hazard rating;
  chat transcripts store counts, not records.

- **Places** — `placeService.ts` + `seeds/data/coastal_places.json` (GeoNames,
  CC BY; rebuilt by `db/buildPlaces.ts`). Rules to keep: an unknown, ambiguous
  or state-wide name is asked about, never replaced by GPS, the last place or a
  near spelling; never type in a coordinate; a new native word for "near",
  "most" or "my" must not read as a town (`NATIVE_SMALL_WORDS`,
  `NATIVE_NOT_A_TOWN`).
- **PFZ validity** — `pfzValidity.ts` (shared) judges each advisory against the
  trip. Only `pfzUsable` ones are recommended, numbered or routed to; the two-day
  cut-off is ours, not INCOIS's. `pfzAvailability` keeps "could not be read"
  apart from "none" up to the screen. A zone is recommended only when its own
  waves, wind and warnings were checked.
- **Warnings feed** — every entry is read and stored on its own; `feed_coverage`
  records what was not. Only `checked` may be worded as "none".
- **Who owns a chat** — an account, or the browser's HttpOnly visitor cookie.
  An id alone never opens one. Same 404 for "not yours" and "not there".
- **Hazard verdict** — written by code, never sent to or by a model.
- **Accounts** — `authService.ts`, `mailer.ts`, `/login`, `/verify-email`,
  `/reset-password`; design in `docs/ARCHITECTURE.md` ("Accounts"). Rules to
  keep: no account before its address is confirmed; a link token only after
  `#`, stored only as a hash, single use; no answer reveals whether an address
  is registered; a reset ends every earlier sign-in; error text on the page is
  chosen by code (`authErrorText`), never the API's English.
- **Supabase** — used only as PostgreSQL (session pooler, SSL with
  `DATABASE_SSL_CA`), never its client libraries, Auth or Data API. Every
  public table has row-level security on with no policies (migration 013); a
  new table must enable it in its own migration.
- **Legal lines** — a zone becomes `official` only through `db/zoneFile.ts`.
  An approximate line never produces a crossing warning.
- **Community counts** — hidden below `COMMUNITY_LIMITS.minBoatsPerCell`.
- **Understanding and execution** — a question becomes one or more
  `CAPABILITIES` (shared `planning.ts`), read by rules in `llm/capabilities.ts`;
  a model may add to them, never remove. New capability: add it there, in
  `CAPABILITY_AGENTS`, and in `SECTIONS_BY_CAPABILITY`. New tool: `TOOL_NAMES`,
  `TOOL_ARGS` and `TOOL_SPECS`. Models never write tool names, arguments or
  coordinates.
- **Place precedence** — a place named in the question beats GPS, unless it is
  the destination, the question is about the boat itself (route, return), or it
  is within 30 km. With no usable position the answer asks; it never guesses.
- **Safety layer** — `safetyValidation.ts` runs before every data answer and its
  issues are fixed caveats. An empty alert list means "none" only when
  `alertFeedStatus()` says the feed was read. `findAlertsNear` drops an unplaced
  alert only when it names another state, and applies `limit` after that.
- **Grounding** — `llm/grounding.ts` rejects a model reply with a figure the
  brief lacks or an all-clear. A speed
  said in words ("മണിക്കൂറിൽ 17 km") counts as km/h (`PER_HOUR`). Feed and report text goes through
  `quoteExternal` before it can reach a brief.
- **Forecast times** — Open-Meteo hours are converted to real UTC instants on
  arrival. "Today" means from the current hour on (`windowFor`).
- **Zone numbering** — `rankPfz` lives in `packages/shared` so "zone 1" is the
  same zone in the text, on the cards and on the map. Rough water or an
  official warning at a zone stops it being recommended.
- **Safety watch** — `POST /safety/check` → `services/safetyMonitor.ts` (reads
  the sources) → `safetyEvaluation.ts` + `zoneProximity.ts` (pure) →
  `alertLifecycle.ts` (pure); phone side `hooks/useSafetyMonitor.ts`,
  `SafetyWatchPanel.tsx`, shown inside `SafetyAlerts.tsx`. Rules and thresholds
  live in shared `safety.ts`, wording in shared `safetyAlertText.ts` (all ten
  locales) and `lib/i18nSafety.ts`. Rules to keep: no model in the check; the
  GPS starts only after the consent text and stops on Stop, hidden page and
  unmount; nothing here may start position sharing; `safety_monitors` never
  holds a coordinate; a stale fix (>5 min) is never evaluated; `none_found` is
  never worded or coloured as safe; a source that was not read keeps its alerts
  (`verified: false`) and never resolves them; acknowledging never removes;
  derived zones are capped at `moderate`; thresholds are demonstration
  heuristics. "Why this warning" is the `EXPLAIN_ALERT` capability, answered
  from the watch's stored evidence via `context.monitorId`.
- **Route assessment** — `POST /route/plan` → `services/routeService.ts`
  (evidence) → `routeNetwork.ts` (PostGIS mask and checks) + `routeGraph.ts`
  (A*, pure) → `routeAssessment.ts` (judging, pure). Contract, limits and
  triggers in shared `routing.ts`, wording in `routeText.ts` (ten locales) and
  `lib/i18nRouting.ts`; phone side `hooks/useRoutePlanner.ts`, `RouteCards.tsx`.
  Rules to keep: every segment of the final line is checked again against land
  and prohibited areas, after smoothing; an `excluded` option has `plan: null`,
  so it is never drawn; missing evidence means `insufficient_evidence` and no
  suggestion; exclusions are settled before any cost; no status means safe; a
  stay-ashore warning excludes going out, never coming back; an outdated route
  is marked and a new one offered, never swapped in; checks by themselves run
  only while the safety watch does; the line is "compare", not "navigate".
  A question naming a fishing zone must never be routed to a harbour
  (`namesFishingZone`).
- **Emergencies** — `soundsLikeEmergency` (shared) shows the rescue numbers in
  `EmergencyBanner.tsx` before anything is sent, and answers the turn without
  the graph or a model. A position is read out only from a recent fix.
- **Execution view** — `ExecutionView.tsx`, under an answer with `?dev=1`.

Keep the chat-driven behaviour working; add interactivity alongside it.

---

## 7. Safety checklist before finishing a change

- [ ] `npm run typecheck` passes.
- [ ] `npm run test` and `npm run lint` pass.
- [ ] No fabricated marine data; computed/estimated values are labelled as such.
- [ ] Routes/go-no-go views still render `SAFETY_DISCLAIMER` and caveats.
- [ ] New API paths added to `API_ROUTES`; new map layers added to `mapLayers.ts`.
- [ ] `npm run format`.
