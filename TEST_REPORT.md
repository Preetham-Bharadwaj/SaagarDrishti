# SaagarDrishti — Functional Test Report

Manual end-to-end test of the running app (web `:3000` + API `:4000` + PostGIS).
Date: 2026-12-02. Tester location mocked to offshore Mangaluru (12.95, 74.60).

## ✅ Working

| Area                                                                                 | Result                             |
| ------------------------------------------------------------------------------------ | ---------------------------------- |
| App loads, "All services online", API+web `200`                                      | ✅                                 |
| Base map tiles (OSM, dark)                                                           | ✅                                 |
| Harbours (30), Boundaries (7)                                                        | ✅                                 |
| **PFZ fishing zones — LIVE from INCOIS** (72 advisories)                             | ✅                                 |
| "Use my location" / clear                                                            | ✅                                 |
| Zone ranking + distances + estimated-pressure meters                                 | ✅ (nearest = recommended)         |
| **Tap-to-route** (60 km · ETA 4.0 h · max wave 0.5 m · avoids land/restricted)       | ✅                                 |
| Safety disclaimer + grid caveat shown on route                                       | ✅                                 |
| **Calmest** toggle (recomputes; = shortest when seas calm)                           | ✅                                 |
| **Spread out → next zone** (rerouted to PFZ 2)                                       | ✅                                 |
| Clear route                                                                          | ✅                                 |
| Overlay: **Sea temp**                                                                | ✅                                 |
| Overlay: **Chlorophyll** (NASA GIBS VIIRS, attributed, true colour)                  | ✅                                 |
| Overlay: **Currents / Waves**                                                        | ✅ (verified earlier same session) |
| **Chat** — agents answer with hazard assessment, Answer/Evidence/Sources/Agents tabs | ✅                                 |
| Chat answer updates map layers                                                       | ✅                                 |
| **Dashboard** — activity, source health, agent runs, history                         | ✅                                 |

## ⚠️ Issues / degradations (mostly external; app degrades honestly)

1. **IMD API → HTTP 401 Unauthorized** (actionable)
   - All three IMD sources fail: `IMD Cyclone Warning`, `IMD Port Warning`,
     `IMD Sea Area & Coastal Bulletin` — dashboard shows `unavailable · HTTP 401`.
   - Endpoints: `api.imd.gov.in/api/v1/{cyclone_track,seabulletin,coastalbulletin,portwarning}`.
   - Effect: cyclone track always 0; no IMD marine bulletins; chat shows "partial data".
   - Likely cause: the IMD API needs an auth key/subscription that isn't configured
     (or the endpoints changed). **Needs investigation / a key.**

2. **Gemini → 503 "high demand"** (transient, external)
   - `gemini-flash-latest` returned 503 during the chat test; app correctly fell
     back to the rule-based answer path. Language rendering is degraded only while
     Google is throttling. Retry later; no code fix needed.

3. **Per-location "Sea Conditions" chlorophyll value → unavailable** (known)
   - That card reads a point value from INCOIS ERDDAP, which is unconfigured (its
     only chlorophyll dataset is a 2003–2006 archive). The map chlorophyll _overlay_
     works (separate NASA GIBS source). Expected, documented.

## 🟡 UX observations (not bugs)

1. After a chat answer, the map's "Fishing zones" count drops from the direct list
   (72) to the agent-chosen set (3). By design (`answerPfz` overrides `directPfz`),
   but can surprise — consider keeping the full list available or noting the filter.
2. Routing to far zones (e.g. PFZ 2 at ~147 km / 9.8 h) is within the 400 km planner
   cap but impractical for a day boat; no "multi-day / out of range for a small boat"
   hint. Minor.

---

# Debug results (2026-12-02)

### Bug 1 — IMD 401 → **fixed in code; needs credentials you must register for**

- Decoded the auth by probing IMD: it needs **two** headers together —
  `x-api-key: <key>` **and** `Authorization: Bearer <JWT>`.
  (Only `x-api-key` → `"Authorization header missing or invalid"`; adding
  `Authorization: Bearer <x>` → `"Invalid or expired JWT token"`.)
- Added `IMD_API_KEY` + `IMD_AUTH_TOKEN` env vars (`config/env.ts`) and made
  `imd.ts` send both headers on every call (`imdAuthHeaders()`). When unset,
  behaviour is unchanged (honest `unavailable`).
- **Blocker that's genuinely yours:** a key/JWT come from registering at
  https://api.imd.gov.in/public/register.php, which requires a **government email**
  (gov.in, nic.in, …) + email verification. I can't do that. Once you have them,
  set the two vars in `.env` and restart — cyclones/bulletins will light up.
- Success path not verifiable here without real credentials.

### Bug 2 — Gemini 503 → **resilience improved**

- It's external throttling ("high demand"), already handled by falling back to
  the deterministic answer. Raised the client's `maxRetries` 1 → 3 so transient
  503/429 spikes are backed-off and retried within the 20 s timeout before any
  fallback. No behaviour change when Gemini is genuinely down.

### Bug 3 — "Sea Conditions" chlorophyll → **not a real bug**

- The running app has **no** "Sea Conditions at your location" card (that was from
  the mockup). Nothing in the UI shows the null point-chlorophyll value, so there
  is nothing broken to fix. The map chlorophyll overlay (NASA GIBS) works.

All API typechecks pass and 65/65 tests pass after these changes.

---

# Re-test on 2026-12-03

Brought the full stack back up (PostGIS + API + web) and ran the pass again:
static checks, a full API endpoint sweep, a live browser-driven functional
pass, and specifically re-checked every item above.

## Confirmed still correct from the prior pass

- `npm run typecheck` clean across all 3 workspaces; `npm run test` — 65/65
  passing, throughout (before and after every fix below).
- Map, zone ranking + pressure meters, tap-to-route, **Calmest**, **Spread out
  → next zone**, **Clear**, all 4 overlays (Sea temp/Currents/Waves/
  Chlorophyll), dashboard — all still work exactly as before.
- **IMD is still honestly `unavailable`/401** on all three sources — confirmed
  unchanged, as expected: the code fix (dual-header auth) is correctly in
  place, but no real credentials exist yet (both env vars remain commented out
  in `.env`/`.env.example`). This requires the user to register at
  `api.imd.gov.in` with a government email; nothing further to debug in code.

## New bug found and fixed: NDMA SACHET — "Maximum nested tags exceeded"

Not in the original report. The dashboard showed `NDMA SACHET Disaster Alerts
(CAP) | cached | Maximum nested tags exceeded`. Investigated by fetching the
feed directly:

- **Root cause:** NDMA's `rss_india.xml` endpoint now serves an **HTML
  "friendly feed" page** instead of raw RSS/XML (confirmed independent of
  Accept/User-Agent headers — a change on NDMA's side). Its unclosed HTML tags
  (`<link>`, `<meta>`, `<br>`) defeated the strict XML parser's nesting guard.
  The real alert data was still there, in a consistent, 100%-matching
  `<dd><a href="…">HEADLINE</a></dd><dt><br><span class="comments">DATE</span>
  </dt>` block per alert.
- **Fix:** `sachet.ts` now tries the real RSS/XML parse first and falls back to
  reading those same HTML blocks with a regex when the XML shape isn't there —
  extracting the literal headline/link/date NDMA served, nothing invented.
- **Second bug found along the way:** the per-alert detail link
  (`FetchXMLFile?identifier=…`) never matched the code's `.xml`-suffix regex,
  so real CAP documents (with genuine severity data) were **never fetched** —
  every alert fell back to `severity: 'unknown'`, even before today's HTML
  change. Also fixed the content-sniff check, which required a bare `<alert`
  and didn't match the real, namespaced `<cap:alert>` root element.
- **Verified live:** forced a refresh (`POST /alerts/refresh`) →
  `{"fetched":12,"stored":12,"status":"ok"}`; dashboard now shows SACHET as
  `live`; alert severities now show real `severe`/`moderate`/`minor` values
  (50 alerts: 6 severe, 4 moderate, 1 minor, 39 unknown) instead of 100%
  unknown. Confirmed in the browser too — the alerts banner and a chat answer
  both now cite a real SACHET alert ("Very High Forest Fire Risk").
- Minor, not fixed (intentional, pre-existing design): the dashboard keeps a
  source's `lastError` text as permanent health history even after a later
  success — so a `live` row can still show an old error message alongside it.
  `status` itself is correct; this is a cosmetic nuance, not a bug.

## New bug found and fixed: Gemini latency — my own earlier fix was a regression

Testing the Dec 2 "Gemini `maxRetries` 1→3" fix under this retest exposed a
real problem: a single chat turn calls Gemini at **up to three sequential
pipeline stages** (`detect_language` → `plan_query` → `respond`, see
`orchestrator/graph.ts`), each independently bounded by `GEMINI_TIMEOUT_MS`.

- With `maxRetries: 3`, a slow/hanging Gemini failure (as opposed to a fast 503) made retries burn the **full** timeout themselves — confirmed in the
  log: `Gemini call timed out after 20000ms` (a generic timeout, not the
  specific 503 seen in the original test). Raising the timeout to compensate
  (tried 20s → 30s) made it worse: a real end-to-end request took **60+
  seconds** and was cut off by a 60s client timeout with no response yet —
  compounding across 3 sequential stages toward a 60–90s worst case.
- **Fix:** reverted both changes — `maxRetries` back to `1`, `GEMINI_TIMEOUT_MS`
  back to `20000`, with a comment in `gemini.ts` explaining why (the sequential
  multi-stage pipeline is the reason retries don't pay off here; failing fast
  once per stage is the better user experience when Gemini is genuinely down).
- **Verified:** a timed end-to-end chat request completed in **19s** (HTTP
  201, full 2000+ character answer) after the revert, down from 60+s/timeout
  before it. A second request in the live browser answered in well under 10s
  with a full, correct, multi-factor safety assessment.

## Observed, not fixed (no functional impact)

- On every `npm run dev` cold start, the API log shows `INFO: … listening on
http://0.0.0.0:4000` immediately followed by `FATAL: Port is already in use`
  for the same port, every single time — even confirmed immediately after
  verifying the port was free. Checked `server.ts`: it calls `.listen()`
  exactly once and handles the `error` event correctly; this is dev-tooling
  noise from `tsx watch` (not present in a production build), and the API has
  served every request correctly in every test run regardless. Flagging it
  honestly since it looks alarming in logs, but there is nothing to fix in the
  app's own code.

## Result

`npm run typecheck` and `npm run test` (65/65) pass after all the changes
above. Full live pass (map, routing, overlays, chat, dashboard) confirmed
working end-to-end with the fixes in place.

---

# UI cleanup + "ask by place name, auto-route" feature (2026-12-03, later)

User report: UI too cluttered, and asking something like _"Can I go fishing
tomorrow morning in Mangalore?"_ should auto-resolve the place, then show the
direction to the best PFZ with the safest route on the map — like Google Maps
— without requiring GPS. Testing the live app confirmed neither worked.

## Root causes found and fixed

1. **Place-name resolution only matched a feature's FIRST word.**
   `resolvePlaceInText` (`geoService.ts`) compared the user's text against only
   `split_part(f.name, ' ', 1)`. The only Karnataka port is **"New Mangalore
   Port"** — first word "New" — so "Mangalore"/"Mangaluru" could never match,
   regardless of the existing alias table. Rewritten to score every
   significant word in a feature's name (punctuation-aware, generic
   port-type words like "port"/"harbour"/"new"/"old" excluded), done in code
   against the 30-row feature list rather than fragile SQL tokenising names
   like "V.O. Chidambaranar" or "Deendayal Port (Kandla)".
2. **The resolved location never reached the frontend.** Even when
   `resolveLocationNode` resolved a place, `agentOrchestrator.ts` built the
   map-layer payload from `input.location` (the raw GPS the client sent — null
   here) instead of `result.location` (the graph's final, resolved value). Now
   uses `result.location ?? input.location`, so `layers.focus` correctly
   carries the resolved point.
3. **No route was ever drawn for a "can I go fishing" question.** The
   `fishing` intent added `pfz_agent`/`ocean_data_agent`/`weather_agent` but
   never `route_agent` — and `route_agent` itself only knows how to route to a
   named harbour or "nearest shelter," never to a PFZ. Rather than duplicate
   the (frontend-only, by design — see DESIGN.md §3.4) honest ranking logic on
   the backend, the **web app now auto-routes**: whenever a new chat answer
   carries a resolved `focus` and non-empty `pfz` findings, it ranks them with
   the existing `rankPfz()` and calls `/route/plan` to the top pick — exactly
   what a manual tap does, just triggered by the question itself.
4. Manual tap-to-route, "Spread out," and "Calmest" were updated to use the
   same effective origin (GPS if present, else the chat-resolved point), so
   they keep working once a place-only answer has set the context.

## Verified live

Asked _"Can I go fishing tomorrow morning in Mangalore?"_ with no GPS granted:

- Answer correctly opens **"At New Mangalore Port, Karnataka: Overall hazard:
  HIGH…"** with real wave/wind/visibility figures, real EEZ-boundary distance,
  and real PFZ distances (64.2 / 143.0 / 178.9 km) — previously all
  "distance unknown".
- Map **auto-drew a route**: 69 km, ETA 4.6 h, calm seas, avoiding land/
  restricted areas, to **★ PFZ 1 (Recommended, 64 km)** — with "Spread out" and
  "Calmest" available exactly as for a manual tap.
- An amber dashed marker (visually distinct from the cyan real-GPS marker)
  shows the assumed position, honestly labelled "not a GPS fix" — never
  conflated with an actual position reading.
- Granting real GPS afterward, and using "Spread out," both still work
  correctly (no regression from reusing the same effective-origin plumbing).

## UI decluttering

- **Alerts banner**: now starts collapsed to one line regardless of severity
  (previously any severe/extreme alert forced the full list open); the
  expanded list groups identical headlines (NDMA/SACHET issues the same
  sentence once per affected state) into one line with an issuer count,
  instead of repeating the same sentence many times.
- **Fishing-zones/route panel**: now starts collapsed to a one-line summary
  (previously always expanded, covering much of the map on first load with
  3+ full zone cards before the user had done anything); auto-expands the
  moment a route is actually planned, manually or automatically.
- **Map zone chips**: no longer scattered nationwide with no relevance when
  there is no location at all — only rendered once at least one zone has a
  real computed distance. The raw INCOIS advisory-line layer (the actual
  published geometry, toggled via "Fishing zones") is unaffected.

`npm run typecheck` (all 3 workspaces) and `npm run test` (65/65) pass after
every change in this section; `npm run format` applied.

---

# Problem-statement gap closure (2026-12-07)

Audited the app against the pasted problem statement, then built what was
genuinely missing. Everything below uses real data or says plainly that it has
none — nothing was invented to make a feature look complete.

## 1. "Which fishing zones should be avoided due to geofencing?"

`pfzAgent.ts` never checked a PFZ's own location — geofencing only ever looked
at the _user's_ position. Now every reported advisory's point is run through
the same `zoneService.checkGeofence`, and a zone inside a restricted area or
marine protected area, near an international boundary, or outside the EEZ is
flagged. Surfaced as `PfzAdvisory.geofenceWarning`, an `AVOID — …` line in the
answer, a red ⚠ chip on the map, an "Avoid — geofenced" badge in the zone
list, and a hard rank penalty so a flagged zone is never the recommendation.

**Caught during live testing:** the first version flagged _every_ inshore
zone, because `zoneService` measures distance to the EEZ polygon's whole ring
— whose landward side hugs the coast — so a zone 57 km offshore read as "9 km
inside the outer limit". Narrowed to flag the EEZ only when a point is
genuinely _outside_ it. Re-tested: 0 of 3 ordinary zones flagged, correctly.

## 2. "Which regions show high chlorophyll and favourable SST?"

A real multi-point sampler (`oceanFieldService.sampleOceanField`) already
existed for the map overlays but was never reachable from chat. Added a
rule-detected `surveyRegion` flag to the planner (a plural scope word plus an
ocean-data word), and `oceanDataAgent` now samples a grid and reports the most
favourable _real sampled points_ by distance and bearing. Verified live:

> 71 km to the SE: 29.8 °C, 0.4 m waves · 50 km to the N: 29.7 °C, 0.4 m waves

Chlorophyll is stated as **not** regionally surveyable rather than quietly
omitted — no verified source supports a regional scan.

## 3. Tide — honestly unavailable, not silently dropped

The PS asks for "tide, weather and sea conditions"; tide appeared nowhere in
the codebase except the router's own disclaimer. No free, India-wide, verified
tide API exists (NOAA is US-only; Stormglass/WorldTides are key-gated and
unverified here), so rather than guess, there is now a real `TideReading` type,
a `datasources/tide.ts` adapter and `TIDE_API_BASE`/`TIDE_API_KEY` — unset by
default, exactly the INCOIS pattern. Every ocean answer now says:

> Tide: not available — No verified tide data source is configured…

Documented in `docs/DATA_SOURCES.md` with what to wire if a source is verified.

## 4. Multi-turn conversation

`history` was loaded from the DB and threaded through state into every agent —
and read by nothing. Now the Gemini planner receives recent turns, and a
rule-based path lets a short follow-up inherit the previous turn's place and
timeframe.

**Caught during live testing:** the first version still didn't work, because
`chatService` queried the thread _after_ inserting the current message — so a
follow-up looked back at its own text. Moved the read before the insert.
Re-tested: "Is it safe to go fishing tomorrow in Mangalore?" → "and what about
there?" now correctly resolves to New Mangalore Port.

## 5. Charts

No chart existed anywhere ("chart" in the codebase meant the nautical map).
Added `ForecastChart.tsx` — an inline SVG line chart of wave height and wind
speed over the forecast window, in the Evidence tab, fetching the existing
`/marine/forecast` endpoint. No chart library added. Gaps in the data are gaps
in the line, never interpolated.

## 6. Reporting

The PS names "reporting" as an agent role; nothing could be exported. Added
`lib/report.ts` + a **Download report** action on every answer, building a
Markdown document from that answer's own content, risk factors, route,
evidence, sources and agent trace. No new dependency, no server round-trip,
and nothing in the report that isn't already in the answer.

## 7. Voice — a documented feature that didn't exist

`CLAUDE.md` and `DESIGN.md` both claimed the platform was "voice-capable";
there was no speech code at all. Implemented with the browser's own Web Speech
API: a mic button that fills the input (the user still reviews and sends — a
misheard question is never sent on its own), and a **Listen** action that
reads an answer aloud in the locale it was rendered in. Both feature-detected
and hidden where unsupported. No API key, no cost, no dependency.

**Caught during live testing:** feature-detecting inline caused a React
hydration mismatch (server has no `window`). Moved both checks into
`useEffect` so server and client first render agree. Console is clean.

## 8. "Why has fish productivity declined?"

There was no causal/trend intent at all. Added an `explain` intent (ordered
first, so "why has the catch declined" isn't read as a plain fishing
question), which pulls in every data agent and adds a "What can be observed"
section built only from real findings — SST, chlorophyll availability, nearest
advisory recency, today's conditions — followed by an explicit caveat:

> These are observations, not a cause. SaagarDrishti holds current readings,
> not a historical baseline for this ground… attributing a decline needs CMFRI
> or state fisheries data this platform does not have.

This is the honest answer to that question. Fabricating a confident cause
would have been the same failure as inventing a wave height, only harder to
catch.

## 9. Per-message language badge

The header already carried a global "EN only" chip, but nothing said what
language _one particular answer_ was in. That matters because `locale` records
the language an answer was **meant** to be in — when no model is available to
render it, the deterministic writer emits English regardless. A badge reading
"हिन्दी" over English text would be the UI telling a small lie about what the
reader is looking at.

`languageBadge()` in `MessageBubble.tsx` therefore reports the language the
text is **actually** in:

| Case                                | Badge                        |
| ----------------------------------- | ---------------------------- |
| English answer                      | _none_ — nothing to disclose |
| Regional locale, rendered           | `हिन्दी`                      |
| Language detected from the question | `हिन्दी · detected`           |
| Regional locale, no model available | `English — not Hindi` amber  |

The warning variant's tooltip names the fallback reason, carries `lang="en"`
so a screen reader doesn't read English with a Hindi voice, and the **Listen**
button speaks `en` in that case for the same reason.

All four branches verified live:

- An ordinary English answer rendered no badge at all.
- With हिन्दी selected and a working model, `हिन्दी` / `lang="hi"` over text
  that was genuinely Hindi.
- A question typed in Devanagari with the selector left on English produced
  `हिन्दी · detected` — script detection overriding the session locale.
- With no model reachable, the amber `English — not Hindi`, its tooltip
  carrying the real upstream error.

**Model note:** the fallback path was first exercised by accident. The
configured `gemini-flash-latest` returned 503 "high demand" twice in a row,
then `gemini-2.5-flash` returned 404 "no longer available to new users" —
Google has retired it for new keys and names `gemini-3.5-flash-lite` as the
replacement. `.env` is now pinned to that; `.env.example` and the `env.ts`
default still carry the `-latest` alias deliberately, so a fresh checkout
tracks whatever Google currently serves. This is exactly the failure
`npm run models:list` exists to diagnose, and the badge surfaced the real
error text rather than silently answering in the wrong language.

## 10. Place names in the user's own script

Found while verifying item 9: a question asked entirely in Hindi was answered
in Hindi but about nowhere in particular — it asked for a position instead of
resolving Mangalore. Two separate causes, both now fixed in `geoService.ts`:

1. **The normaliser was shredding the question.** It kept only `\p{L}` and
   `\p{N}`, and Indic vowel signs and anusvara are **combining marks**
   (`\p{M}`), not letters. "मंगलोर" was reduced to "म ग ल र" before matching
   began, so no non-Latin question could ever match anything.
2. **No native spellings existed to match against.** The gazetteer holds Latin
   names only. `SCRIPT_ALIASES` now maps native spellings in all nine seeded
   coastal scripts to the Latin word the resolver already understands, and
   chains into the existing `PLACE_ALIASES` ("ಗೋವಾ" → "goa" → "mormugao").

The harder half was inflection. Indian languages attach case endings to the
place name itself — Kannada "ಮಂಗಳೂರು" becomes "ಮಂಗಳೂರಿನಲ್ಲಿ" ("in Mangaluru"),
Tamil "சென்னை" becomes "சென்னையில்" — and the ending **replaces** the final
vowel sign, so whole-word comparison never matches. Matching is therefore
stem-prefix: drop the alias's trailing combining marks and test whether a word
in the question starts with what is left. An alias stemming to three
characters or fewer must appear in full instead, because Hindi "पुरी" stems to
"पुर", which begins a great many unrelated words.

`matchPlaceInText` was split out as a pure function so these rules are tested
directly against fixtures rather than needing a database. Five new cases cover
Devanagari, inflected Kannada, inflected Tamil, a Malayalam state name, the
short-alias guard (`पुरुष` must not resolve to Puri) and unchanged Latin
behaviour.

Verified live: "क्या कल सुबह मंगलोर के पास मछली पकड़ना सुरक्षित है?" now
resolves New Mangalore Port, and the inflected Kannada
"ಮಂಗಳೂರಿನಲ್ಲಿ ಮೀನು ಹಿಡಿಯಲು ಸುರಕ್ಷಿತವೇ?" resolved the same harbour _and_ was
answered in Kannada under a `ಕನ್ನಡ · detected` badge — a fisherman can now ask
in their own language and be answered about their own harbour.

Only spellings worth trusting are listed. A guessed transliteration that
resolves to the wrong harbour is worse than asking for a position, so
uncertain variants were left out rather than invented.

## 11. The prompt was invisible while the answer was composing

A question was sent, the loading dots appeared, and the question itself was
nowhere on screen — a fisherman at sea could not tell whether it had gone.
The cause was not contrast: `handleSend` waited for the POST to return both
the stored user message and the answer before putting anything in the list, so
for the five to twenty seconds the agents take, the question did not exist in
the UI.

Fixed by echoing the question optimistically under a `pending-` id, then
replacing it with the two server messages on success. On failure the echo is
removed and the text is put back in the box (`failedDraft` → `restoreDraft`),
so a question is never silently lost. `ChatPanel` now scrolls the newest
`[data-role="user"]` bubble to the _top_ rather than the bottom, so the
question stays visible while the long answer grows beneath it.

## 12. Answers were far too long to read at sea

"Where is the nearest fishing zone?" came back with the hazard rating, the
wave and wind forecast, the official warnings, the zones, the sea-surface
temperature, the tide, the maritime boundary and three caveats — about 1,500
characters, every word of it correct and almost none of it asked for.

Four separate causes, fixed in order:

1. **No scoping.** `buildBrief` emitted every section it had data for.
   `SECTIONS_BY_INTENT` now decides which sections are _said_ per intent.
   `ALWAYS_KEEP` pins official warnings and boundary crossings whatever was
   asked, because withholding either to save space is the wrong direction of
   error, and the hazard verdict is the headline rather than a section — so
   scoping cannot hide it. Everything dropped is still in the Evidence tab, on
   the map and in the downloadable report.
2. **The `zone` intent dropped the zones.** The planner reads "fishing zone"
   as `zone` (maritime boundaries), so the first version of the table answered
   the question without the advisories in it. `zone` now keeps `pfz` as well —
   caught only by asking the live app, not by the tests.
3. **Irrelevant alerts.** `findAlertsNear` includes alerts with no geometry for
   every position, which handed a boat off Mangalore a "Very High Forest Fire
   Risk" warning for Himachal Pradesh — and, worse, counted it as a hazard
   factor that pushed the rating to HIGH on its own. `keepAlertsThatApplyHere`
   drops an alert that names states none of which is the user's; one that names
   no area at all is kept, because that is what a national bulletin looks like.
   The rating for Mangalore correctly fell to MODERATE.
4. **Bracket clutter.** The rewrite prompt said to put the English in brackets
   after a term with no common local word, and the model applied it to nearly
   everything: "ದೋಣಿಗಳು [craft]", "ನಕ್ಷೆ [map]", "ಬಂದರು ಅಧಿಕಾರಿ [harbour
   authority]". The rule now names the abbreviations to keep in Latin (INCOIS,
   IMD, EEZ, NNW, km, nm, °C — the ones printed on the bulletins themselves)
   and caps its own brackets at two per reply.

Measured live, same question, Kannada interface: 1,461 → 1,332 characters
including the three mandatory caveats and the tab chrome; the answer body
itself fell from roughly 1,100 to 640 characters, and the bracket count from
nine to zero. The map still updated, the route still planned, and the safety
disclaimer still rendered in the muted caveat footnote.

Also trimmed in passing: zone and alert lists capped at two with the remainder
pointed at the map, alerts de-duplicated by issuer+headline, risk factors
stripped of their threshold arithmetic (now Evidence-only) and of sentences a
section above already printed, the tide line shortened, and the assumed place
no longer listed as its own "nearby harbour" at 0.0 km.

## 13. Changing the language left the interface in English

Selecting Kannada translated the _answer_ and nothing else: the header, the
suggestions, the placeholder, the tabs, the layer chips and the map panel all
stayed English. `apps/web/src/lib/i18n.ts` now holds every visible shell
string behind a key, with English as the per-key fallback, and ten locales
filled in. Verified by screenshot with Kannada selected: tagline, heading,
"ನನ್ನ ಸ್ಥಳ ಬಳಸಿ", the empty-state hint, all three suggestions, the
placeholder, the send hint, "ಕರಾವಳಿ ನಕ್ಷೆ", the reference-point count, all ten
layer chips and "ಡ್ಯಾಶ್‌ಬೋರ್ಡ್" render in Kannada.

A second pass covered what the first missed: the alert strip, the service
status badge, the sign-in/sign-out menu and the whole route panel, including
the PFZ ranking's own reason lines and its crowd-pressure labels. Strings that
carry a figure or a name use `{n}`/`{d}`/`{name}` placeholders rather than
being assembled from fragments in JSX, because Kannada and Tamil put the
figure where English does not.

The route panel's mandatory safety disclaimer is matched against
`SAFETY_DISCLAIMER` by identity and swapped for the translated text — it is
the one string a fisherman must be able to read, and leaving it in English
under a Kannada interface defeated the point of showing it.

Deliberately left in English: `StatusBadge`'s diagnostic detail
("PostGIS 3.4.3"), the agency names in an alert's issuer line, the per-route
generated caveats ("Planned on a 90x74 grid...", "Avoids: land and restricted
areas (3118 grid cells excluded)") which the API words itself, and
`pfzRanking`'s English `why`/`label` fields, which the exported report uses.

## 14. A regional-language question was planned as if it said nothing

Asking in Kannada — "ಮಂಗಳೂರಿನ ಹತ್ತಿರದ ಮೀನುಗಾರಿಕೆ ವಲಯ ಯಾವುದು?", which is the
same "nearest fishing zone" question — came back as a wind-and-wave forecast
with no advisory in it at all. Only the Weather Agent had run.

`planWithRules` matched English keywords against the question verbatim, so a
question in any Indic script matched nothing, fell to the `general` intent and
dispatched a single weather agent. The Gemini planner usually covers this, but
it is the rule planner that has to hold when the model is slow or unreachable
— and a fisherman at sea is exactly the person most likely to meet that case.

`NATIVE_TOPIC_WORDS` adds the fishing, weather, risk, route, ocean and alert
vocabularies in all nine Indic scripts. Entries are stems matched as
substrings, because these languages attach case endings to the word itself.
One trap found by the tests: Malayalam writes a word-final "n" as the chillu
ൻ, so the stem "മീന" does not appear in "മീൻപിടി" (fishing) and the chillu
form has to be listed separately.

Eight new cases cover the fishing and safety intents in Kannada, Hindi, Tamil,
Malayalam, Bengali and Telugu, plus one asserting English behaviour is
unchanged. Verified live: the same Kannada question now runs the PFZ, ocean,
weather, risk and route agents, answers with the two nearest advisories and
their distances, and plans and draws the 69 km route on the map.

## 15. Voice input in a regional language

Four separate faults, all of them visible the moment the mic is used in
anything but a short English phrase.

1. **Sentences were cut off.** `continuous = false` means the recogniser stops
   at the first pause, so anything longer than a few words was truncated
   mid-question. Now `continuous = true`, with the session reopened when the
   browser ends it on its own (Chrome does this after a stretch of quiet) and
   `wantsListeningRef` telling "the browser gave up" apart from "the user
   tapped stop". A dictation ends on its own after 6 s of silence or 90 s
   overall, because someone holding a phone in one hand at sea will not
   reliably tap stop, and a mic left open is both a privacy and a battery
   problem.

2. **Words were repeated.** `onresult` re-read the whole results list every
   time it fired and replaced the textbox with it. Now finalised segments
   accumulate in a ref and only results from `event.resultIndex` onward are
   read, so an interim phrase is revised in place rather than appended to
   itself. Dictation also _appends_ to what is already typed instead of
   wiping it — tapping the mic no longer destroys a half-typed question.

3. **An unsupported language showed a raw error code.** No browser ships a
   recogniser for all ten locales (Chrome has none for Odia). Two paths now
   cover it: `language-not-supported` reopens the session in `en-IN` once and
   says plainly that it is listening in English and the user can still type in
   their own language; and because some browsers fall back _silently_ instead
   of reporting anything, the finalised text is checked against the script the
   locale is written in (`LOCALE_SCRIPTS`) — Kannada words coming back with no
   Kannada letter in them did not go through a Kannada recogniser, and the
   user is told to check the text before sending. The other codes
   (`not-allowed`, `no-speech`, `audio-capture`, `network`) each get a plain
   sentence; `aborted` is a deliberate stop and is not treated as a failure.
   Every message is returned as a `UiKey` and rendered through the
   translation table, so it appears in the user's own language.

4. **Nothing said which language the mic was listening in.** A teal bar now
   reads "Listening in ..." with the endonym, and it changes to "English" if
   the fallback above kicks in.

Verified in the browser against a stubbed recogniser, which is the only way to
drive these paths without speaking into the machine. With Kannada selected and
"ನಾಳೆ" already typed, synthetic results produced:

| event                                  | textbox                              |
| -------------------------------------- | ------------------------------------ |
| interim "ಮಂಗಳೂರಿನ"                      | ನಾಳೆ ಮಂಗಳೂರಿನ                          |
| interim "ಮಂಗಳೂರಿನ ಹತ್ತಿರ"                 | ನಾಳೆ ಮಂಗಳೂರಿನ ಹತ್ತಿರ                     |
| final "ಮಂಗಳೂರಿನ ಹತ್ತಿರ"                   | ನಾಳೆ ಮಂಗಳೂರಿನ ಹತ್ತಿರ                     |
| interim "ಮೀನುಗಾರಿಕೆ ವಲಯ" (after a pause) | ನಾಳೆ ಮಂಗಳೂರಿನ ಹತ್ತಿರ ಮೀನುಗಾರಿಕೆ ವಲಯ        |
| final "ಮೀನುಗಾರಿಕೆ ವಲಯ ಯಾವುದು"            | ನಾಳೆ ಮಂಗಳೂರಿನ ಹತ್ತಿರ ಮೀನುಗಾರಿಕೆ ವಲಯ ಯಾವುದು |

No repetition, the typed word kept, and the second phrase continued the
sentence across the pause — the old code would have lost the typed text and
run the two phrases together without a space.

Also confirmed: `lang` was `kn-IN` with `continuous`/`interimResults` true and
the badge reading "ಕನ್ನಡ ಭಾಷೆಯಲ್ಲಿ ಕೇಳುತ್ತಿದೆ"; a browser-initiated `onend`
reopened the session (start count 1 to 2) while a user tap ended it, both
keeping the text; listening was still live at 3 s of silence and had stopped
by 7 s; a Latin-only final result raised the script warning in Kannada; and
`language-not-supported` reopened at `en-IN` with the badge switching to
"English ಭಾಷೆಯಲ್ಲಿ ಕೇಳುತ್ತಿದೆ".

With the real recogniser back in place and the interface in Tamil, tapping the
mic in a browser that blocks microphone capture produced
"மைக் அனுமதி மறுக்கப்பட்டது. பேசிக் கேட்க உலாவியில் அனுமதி அளியுங்கள்." —
the unstubbed path, the right error branch, and the message in the user's own
language.

Not verified: actual speech capture, and therefore how well each language is
recognised in practice. The test browser blocks the microphone, and recogniser
quality is the browser's, not this app's. What is verified is that every path
around it behaves correctly and says what it is doing.

Nine new translation keys across all ten locales carry these messages.

## 16. The map is now light

The map was a dark basemap made by inverting OpenStreetMap's own light tiles
(`invert(1) hue-rotate(180deg) ...`), so it matched the shell but read as a
photographic negative: roads glowed, labels were white-on-black, and the sea
was indistinguishable from unlit land. It is now a genuinely light map, and
only the map — the rest of the app is untouched.

- **The basemap is washed, not inverted.** `.map-light-tiles .leaflet-tile-pane`
  applies `saturate(0.85) brightness(1.07) contrast(0.88)`: labels and road
  fills recede, the map reads as a pale surround for the data drawn on it. A
  provider whose tiles are already quiet sets `NEXT_PUBLIC_MAP_TILE_PREWASHED`
  and gets no filter at all.
- **Saturation is the whole balance.** A CSS filter cannot pick out water, so
  saturation is shared between the land's greens and the sea's blue. The first
  attempt (0.42) made a handsome quiet map on which the Arabian Sea was the
  same grey as Karnataka — on a map for fishermen, the one line that must
  never be ambiguous is the coast. Checked at 0.42, 0.7, 0.85 and 1.05 in the
  browser; 0.85 is the point where the land is quiet and the sea is still
  plainly sea.
- **Everything drawn on the map was re-pitched** for a pale background:
  `MAP_INK`, `MAP_ZONE_COLORS` and `MAP_ALERT_COLORS` in `MarineMap.tsx` hold
  the darker step of each hue the shell uses. `MAP_LAYERS` is deliberately
  left alone — the legend chips sit on navy and still need the bright values.
  The route gained a white casing, the way a road is drawn; alert and harbour
  markers gained white rings; the current arrow's black halo became white.
- **Map furniture follows the map, not the shell**: white popups, tooltips,
  zoom bar, attribution and PFZ chips. Each rule is scoped under
  `.map-light-tiles`, because `leaflet.css` is imported from `MarineMap.tsx`
  and therefore lands _after_ `globals.css` — an unscoped `.leaflet-container`
  rule loses the tie, which is exactly what happened: the container background
  read back as Leaflet's own `#ddd` until the selector out-ranked it. It now
  reads `rgb(207, 228, 239)`, so the gaps while tiles load are sea-coloured
  rather than grey.
- **The chlorophyll raster is untouched.** It lives in its own pane above the
  base tiles; `getComputedStyle` on that pane reports `filter: none`, so a
  NASA ocean-colour product is never recoloured by our styling. The honesty
  rule applies to colour too.

Verified live: the coastline reads at a glance from Gujarat to Kanniyakumari;
a planned Malpe → PFZ route draws teal over white against pale sea and land
alike; the white "Z 1 · 17 km" chip and the ringed position dot are legible;
the EEZ boundary, the alert markers and the green PFZ lines all stand off the
basemap. The dark floating panels (shortlist, route badge, layer chips) were
left as they are and read well over the light map.

## 17. The chart panel's own chrome

Three things above the map, none of which earned its place.

- **"Coastal chart" is gone.** A title that named the obvious — the map fills
  the panel — above a count ("30 reference points") that repeated the Harbours
  chip two lines below it. Both removed; the layer bar is the only chrome the
  chart needs.
- **The layer bar is one row, not two.** Ten chips wrapped onto a second line
  on every laptop width, and the bar grew and shrank as counts changed, nudging
  the map down mid-read. It now scrolls sideways — wheel, trackpad, touch or
  keyboard — with a fade at whichever end still has chips past it, so the last
  layers are not silently invisible. The row hides its scrollbar through a
  `.no-scrollbar` rule in `globals.css` rather than a Tailwind utility: the
  `* { scrollbar-width: thin }` rule is unlayered, and unlayered CSS beats
  anything in Tailwind's `utilities` layer whatever its specificity, so the
  utility lost silently and the bar reserved 11px for a bar it never drew.
- **An active chip now carries its layer's colour** — filled dot, tinted ring
  and background, derived from the single hex in `mapLayers.ts` — so the bar
  doubles as the map's legend: a green line on the water is findable as
  "Fishing zones" without a separate key.
- **The zoom buttons moved to the top right.** Leaflet puts them top-left,
  exactly where the zone shortlist opens, so they were covered whenever a
  question returned fishing zones. Done by moving Leaflet's own corner in CSS
  rather than mounting react-leaflet's `<ZoomControl>` elsewhere — that
  component, under Strict Mode's double-mount, adds itself to a map that is
  mid-teardown and throws `Cannot read properties of undefined (reading
'topright')`. Seen, then avoided.
- **Loading says itself with a hairline** sweeping under the bar instead of an
  English "Loading layers…" that the translation table never covered.

Checked at 1440x900 and at 375x812: single row both times, fades correct at
each end, zoom buttons clear of the shortlist, and a fresh tab reports no
console errors at all.

## Not done

- A bundled Indic webfont — regional text currently relies on system fonts.
- Native-script spellings cover the seeded places, not every village landing;
  the dataset itself is still 30 demo reference points.
- `composeAnswer` deliberately does **not** receive history: it translates an
  already-resolved brief, so extra context there is risk without benefit.
- **Whether the browser really heard the chosen language cannot be known for
  certain.** The script check below catches a silent fallback once words come
  back, but there is no way to ask a browser up front which recognisers it
  has, so the "Listening in X" badge states the language that was _requested_
  until there is evidence otherwise.

## Verification

`npm run typecheck` (3 workspaces) and `npm run test` (80/80, up from 65;
the voice hook is browser-only and is verified in the browser rather than by
vitest, which runs in `apps/api`)
pass. Live pass against the running stack confirmed each item above, including
the three bugs found and fixed during testing. Browser console clean on load.

`GEMINI_API_KEY` is set and `/health` reports
`{"enabled":true,"model":"gemini-3.5-flash-lite"}`, so the language path is
live and regional-language answers are genuinely rendered.
