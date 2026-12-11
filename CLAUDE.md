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
  real INCOIS advisory geometry. See `apps/api/src/agents/pfzAgent.ts`.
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

Monorepo (npm workspaces, Node ≥ 20.9).

```
packages/shared   # @saagardrishti/shared — TS types + constants shared by web & api
apps/api          # @saagardrishti/api — Express + TypeScript, PostgreSQL/PostGIS, agent orchestrator
apps/web          # @saagardrishti/web — Next.js 16 (App Router), React 19, Tailwind v4, Leaflet
docs/             # ARCHITECTURE.md, DATA_SOURCES.md
```

- **Web:** Next.js App Router, React 19, Tailwind CSS v4, `react-leaflet` v5 / Leaflet 1.9.
  Map must be client-only (`dynamic(() => import(...), { ssr: false })`) — Leaflet touches `window`.
- **API:** Express, Zod validation (`parseOrThrow`), PostGIS for all spatial work
  (land mask, zones, nearest-feature, geofence). LLM via Gemini (`apps/api/src/llm`).
- **Agents:** `weatherAgent`, `oceanDataAgent`, `pfzAgent`, `gisRiskAgent`, `routeAgent`,
  `responseAgent`, coordinated by `orchestrator/graph.ts` + `services/agentOrchestrator.ts`.
- **Shared contract:** API paths live once in `API_ROUTES` (`packages/shared/src/constants.ts`);
  the web client imports them. Never hard-code a path in the web app.

---

## 4. Commands

```bash
npm run dev            # shared (watch) + api + web together
npm run dev:web        # web only (localhost:3000)
npm run dev:api        # api only
npm run build          # build shared -> api -> web (in order)
npm run typecheck      # tsc --noEmit across workspaces
npm run test           # vitest in apps/api
npm run format         # prettier write

# Database (PostGIS)
npm run db:up          # docker compose up postgres
npm run db:migrate
npm run db:seed        # reference data (harbours, zones)
npm run db:seed:geo    # geospatial seed (land mask etc.)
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
- **Map layers** are declared in `apps/web/src/components/mapLayers.ts` (`MAP_LAYERS`, colours,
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
`apps/web/src/app/page.tsx`) — i.e. the agents decide what is relevant and the map
reflects the last answer. Static layers (harbours `features`, `zones`, baseline
`alerts`) are fetched directly on boot.

For a **Google-Maps-style interactive map** (click a PFZ → route to it) the web app
should also call the existing endpoints directly:

- `POST /api/v1/route/plan` — `{ origin, destination | destinationName, speedKmh? }` → `RoutePlan`
  (A* sea routing with land + restricted-area avoidance, per-leg wave risk, caveats).
- `GET /api/v1/geo/features/nearby`, `/geo/zones`, `/geo/geofence`.
- `GET /api/v1/marine/pfz`, `/marine/forecast`, `/marine/ocean`.
- `GET /api/v1/marine/field?lat&lon&radiusKm` — coarse grid of real sampled sea
  conditions (SST, surface current, wave height) for the map overlays.
- Chlorophyll overlay is a NASA GIBS satellite raster (a Leaflet tile layer in
  `MarineMap.tsx`, in its own pane so the dark-tile filter doesn't invert it) —
  frontend-only, no API. INCOIS's own chlorophyll dataset is a 2003–2006 archive.
- `ForecastChart.tsx` (Evidence tab) calls `/marine/forecast` directly for the
  answer's resolved point. Inline SVG — deliberately no chart library.

## 6a. Capabilities added for the problem statement

- **PFZ geofencing** — `pfzAgent` checks each advisory's own point via
  `zoneService.checkGeofence` and sets `PfzAdvisory.geofenceWarning`. Only flag
  the EEZ when a point is _outside_ it: `zoneService` measures distance to the
  whole polygon ring, whose landward side hugs the coast.
- **Regional survey** — `plan.surveyRegion` (rule-detected) makes
  `oceanDataAgent` call `sampleOceanField` instead of answering for one point.
- **Tide** — `datasources/tide.ts`, unset by default, always reports
  `unavailable` with its reason. Never fabricate a tide time or height.
- **Multi-turn** — `history` reaches the Gemini planner, and a short follow-up
  inherits the previous turn's place/timeframe (`looksLikeFollowUp`). Note
  `chatService` must read the thread _before_ inserting the current message.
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
  was _meant_ for: when the model is unreachable the deterministic writer emits
  English anyway, and the badge must say so rather than label English text
  "हिन्दी".
- **Native-script place names** — `SCRIPT_ALIASES` in `geoService.ts` maps
  native spellings to the Latin ones the gazetteer holds. Two traps, both
  covered by `tests/geo.test.ts`: the text normaliser must keep `\p{M}`
  (Indic vowel signs are combining marks, not letters — dropping them turns
  "मंगलोर" into "म ग ल र"), and Indian languages attach case endings to the
  name itself ("ಮಂಗಳೂರು" → "ಮಂಗಳೂರಿನಲ್ಲಿ"), so matching is stem-prefix, not
  whole-word. Add only spellings you are sure of: a wrong transliteration
  routes a boat to the wrong harbour.
- **UI translation** — `apps/web/src/lib/i18n.ts` holds every visible shell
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

Keep the chat-driven behaviour working; add interactivity alongside it.

---

## 7. Safety checklist before finishing a change

- [ ] `npm run typecheck` passes.
- [ ] `npm run test` passes (api).
- [ ] No fabricated marine data; computed/estimated values are labelled as such.
- [ ] Routes/go-no-go views still render `SAFETY_DISCLAIMER` and caveats.
- [ ] New API paths added to `API_ROUTES`; new map layers added to `mapLayers.ts`.
- [ ] `npm run format`.
