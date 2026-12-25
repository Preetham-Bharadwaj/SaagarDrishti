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
docs/             # ARCHITECTURE.md, DATA_SOURCES.md, DEPLOYMENT.md, SETUP.md, GEOFENCING.md, BOUNDARY_DATA_REGISTER.md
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
# Database tests: set TEST_DATABASE_URL (and DATABASE_URL, the same) to a local database
# named *test*, and EXPECT_DATABASE to its name; `npm run db:assert-test` checks it. REQUIRE_DATABASE_TESTS=true (CI) fails a skip.
# NEXT_DIST_DIR=.next-demo runs a second web app beside `npm run dev`.
# Geofencing demo (local test database only, API 4100, web 3100/simulation):
npm run demo:geofencing        # start or report running; repeat-safe (also /simulation/zones)
npm run demo:geofencing:stop   # stops only what it started

# Database (PostgreSQL + PostGIS, local or Supabase; DATABASE_URL in backend/.env)
npm run db:migrate
npm run db:seed        # reference data (harbours, zones)
npm run db:seed:geo    # geospatial seed (land mask etc.)
npm run db:boundaries -- --list   # boundary datasets; <id> [--dry-run|--rollback]
npm run db:locations -w @saagardrishti/backend -- --dry-run   # place registry; writes to DATABASE_URL without the flag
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
- **Colours & theme:** a light ocean palette (teal `#087F98`, ink `#123E50`, page
  `#F6FAFB`; see `globals.css`). The old token names were kept and given light values —
  `abyss-*` are now surfaces, `foam-*` text, `signal-*` darker accents — so older
  components still read; new code uses the semantic names (`ocean`, `ink`, `muted`,
  `surface`, `line`, `success`, `caution`/`caution-ink`, `danger`/`danger-ink`). White
  text goes on `danger-ink`, never on `danger` or `caution` (contrast). The map is light too: the
  default basemap is OpenStreetMap (`.tiles-standard`), the owner's choice: do not make the
  ocean-tinted Marine view (EOX, `.tiles-marine`) the default again; keep the sea plainly blue against the land. Anything _drawn_ on the
  map takes its colour and icon from `components/map/mapInk.ts`. Every map rule that must
  beat Leaflet's is scoped under `.marine-canvas`, because `leaflet.css` is imported from
  `MarineMap.tsx` and so lands _after_ `globals.css`, winning every specificity tie. In
  react-leaflet a path's `className` is a prop of its own: inside `pathOptions` it is ignored.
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
- `GET /api/v1/marine/wind?lat&lon` — 7×7 grid of forecast wind, half a degree apart, one
  request to Open-Meteo. Fetched only while the wind layer is on.
- Chlorophyll overlay is a NASA GIBS satellite raster (`map/SeaPicture.tsx`, in its own
  pane so the basemap filter leaves its colours alone) — frontend-only, no API. INCOIS's
  own chlorophyll dataset is a 2003–2006 archive. Chlorophyll as a number comes from
  NOAA (see 6a).
- `ForecastChart.tsx` (an answer's Details) calls `/marine/forecast` directly for the
  answer's resolved point. Inline SVG — deliberately no chart library.

**The map itself** — `MapPanel.tsx` (what is on) → `MarineMap.tsx` → `components/map/*`;
how much is said at each zoom is pure code in `lib/mapDetail.ts`. Rules to keep:

- INCOIS publishes zones as lines. Draw the line: no fill, no width, no area.
- Every mark and every word goes through `MapMarks.tsx`, which places them together so
  that nothing is printed over anything else. Do not add a permanent Leaflet tooltip.
- Country zoom: groups with a count. Coast: lines and numbers. Harbour: names, distances.
- One picture of the sea at a time (`withLayers`). Each has units, hour, source and reach;
  a point not read is a dash, and wind is never drawn outside the grid that was read.
- An answer shows its own layers (`layersForAnswer`) and keeps dangers, the drawn trip and
  whatever was switched on by hand. Boundary lines come on only when asked for or when an
  area to stay out of is near.
- "Not read", "some may be missing" and "none listed" are three states (`layerReadings`).
- No green for a low figure. A doubtful or outdated route is broken and says so; a route
  line is drawn exactly as it was checked, never smoothed.
- Basemaps (`map/basemaps.ts`) need no key and are never called a nautical chart.
  EOxCloudless stays on its 2016 edition: later ones forbid commercial use.
- `ViewDirector.tsx` moves the map for a new answer or choice only, never after a hand has
  moved it.

## 6a. Capabilities added for the problem statement

- **PFZ geofencing** — `pfzAgent` checks each advisory's own point via
  `zoneService.checkGeofence` and sets `PfzAdvisory.geofenceWarning`. Only flag
  the EEZ when a point is _outside_ it: `zoneService` measures distance to the
  whole polygon ring, whose landward side hugs the coast.
- **Regional survey** — `plan.surveyRegion` (rule-detected) makes
  `oceanDataAgent` call `sampleOceanField` instead of answering for one point.
- **Asking from inland** — a phone on land within 50 km of a port is answered
  for that port, which the answer names (`nearestPortFor` in
  `orchestrator/graph.ts`, place source `nearest_port`). From further inland
  the harbour chosen earlier in the conversation is used; otherwise the user is
  asked which one, with real harbours to tap. Never for a place the user named,
  never for "back to shore". A tap on the map from inland still offers the
  harbours to leave from (`departureChoices`).
- **Slow feeds** — IMD and GDACS have short limits (`FEED_LIMITS`): their tries must fit
  in the 30 s an agent is given, or the forecast read beside them is lost.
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
- **INCOIS is slow** — after 3.5 s a stored list no older than 12 h is used and
  labelled as stored; without one, answers try for ~23 s. The alert poller
  refreshes it in the background with a longer limit.
- **Multi-turn** — `conversationContext.ts` stores what a conversation
  established in `chat_sessions.context` (place, window, zones shown), never
  marine data: that is fetched again each turn. `applyFollowUp` completes a
  short follow-up from it. Rules to keep: load it only after `getSession`'s
  access check; a remembered GPS fix expires after 30 minutes; a shown zone is
  re-found by position, because INCOIS ids are not stable.
- **Viewing and leaving from** — a place named in a question stays the one talked
  about (`stillAbout` in `graph.ts`) until another is named, the user's own is
  named or meant ("here", a way back to shore), they pick a harbour or move over
  50 km, or the phone sends `context.ownPlace`. It is `placeSource: 'named'` with
  `inherited: ['place']` and never changes the position or the picked harbour. On
  the phone `viewPoint` (`page.tsx`) is that place: zones, warnings, community,
  sea layers and routes are read for it, `PlaceStrip.tsx` says both, and only
  "Leave from here" moves the trip. The red banner keeps the user's own warnings.
- **Speed** — each answer logs "Question timing" (`utils/turnTiming.ts`): queries,
  source calls, cache hits, models. Reference tables go through `referenceQuery`
  (10 min in memory), stored forecasts through `cacheGetMany`, a turn is stored in
  one statement (`storeTurn`), and a question nobody waits for is aborted and not
  stored. A source without its credentials is `locked`: not asked, still unread.
  Plankton is not read for a question about the tide. Never skip a check for speed.
- **The line to the database is slow** — about 10 KB/s and 170 ms a trip were measured to
  the hosted one. So: never read back what was just written (`storeTurn`), no outlines in an
  answer, stored copies are packed (`utils/packed.ts`), an alert's text and outline are
  sent once per version while which alerts are in force is asked every time (`readAlerts`),
  and old reference rows serve while newer ones are read. The question timing log (development
  only) gives the KB and the start of each stage: look there before assuming a cause.
- **A line that breaks** — a connection to the database can fall at any moment. Each one has its own
  `error` listener (`db/pool.ts`): one lent out without it once ended the whole API, at every start and
  every 15 minutes. A lost read is asked once more, a write never; the user gets 503, not a dead server.
- **What is sent is thin** — replies are compressed (`app.ts`; never `/auth`, never the answer stream). A
  warning's outline is sent with fewer points but always _covers_ the official one, and "does it reach
  this boat" is asked of the exact one in PostGIS (`alertService.ts`). A zone line keeps within 5 m of
  INCOIS's (`pfzForMap.ts`), for drawing only. Of the warnings read again, only changed ones are written.
- **Nothing waits for ever** — the server gives each statement 60 s (`answerWithin`, `db/pool.ts`; not
  imports or migrations), because a dead connection once hung the shared read of the boundary lines
  for everybody. The chat opens as soon as its session exists and never waits for the map's lists.
- **Answers in stages** — `found` stream events (`TurnFinding`): place and day, zones,
  warnings; with `reading` they show in `FoundSoFar.tsx`. Facts only, always marked as not
  the full answer; "no warnings" is never said there. They stay if the answer fails.
- **An old trip while a new one is made** — the same coast, day and way round (`sameTrip`)
  stays faint as "Updating trip…" (`tripPending`); any other is cleared as soon as the
  server says which place and day the question is about.
- **Thread position** — a new answer starts at the top of a phone's thread and stays there
  while cards arrive, until a hand scrolls (`ChatPanel.tsx`).
- **What a source may say** — `SourceRef.note` and `reason` reach the user: no key,
  variable, address or exception in them (those go to the log). `AnswerSourcesView`
  says unread official warnings once; API error text is never shown.
- **Lightning** — `lightningNotLive` is said whenever lightning was asked about:
  there is an official-warning list and a storm forecast, never observed strikes.
- **`explain` intent** — "why has the catch declined": lists real observations
  and states plainly that it is not an attribution.
- **Where a trip starts** (`lib/tripPlace.ts`, effect in `page.tsx`) — picking
  another harbour, or a fix on another coast, clears the route, the chosen zone
  and the last answer's hold on the map; a boat under way keeps them. A route
  read back from the phone is a _saved trip_: named with its harbour, no zone
  number (numbers are given out afresh), drawn only once opened, dropped when
  the user is over 50 km from it. A refused GPS keeps the picked harbour and
  says so in the location dialog. "From X Port" means X even near the fix;
  an inland city (`INLAND_CITIES`) asks for a harbour, never a look-alike name.
  The way back to shore is always for now, whatever day was talked about.
- **One judgement of a trip** — `assessTrip` (`backend/src/services/tripAssessment.ts`,
  types and `zoneStanding` in shared `tripAssessment.ts`) decides once and travels as
  `metadata.trip`; the phone only adds the chosen zone and the route's standing
  (`currentTrip` in `lib/tripContext.ts`). Chat, badges, cards, route and Details all
  read it. Rules to keep: no component decides "recommended" for itself; a zone is
  recommended only when the whole trip is; an official bulletin that could not be read
  means no go-ahead. "Can I go" does not run the route agent: the phone plans the route.
- **One time for a trip** — `tripHour` (noon IST for a later day, null = now) is what
  the map layers are asked for (`at`), `tripDeparture` (05:00 IST, our assumption) what
  a route is planned for (`departAt`). A layer read for another hour is not drawn; it
  says so. Changing harbour or asking again aborts the older question on the phone and
  a late reply is dropped.
- **Who may answer for what** — `datasources/providers.ts` (declared), shared
  `providers.ts` (types), `providerService.ts` (`/dashboard/providers`). A new source needs
  an entry there. Nothing stands in for the coastal bulletin, a port warning or an
  official cyclone warning; `GDACS` stands in for a cyclone's position only.
- **IMD bulletins** — `bulletinStanding.ts`: `bulletinsRead` is true only for a _coastal_
  bulletin that names this coast and is in force when the trip starts. Warnings go only
  when certainly ended or certainly elsewhere. IMD does not say which clock its times are
  on: both are considered. `"NIL"` is no warning; a validity of `"12"` is hours.
- **Changing the language** — `handleLocaleChange` (`page.tsx`) changes words only: never a
  new session, never the messages, trip, map or a question on its way (it once made a new
  chat and the place looked at was lost). The language goes with each question
  (`SendMessageRequest.locale`) and is stored with the turn, after the ownership check.
- **A list asked about by name is answered by name** — port warnings, IMD's cyclone
  warnings, open sea, coastal bulletin, NDMA (`buildTalk`; `asksAboutPortWarnings`). GDACS
  saying "none" is worded as a backup. `officialPagesFor` gives the links under the answer.
  Every official link carries "check that the bulletin covers your departure time".
- **Provider status** — `ProviderStatus` and `ProviderVerification` (shared `providers.ts`),
  decided in `providerService.ts`. IMD's account feeds stay `samples_only` until one answers.
- **More cyclone reports** — IMD's outlook (`imdOutlook.ts`, WTIN20) and storm bulletin
  (`highSeas.ts`, WTIN01), JTWC (`jtwc.ts`) and NASA EONET (`eonet.ts`), read together by
  `moreStorms.ts` and merged by `services/cycloneIntelligence.ts`. Rules to keep: a file
  still on the server is not current, so its date is checked when it is used; a JTWC
  text without its month and year is refused; storms are never joined by name alone;
  wind keeps its own unit and averaging; NASA's copy of JTWC is not a confirmation;
  `supplementary` can add a storm, never say none; the outlook is never a harbour
  warning or a bulletin. The map popup (`Hazards.tsx`) draws no cone of our own. A
  storm's distance is the nearest point of its path, forecast included, and is worded so.
- **A whole sea** — `plan.seaBasin` ("low pressure in the Arabian Sea?", `both` for "which
  sea"): decided by `isSeaWide` (`graph.ts`) before any harbour is asked for. No position
  is used, only storms and the outlook are read, and a sea's name is never a place
  (`withoutSeaNames`). The harbour, trip and zones stay stored; the sea is `context.sea`.
  `metadata.region` frames the map and hides the trip's layers. NIL is "not shown up to
  <date>", never "no chance"; a dash is never NIL.
- **Source freshness** — `SourceRef.freshness` (`services/sourceFreshness.ts`): a file's
  own dates beside when we read it. A copy kept after a failed refresh is `kept` and used
  only until its own time is over. A parser's refusal is `Unreadable data:`, `malformed`.
- **JTWC** — `JTWC_ENABLED`: off in production unless set, because JTWC's terms could not
  be read first-hand. Off means not asked and not listed, never "no storm".
- **High-seas bulletin** — `highSeas.ts`: IMD's text via the US NWS file server. It can add
  a storm warning; it never clears anything and has a type of its own for that reason.
- **IMD changes its layouts** — the outlook's table comes row by row or column by column, and
  the open-sea bulletin some days without its time of issue (`tests/imdFormats.test.ts`, real
  files of both kinds). Rules to keep: a sea is read only with exactly seven known figures under
  seven periods in order, otherwise it is left out and called unread, never NIL; a missing issue
  time is `null`, never taken from the heading; the validity is the bulletin's own, never one
  sea area's. A new layout means a new real fixture beside the old ones.
- **Official bulletin links** — shared `officialLinks.ts`, from IMD's own list. Never work
  out an `id`: a wrong one silently shows another coast's bulletin. Not scraped.
- **One panel over the map** — `open` in `MapPanel.tsx`: layers, route, zones or none.
  Anything lying over the map carries `data-map-cover`, so the trip is fitted beside it.
- **Waiting** — forecast figures arrive first (`reading` stream event) with one progress
  line. They are figures only, never a verdict.
- **A tap must always show something** — a notice goes where it is seen on a
  phone (above the buttons), a tapped question stands in the chat by its own
  label, and "Ask next" (`lib/followUps.ts`) follows from what was asked and never offers what
  was just answered.
- **Voice** — browser Web Speech API (`lib/speech.ts`, `lib/listening.ts`).
  Feature-detect inside `useEffect`, never during render, or Next.js hydration
  mismatches. "Talk to SaagarDrishti" is the only microphone on the chat screen: the one in the
  message box was taken out because two confused people. `hooks/useVoiceInput.ts` (dictation) is not
  used by any screen now. Four rules the listening keeps, each one a bug that was shipped once:
  `continuous = true` (with `false` the recogniser stopped at the first breath,
  truncating any real sentence); read results from `event.resultIndex`, not
  from 0 (re-reading the whole list repeated words back into the box); never
  assume the chosen language is the one being heard — no browser ships a
  recogniser for all ten locales, so handle `language-not-supported` **and**
  check the returned script against `LOCALE_SCRIPTS`, because some browsers
  fall back silently; and always show which language it is listening in.
  Errors are returned as `UiKey`s, not sentences, so they reach the user in
  their own language.
- **Talking** ("Talk to SaagarDrishti") — `lib/voiceConversation.ts` (the one state), `lib/spokenText.ts`,
  `lib/voiceCommands.ts`, `VoicePanel.tsx`; `docs/ARCHITECTURE.md` ("Talking with the app"). Rules to keep:
  the microphone opens only from a tap and never while anything is read out; a spoken question goes through
  `handleSend` like a typed one, and only once every word of it is final; what is read out is the chat's own
  answer, no figure changed and no model asked; one voice at a time, by `SPEECH_PRIORITY`; an answer in one
  language is never read by a voice of another; a danger and to follow the warning are said every time, but a
  bulletin heard before is one sentence ("still stands, please follow it") and an ending heard before is "be
  careful, the rest is as before" (`SpokenMemory`), never the decision or anything new. `pickVoice` puts
  sounding human before the accent, and falls back to the device's own voice when an online one does not come.
  Sentences go to the voice together (`stretchesOf`); an answer a warning broke into is said again after it
  (`cut_off`), and warnings queue, never replace each other. Nothing said offline is sent later.
- **Report export** — `lib/report.ts`, built only from an answer's own metadata.
- **Language badge** — `languageBadge()` in `MessageBubble.tsx` names two
  languages ("हिन्दी + English") only when `metadata.partlyEnglish` says part of
  the answer had to stay in English. `metadata.locale` is only the language it
  was _meant_ for.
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
- **Brief and talk** — `responseAgent.ts` builds the whole English brief
  (`buildBrief`); `conversation.ts` says the short answer. The brief is what the
  Details view, the report and a model's facts come from, so nothing cut from
  the chat is lost. `SECTIONS_BY_INTENT` and `ALWAYS_KEEP` order the brief; the
  planner reads "fishing zone" as the `zone` intent, so that intent keeps `pfz`.
- **Planning a regional-language question** — `NATIVE_TOPIC_WORDS` in
  `planner.ts` carries the topic vocabularies in all nine Indic scripts.
  Without them `planWithRules` matched nothing in a Kannada question, fell to
  `general` and dispatched one weather agent, so "which is the nearest fishing
  zone" came back as a wind forecast. Entries are STEMS matched as substrings,
  because these languages attach case endings to the word itself; Malayalam
  also needs the chillu form ("മീൻ" as well as "മീന"). The Gemini planner
  usually gets this right — these rules are the fallback that has to hold when
  it is slow or unreachable, which is when a boat at sea most needs it.

- **Fisherman-first shell** — desktop is ~40% left column / ~60% map, the
  column switching between Ask, Community and Safety (`AppShell.tsx` tabs); on a
  phone the map comes first, the same three panels are a bottom sheet (folded,
  half, full; drag or tap the handle) and a bottom bar has Ask/Map/Community/
  Safety (`page.tsx`). Panels stay mounted while hidden. The header says the
  place in words (`locationLabel`, `LocationDialog.tsx`), never coordinates; a
  picked harbour is "Leaving from X" and never sets at-sea mode. `SeaStatus.tsx`
  is the one-line sea reading: "favourable" only when the answer's hazard
  reading is low, not incomplete, the feed was read in full, and the answer
  read the official bulletins too (`safety.officialWarnings` is `checked`); only warnings
  read for the user's own place (`alertsNear`) or named by the answer can make
  it "dangerous" or raise the red `SevereAlert` — the all-India feed alone
  never does, nor does it count in a badge. Quick actions in
  `ChatPanel.tsx` send fixed English questions the rule planner understands
  (Latin text is answered in the session locale); "Nearby fishermen" is
  answered by the Community Agent. `SafetyAlerts.tsx`
  keeps three states apart — loading, `unavailable` (feed unread: never shown
  as "no warnings") and none. Answers switch their own map layers on. The
  agent trace is not shown to fishermen (dashboard, or `?dev=1`). New shell
  strings live in `lib/i18nFisherman.ts` and, for the redesign, `lib/i18nRedesign.ts`
  (generated; all ten locales, checked by `tests/redesign.test.tsx`), both merged into `UI_KEYS`. Contract gaps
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
- **Coastal location registry** — `services/locationRegistry.ts` (files in `seeds/data`),
  `db/buildLocations.ts`, `db/importLocations.ts`, migration 016; `docs/COASTAL_LOCATION_REGISTRY.md`.
  Rules to keep: a record can be asked about, only one of `coastal_features` can be left from
  or sailed to; unknown eligibility stays null; OpenStreetMap data stays in its own file (ODbL);
  a wrong source record is corrected by its id; no village is called a fishing village without
  a source; "not on our list" is never "no harbour there". Measure to the real shore, never to
  the edge of the clipped map (97 inland villages once came in by it). A search sends no
  position; a tapped result goes as `context.placeId`. Distances to harbours are said to be in a
  straight line. "Leave from X" (`departureNamed`, `metadata.departure`) keeps the day and drops
  the old zones and route. "My harbour" is never a place only asked about. A commercial port
  is not suggested as a way back unless it is the user's own (`in_commercial`).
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
- **Limits and what a page may load** — `rateLimiter.ts`: a general limit by address, a tighter one for
  questions and routes, and password guesses counted by account too, because addresses are cheap to
  change. `contentRules` in `frontend/next.config.ts` lists every outside address (production only): a
  new map or script is blocked until it is added there.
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
- **Without internet** — `docs/ARCHITECTURE.md` ("Without internet"). The app: `public/sw.js`,
  `lib/offlineApp.ts` (production only). The trip: `lib/offlineTrip.ts`, `useOfflineTrip.ts`,
  `SavedTripCard.tsx`. The connection: `useConnection.ts`, `lib/reach.ts`. Questions:
  `lib/offlineChat.ts`. Wording: `lib/i18nOffline.ts`. Rules to keep: the worker never keeps
  anything of the API, sign-in, the simulation or a map picture (OpenStreetMap forbids offline
  tiles, EOX does not allow them); `navigator.onLine` alone never means "back", only an answer from
  our server; every saved reading keeps its own time and saving never makes it newer; a trip goes 24 h
  after its route was checked and belongs to one account; no go-ahead stands offline
  (`withoutConnection`), every "no" does; a lost signal never removes a warning, and unread is never
  "none"; a question asked offline is answered at once and never sent later; a route is never
  made up or swapped, only offered anew; nothing measured or written offline is sent on return;
  "opens offline" is said only once `keepAppReady` says every file is there. New offline wording may
  not say how the sea is. After changing the icon run `node scripts/build-offline-files.mjs`.
- **Understanding and execution** — a question becomes one or more
  `CAPABILITIES` (shared `planning.ts`), read by rules in shared `understanding/capabilities.ts`
  (the files of the same names in `backend/src/llm` only pass them on; the phone uses them offline);
  a model may add to them, never remove. New capability: add it there, in
  `CAPABILITY_AGENTS`, and in `SECTIONS_BY_CAPABILITY`. New tool: `TOOL_NAMES`,
  `TOOL_ARGS` and `TOOL_SPECS`. Models never write tool names, arguments or
  coordinates.
- **What kind of answer is wanted** — shared `understanding/questionReading.ts` reads WHEN, WHERE, HOW_LONG, WHY and
  the like apart from the topic, one small set of words per language, and `byKind` in
  `capabilities.ts` lets the kind decide: "when should I fish" is never a list of zones. Extend a
  word set; do not add a pattern for one sentence. A question the rules only guess at
  (`guessedCapabilities`) goes to the model, which may then replace the guess. Times:
  `timeExpressions.ts` (hours, ranges, "an hour later", "morning or evening" as `options`).
- **Times to go and to come back** — `agents/questionTalk.ts` compares forecast hours only, with the
  existing risk thresholds: "looks calmer", never "best" or "safe", and always that nothing is known
  of when fish bite. Hours of a journey come only from a checked sea route.
- **"Why?" and short replies** — the context stores what kind of answer was given (`answered`), the
  times compared and the question left open (`pending`). "Why?" explains that answer, judged
  again and never read back. A tapped harbour or "yes" answers `pending` and the first question goes on.
- **The way back** — with no position, or one on land, the answer asks whether they are at sea
  (`clarification.missing: 'position'`) and never plans a trip out or makes up a position.
- **An answer must hold what was asked** — `services/answerRelevance.ts` judges by which sentences
  were used, not their words, and adds one honest sentence for what is missing. No model, no retry.
- **Measuring understanding** — `backend/tests/semanticChat.test.ts` with `fixtures/questions.ts`
  (`SCORES_FILE=…` writes the scores). Label a question by what it means; never relabel to pass.
- **Place precedence** — a place named in the question beats GPS however near the phone is, in every
  language, unless it is the destination, the question is about the boat itself (route, return), or
  the user says they are there (`isTheirOwn` in `graph.ts`, `saysWhereTheyAre`: "am I near the border
  off Dhanushkodi?"). A picked harbour is its own town, never its neighbour. "My current location"
  (`saysMyPosition`) is never a place talked about before. A border is measured to, so in "the border
  near X" X is not a destination. With no usable position the answer asks; it never guesses.
- **Safety layer** — `safetyValidation.ts` runs before every data answer and its
  issues are fixed caveats. An empty alert list means "none" only when
  `alertFeedStatus()` says the feed was read. `findAlertsNear` drops an unplaced
  alert only when it names another state, and applies `limit` after that.
- **Grounding** — `llm/grounding.ts` rejects a model reply with a figure the
  facts lack or an all-clear. "Calm" is allowed only when the facts hold
  `buildTalk`'s calm-sea sentence, which needs both waves and wind read. A speed
  said in words ("മണിക്കൂറിൽ 17 km") counts as km/h (`PER_HOUR`). Feed and report
  text goes through `quoteExternal` before it can reach a brief. It cannot catch
  an invented _cause_, which is why "why has the catch fallen" never goes to a
  model.
- **Forecast times** — Open-Meteo hours are converted to real UTC instants on
  arrival. "Today" means from the current hour on (`windowFor`).
- **Zone numbering** — `rankPfz` lives in `packages/shared` so "zone 1" is the
  same zone in the text, on the cards and on the map. Rough water or an
  official warning at a zone stops it being recommended. Order: usable and
  checked first, then distance, then shared boats (next rule). There is no crowding
  _model_: a harbour-proximity "pressure" once made a farther zone "closest and quieter".
  `nearest` needs two usable zones with distances; `lowerWaves` a 0.2 m
  margin over every other read zone; `check` is `full`/`partial` (waves and
  wind read, warnings not)/`none`. All wording of a ranked zone on screen
  goes through `lib/spotText.ts` ("Zone 1 · 102 km"). Hours, there and back, and
  fuel are said only from a checked route's sea distance, never from a straight
  line; without a route the answer says none could be verified (`routeNone`).
- **Other boats and the order of zones** — `zoneActivity.ts` (shared) compares, `activityAroundZones`
  (`communityService.ts`, two queries for all zones, one box so the index is used) reads,
  `settleByBoats` in `rankPfz` orders. Rules to keep: the thresholds in `ZONE_ACTIVITY` are ours, never
  called official; boats settle the order only between zones alike in safety, within 5 km and with a sea
  no worse, and never touch `assessTrip`; compared only when boats are published near both zones, over the
  same circle, shared cells cancelling; a group under `minBoatsPerCell` must give exactly what nobody gives
  (figure, label and order); reports are never boats, a crowd report only stops "fewer"; boats now say nothing
  of a trip over 3 h ahead (`later`); unknown is never "quiet". A wish (`plan.prefer`, `zonePreference`) comes
  after safety. A follow-up keeps the numbers shown (`shownAs`, `keepsZoneNumbers`); only asking for zones
  again makes a new list. Wording: `llm/activityText.ts`, `lib/i18nActivity.ts`. The invented boats of
  `/simulation/zones` (`zoneSimulation.ts`) live only in the sandbox's temporary tables.
- **One trip, one place** — zones and the route in `chat_sessions.context` carry
  the place they were for (`zonesFrom`, `route.from`). Once the place of a question
  is known, `letGoOfOtherTrips` (`graph.ts`) drops those of another harbour or coast,
  and the phone's open route too; an old zone asked for by number is said to be
  another place's (`zonesElsewhere`), never put in the new list.
- **Which zones are in question** — settled before ranking: `withSeaDistance`
  (`services/seaReach.ts`) asks PostGIS for land in the straight line, and only then
  looks for a way around. `seaDistanceKm` is set only for a zone behind land (null = no
  way within reach); order and "nearest" go by `pfzWayKm`, the screen shows the
  straight distance. None in reach means none, never one of another coast. No
  harbour names or longitude rules in this.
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
- **Test databases** — `db/databaseTarget.ts`. A process with `NODE_ENV=test`, `DATABASE_TARGET=test`,
  `TEST_DATABASE_URL` or `EXPECT_DATABASE` never reads `backend/.env`, and gets no pool unless its URL is
  this computer's, port 5432, named `EXPECT_DATABASE` (with "test"), and equal to `DATABASE_URL`.
  Only the app's entry points read `.env` (`ENV_FILE_ENTRY_POINTS`). The sandbox demands a test database
  in every process. A benchmark or scratch script imports `db/requireTestDatabase` first. Four scratch
  runs once reached the hosted database through `.env`.
- **Route clearance (demonstration only)** — `TraceInput.clearanceM` keeps a margin from areas
  `no_route` closes (verified sources only; never approximate or sea-floor data). Only the
  simulation sets it (100/250/500 m, `SIMULATION_CLEARANCES`); real routes keep none, because
  no official margin is known. Checked in metres on the finished line, after smoothing,
  segment by segment; GPS error is never folded into it, but when it is as large as the margin the
  boat is never said to keep it (`gpsBeyondMargin`). Metres shown are rounded down (`shownMetres`). A route closer than the margin is
  not drawn.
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
- **Plain answers** — every answer is built by `agents/conversation.ts`
  (`buildTalk`) from whole sentences in `llm/talkText.ts` (ten locales), picked
  by capability: what was asked first, 30–80 words or so, only what changes the
  decision. A model words it only when the question is open, mixed or not
  covered (`rest`), and then only the middle: the verdict, warnings, `keep` lines
  and what could not be read are always ours. Rules to keep: "you can plan to
  go" only to "can I go", only when every feed was read (`everythingChecked`),
  no warning or thunderstorm is there, and at most wind or waves is moderate;
  never to "is it safe"; no zone or route for someone told to stay ashore; "on
  your map" only when something is drawn; unread is never "none"; write for a
  fisherman ("be careful"), not a report ("conditions are marginal"). A new
  sentence means all ten locales.
- **The thing asked first** — a wave, wind or rain question opens with that figure (`focus`
  in `buildTalk`), a trip with the decision (`notYet`, `prohibited`, "I can't say"). No
  provider names, issue times or a second date in the chat; those are in Details and
  Sources. "Can I go, and any warnings?" (`combined`): decision, then the sea there with
  what could not be checked and what to do, then the wider sea, then the zones, a paragraph
  each, because a phone first shows about five lines. GDACS's "none" is in the chat only when
  there is no IMD outlook. Length is a target (50–75 words): a hazard or a gap is never cut.
- **What a sea's system means for a harbour** — "how will that affect X?" (`asksEffectOn`)
  keeps the sea and the day talked about, says first that the effect is not known
  (`impactUnknown`), then the waves, wind and warnings at X. Never "no effect".
- **Language of an answer** — `detectLanguage`: asked for in words ("answer in Hindi"), else
  the language the question is plainly written in, script or Latin letters, else the menu's.
  `'menu'` is only that last default: it once outranked the question, so after any use of the
  menu "Chennai la fishing pogalama?" was answered in English.
- **Notice over the map** — `useMapReference` reads harbours, boundary lines and distances,
  each failure under its own name (`mapNotice` in `page.tsx`), with "Try again", a retry by
  itself, and gone for a layer that is off, another place or a successful read. Unread
  official warnings are said in Safety, never there.
- **One decision on screen** — order in an answer: whether to go, why, zone with
  distance and time in one sentence, what could not be checked. One badge per zone
  (`SpotLabels.tsx`); "nearest" and the like are plain text (`quiet`), never a badge.
  `SeaStatus` says the trip's decision instead of "take care", never instead of danger.
- **Whose warnings the Safety tab lists** — `about` in `SafetyAlerts.tsx`: the place asked about,
  else the user's own (`askedPoint` in `page.tsx`), and the heading names it. With neither, a
  prompt for a place and a list headed "All over India", what does not reach the coast folded
  away (`listActiveAlerts` marks it by the EEZ outline, not by names). Rules to keep: never an
  unlabelled national list; nothing dropped; an order to fishermen is never folded away; one
  headline issued for several states stays several notices, each with its own area, issuer, times
  and link; "none", "could not be read" and "no place yet" are three different screens.
- **Phone sheet** — three snaps in `SHEET_HEIGHT` (`AppShell.tsx`): folded, half,
  full. Typing opens it fully; an answer with a map brings it back to half unless
  it was pulled up by hand (`keptOpen`), and opens a folded one. How high "half" is follows the
  answer (`hooks/useSheetFit.ts`, 50 to 64% of the screen): at a fixed half, Tamil showed none of it.
- **Chat bubble** — scores, figures, providers and times are behind Details and
  Sources (`AnswerDetailsView.tsx`). The standing safety note is said once, by
  the message box, always in view; any other ⚠ line stays in the bubble.
- **Emergencies** — `readDanger` (shared `emergency.ts`) reads what is said by rules, on the phone and
  again on the server, before any planning or model: `active`, `suspected`, `hypothetical`, `past`,
  `denied`, `none`. It looks for what is happening (boat + water + coming in), not for sentences:
  extend a word list in all the languages, never add one sentence. `soundsLikeEmergency` (active or
  suspected) shows the rescue numbers in `EmergencyBanner.tsx` before anything is sent, and answers the
  turn without the graph or a model. `suspected` ("my boat is thinking" is Chrome's "sinking") shows the
  numbers first and then asks "is someone in danger right now?" (`clarification.missing: 'danger'`);
  yes is `active`, no closes the banner. `hypothetical` ("what if a boat sinks") gets advice, no banner,
  no claim. Read out are only the two numbers (`emergencySpoken`); the rest on "repeat". While the
  banner is up no zone, trip or harbour is offered. SOS in `VoicePanel.tsx` only shows the banner. Words
  not made out stay in view (`unsure`). Table of cases: `backend/tests/fixtures/emergencies.ts`; the
  wording is not checked by native speakers (`docs/VOICE_AUDIO_AUDIT.md`). No regex lookbehind there. Figures are
  read out only as "your phone shows", from a recent, close reading that is not on land and not of a
  picked harbour (`emergencyPlace`; with no server `lib/onLand.ts`, which leaves out only what is well
  inside the land, so that no boat is hidden); a land check that is slow counts as not known; another
  boat's position is never given as the phone's. A voice that does not come in 6 s is replaced by
  English. Nothing else is offered beside it.
- **Boundaries and geofencing** — `docs/GEOFENCING.md`, `docs/BOUNDARY_DATA_REGISTER.md`.
  Datasets in `db/boundarySources.ts`, import `npm run db:boundaries` (dry run, staged,
  rollback), one view in `db/boundaryTables.ts`. Rules to keep: lines (`maritime_lines`)
  give a distance, never a side; authority (`DataClass`) is separate from capability
  flags, all off by default, and none is on today beyond drawing and proximity; a
  crossing is only ever "may have" and needs a clean track (`services/track.ts`), never
  one fix; GPS error over the distance is "uncertain"; "not loaded" (Maldives) and
  "unresolved" (Pakistan, Sir Creek) are never safe and never get a line; sea-floor
  lines never divide the water; a protected area has no rule until a notification
  gives one; a way out across a mapped line gets no suggestion, a way home only a
  caution; `boundaryVersion` change marks a route outdated. Thresholds 10/5/2 km are
  demonstration values. The `/simulation` page and API are development only, write
  only into a rolled-back sandbox, and always show `SIMULATION_LABEL`. Never type in
  a treaty coordinate that is not in the source text.
- **Approximate areas** — an outline that is not official is only ever "may be": never
  inside, never passed through. A band (12/24/200 nm) gets no distance on its card.
  A safety alert is re-announced when it becomes crossed or uncertain (`materialKey`).
  "Protected/restricted fishing areas" are rules, not fishing zones to go to.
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
