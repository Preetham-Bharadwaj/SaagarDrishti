# Architecture

## The graph

```
detect_language → plan_query → resolve_location → plan_tasks ──(position or zone missing)──► respond
                                                      │                                     (one question)
              ┌───────────────────────────────────────┼──────────────────────┐
              ▼                                       ▼                      ▼
        weather_agent                             pfz_agent          ocean_data_agent
              └───────────────────────────────────────┼──────────────────────┘
                                                    gather
              ┌───────────────────────────────────────┼──────────────────────┐
              ▼                                       ▼                      ▼
       community_agent                         gis_risk_agent         zone_comparison
              └───────────────────────────────────────┼──────────────────────┘
                                                  correlate          numbers the zones
                                                      ▼
                                          route_agent (when asked)
                                                      ▼
                                               validate_safety       deterministic, always
                                                      ▼
                                                   respond           brief → language
```

Built with LangGraph.js (`@langchain/langgraph`). Each step runs in parallel, so
the slowest agent sets its latency, not the sum. A step starts only once what it
reads exists: community activity and zone conditions are measured around the
advisories, risk scores the forecast, and a route may go to the zone ranked first.

`orchestrator/executionPlan.ts` turns the understood question into tasks from a
fixed allowlist, each with validated arguments, dependencies and a time limit.
Code writes the plan; a model never names a tool or an argument. `runTask` in
`graph.ts` holds each task to its limit inside the request's `CHAT_DEADLINE_MS`,
retries a quick failure once, skips a task whose required input failed, and
records the outcome in `metadata.execution`. Add `?dev=1` to the web address to
see it under an answer.

`services/safetyValidation.ts` reads the findings before any wording exists. It
says when official warnings were not read, flags expired advisories and old
positions, and withholds a route that crosses a restricted area (except the way
back to shore, which keeps the route and carries the warning).

> **Node naming:** LangGraph forbids a node name that collides with a state
> channel. `plan` is a channel, so the node is `plan_query`.

## Planning: rules first, model second

`planWithRules` runs on every question. It reads one or more of the capabilities
(`CAPABILITIES` in `packages/shared/src/planning.ts`), the time window, a
destination and any pointer to a zone shown earlier. Plain questions stop there
and cost no model call. For the rest a Gemini or Groq model may _add_
capabilities from the same list, never remove one, so a confused model cannot
strip the safety agents out of a safety question. It may also name a place, which
is then looked up in our own table: it cannot supply a coordinate.

Three readings worth knowing about:

- **"The day after"** is counted from the day last answered for, not from today.
- **"From Mangalore to Malpe"** starts the route at the first name, not at the phone.
- **A route with no destination** goes to the recommended fishing zone, and the
  answer says that this was assumed. If no zone can be recommended, it asks.

With no key, the rule-based plan is the plan. Nothing else degrades.

## Conversation memory

`chat_sessions.context` holds what a conversation established: the place, the
time window, which numbered zones were shown, the zone selected and the last
destination. It holds no marine data; everything is fetched again each turn. It
is read only after the session's access check. A GPS fix older than 30 minutes is
not used as the current position, and an old zone is matched to today's advisory
by position, because INCOIS ids are not stable.

A signed-out conversation belongs to the browser that started it, and a signed-in
one to its account. Knowing a conversation's id gives no access to it. The two
are never merged by guessing: signing in starts with the account's own chats.

Zones and a route are remembered with the place they were worked out for. Once
the place of a new question is known, whatever belongs to another harbour or
coast is let go (`letGoOfOtherTrips`), the route open on the phone included. The
messages stay as they are. Which zones are in question is then settled before any
ranking: `seaReach.ts` asks PostGIS whether land lies in the straight line and,
only where it does, whether there is a way around it within reach.

### Accounts

Sign-in is by Google or by email and password; the API issues its own session
token either way. Supabase is the database only — its Auth is not used.

- **Password sign-up** waits in `pending_signups` until the emailed link is
  opened; only then is there an account. If two sign-ups were waiting for one
  address, the link refuses both (`SIGNUP_CONFLICT`): someone who signed up
  with another person's address cannot set the password that person confirms.
- **Links** (confirm, reset) carry a 256-bit token after `#`, so it never
  reaches a server log; only its SHA-256 is stored; each works once and expires
  (24 hours, 1 hour). One email of a kind per address per minute, and ten an
  hour per caller.
- **Password reset** sets `sessions_valid_after`: every sign-in from before it
  stops working.
- **Google**: the ID token is verified against Google's keys for this app's
  client id, and only a Google-confirmed address is accepted. Joining Google to
  an account whose address nobody had confirmed drops its password, which a
  stranger may have set.
- **Nothing says whether an address has an account.** Sign-up, resend and
  "forgot password" answer the same either way; the email differs. "Not
  confirmed yet" is told only to someone who gave that sign-up's password.
- Passwords: bcrypt, cost 12, at most 72 bytes.

### The place talked about, and the place left from

Four places are kept apart: the GPS fix, the harbour picked to leave from, the
place a question names, and the place the conversation is about. A named place
becomes the last of these and stays so for follow-ups ("there", "tomorrow", "what
about the wind") in all ten languages. It never replaces the first two. It ends
when another place is named, when the user's own is named or meant, when they pick
another harbour or move, or with "Back to my place" on the screen.

### Changing the language

The language selector changes words only (`handleLocaleChange`, `page.tsx`): the same
chat, trip, route, map and any question on its way are kept. It once made a new chat,
and with it the place looked at, its zones and its bulletin link were lost. Each
question carries its language (`SendMessageRequest.locale`), stored with the turn after
the ownership check.

### A question about a whole sea

Which place a question is about is decided before any harbour is asked for
(`isSeaWide` in `orchestrator/graph.ts`, first thing in the locate step). A question is
about a whole sea when a sea is named or carried over (`plan.seaBasin`: one sea, or
`both` for "which sea…?"), it asks only about storms, warnings or weather (a "risk" with
no fishing or setting out counts), no trip, route, zones or boats are asked about, no
harbour or town is named, and the user does not mean their own place ("here", "my
harbour"). Then:

- no position is used and no harbour is asked for, whatever GPS says, whatever harbour
  was picked, and whatever trip was planned (`GraphState.seaWide`);
- only the weather agent runs, reading the storm lists and IMD's outlook;
  `seaWideTalk` answers for that sea, with storms over another sea left out;
- `metadata.region` gives the seas, a frame (`SEA_FRAMES`) and the outlook's dates; the
  phone frames the sea, shows only its storms and the outlook strip (`RegionNote`),
  and puts the trip's layers and route panel away without dropping them;
- no coastal bulletin link, only RSMC New Delhi's cyclone page;
- the stored harbour, trip and zones are left as they were; the sea goes into
  `context.sea` and `context.seaWide`, apart from `context.location`.

Follow-ups: "what about the other sea?" turns to the sea not talked about last (with
none, the user is asked which sea, and no harbour); "and tomorrow?" stays with the sea;
"how will that affect X?" after a sea answer is a cyclone question for X;
"what about my harbour?" goes back to the harbour.

### What an answer waits for

Each answer logs its queries, source calls, cache hits and model calls under
"Question timing". Agents that do not need each other run together; the zones'
own weather waits for the zones, and the route for both. On a cold cache the time
left is mostly the forecast service; with a hosted database it is also the number
of round trips, which is why reference tables are kept in memory for ten minutes,
stored forecasts are read in one query and a finished turn is written in one.

The number of bytes matters as much: the hosted database was measured sending
about 10 KB a second. So a stored turn is not read back, provider copies are
stored compressed, an alert's text and outline are sent once per version, and the
route mask is sent as stretches of cells. The log (development only) gives the KB
of each query and when each stage began.

While the rest is read, the stream carries what is settled (`reading` and `found`
events): place and day, waves and wind, zones, warnings. They are facts, shown as
"not the full answer yet"; the decision comes only with the `result`.

## Places

`services/placeService.ts` reads the place in a question: first our harbours,
then 962 coastal towns from GeoNames with their other names. There are four
outcomes, and only the first is answered straight away:

| Outcome     | Example                         | What happens                               |
| ----------- | ------------------------------- | ------------------------------------------ |
| `place`     | Mangaluru, Panaji, ಕಾರವಾರ       | Answered there; the label shows both names |
| `region`    | Kerala, Lakshadweep             | Asks which part, offering real towns       |
| `ambiguous` | One name, several distant towns | Asks which one                             |
| `unknown`   | Atlantis                        | Says so and asks; close spellings offered  |

An unknown name is never swapped for the user's position, the last place or a
similar name. What was asked is kept, so replying "Karwar" completes the
question. In Indian scripts an unknown name is noticed only next to a word for
"near"; elsewhere the model may point it out.

## Fishing-zone advisories

`packages/shared/src/pfzValidity.ts` decides whether an advisory covers the
time of the trip: `valid`, `not_yet_valid`, `expired`, `historical` or
`unknown`. Only a usable one can be numbered for a trip, recommended or routed
to. `pfzAvailability` carries what the source check really was (current, cached,
partial, none near, none at all, unavailable) through the agent state, the API,
the cards and the map, so a failed request never reads as an empty sea.

## The model never produces facts

The Response Agent works in two separable steps:

1. `buildBrief()` assembles a deterministic brief from the agents' findings.
   Every number in the final answer originates here, and this step alone
   produces a complete, correct English answer.
2. `agents/conversation.ts` says what was asked in a few plain sentences, in the
   user's language, from fixed text (`llm/talkText.ts`). This is already the
   whole answer to an ordinary question. The rest of step 1 is sent along as the
   answer's details.
3. Only for an open or mixed question is a language model (Gemini, or Groq as
   the alternative) asked to word it. It is given the facts and never the safety
   verdict; the verdict, the warnings and what could not be read are put around
   its text by code.

The model is never asked a question of fact. Its prompt forbids changing any
number, judging safety or naming a cause, and `llm/grounding.ts` checks the
reply for invented figures and all-clears. A rejected reply is retried once and
then replaced by step 2's text. "Why has the catch fallen?" never goes to a
model: one given a wind speed names the wind as the cause.

## Language-model providers

`backend/src/llm/providers.ts` builds a LangChain chat model for each provider
that has a key, ordered by `LLM_PROVIDER` (Gemini first by default).
`backend/src/llm/client.ts` is the only place a model is called: it tries each
provider in turn with its own timeout, retries once only on a fast failure
(a 503 or 429 that came back in under 8 s), and records in the answer's
metadata which provider and model actually produced the text. When every
provider fails, the reasons are joined and the deterministic writer's text
ships. Keys are read from `backend/.env` and never reach the frontend.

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

## Safety watch

`POST /api/v1/safety/check` answers one question about one position: what here
deserves a warning? The phone asks it about every 45 seconds while the user has
the watch running. No language model takes part.

```
position → gather (IO)                 → evaluate (pure)     → reconcile (pure) → store
           SACHET, IMD, cyclones,        safetyEvaluation.ts   alertLifecycle.ts
           Open-Meteo, PostGIS zones,    zoneProximity.ts
           community reports
```

- **Position quality comes first.** A fix older than 5 minutes is not used at
  all; one worse than 1 km makes boundaries uncertain; one worse than 10 km, or
  a harbour picked by hand, gets no boundary check.
- **Three outcomes, none of them "safe"**: `hazards_found`, `none_found`, and
  `insufficient` with the list of what could not be read.
- **An alert keeps its id** while its hazard lasts. Its `revision` goes up, and
  the phone speaks again, only when it gets worse than ever announced or its
  substance changes. Acknowledging silences it; it stays listed and on the map.
- **A hazard is resolved only when its source was read and no longer has it.**
  While the source is down the alert stays, marked `verified: false`. A warning
  still expires at its own end time.
- **Boundary approach** compares the distance with an earlier check, or uses
  course and speed. GPS error counts against the boat, and a 20 % wider exit
  distance stops alerts flickering at the edge.
- **What is stored**: `safety_monitors` keeps alerts and distances, never
  coordinates. It is deleted on Stop and after 6 idle hours. A watch started by
  a signed-in user answers only that account; any other request gets a 404.

The numbers that decide severity (`SAFETY_RULES`, the risk thresholds and
`SAFETY_*_KM`) are demonstration heuristics, not marine safety limits. They
need review by IMD, INCOIS or the Coast Guard before operational use.

**Foreground only.** Browsers suspend GPS and timers in a hidden tab or on a
locked phone, so the watch shows "Paused" there. Continuous background watching
needs a native app.

## Geofencing and boundaries

Lines and areas are stored apart: `maritime_lines` (treaty and award lines, research
lines) and `maritime_zones` (areas, with separate `fishing_rule` and `transit_rule`),
both tied to a `geo_datasets` row that says who published it and what it may decide
(migration 015). `db/boundaryTables.ts` is the one view every query reads, and it
reads an unmigrated database as before. A line gives a distance; only an area can
contain a boat; no dataset loaded today may enforce, decide a route or PFZ, or
classify a position legally. The safety watch, PFZ agent, route checks and answers
all go through it; the movement test (`services/track.ts`) uses fixes the phone
sends for one check and never stores. A dev-only simulation runs the real queries
over invented shapes in a rolled-back sandbox (`db/sandbox.ts`). Details:
[GEOFENCING.md](GEOFENCING.md), [BOUNDARY_DATA_REGISTER.md](BOUNDARY_DATA_REGISTER.md).

## Data flow into the map

The newest assistant message carries a `layers` payload in its metadata — PFZ
lines, alerts, cyclone tracks, the planned route and the zone outlines the
geofence touched. The map renders that payload, so what you see is what the
agents actually used to answer, not a separate query that might disagree.

`metadata.map` says what to do with them: which zone the answer is about, which
layers to switch on, and where to look. Its ids are always this answer's own
advisories. `POST /chat/messages` with `Accept: application/x-ndjson` streams
each step as it starts, then the result.

The map is drawn in three steps. `MapPanel` decides which layers are on, `lib/mapDetail.ts`
decides from the zoom what is grouped and which labels have room (pure, tested without a
map), and `components/map/*` draws. Drawing never changes the geometry used for distances,
routes or safety checks. Sea conditions and wind (`GET /marine/field`, `GET /marine/wind`)
are fetched only while their layer is on.

### One trip, one judgement, one time

`assessTrip` judges the trip once on the server and puts the result in
`metadata.trip`. The phone adds only what it alone knows, the chosen zone and
how its route was judged, and every badge, card, route and Details view reads
that one object. If the official bulletin could not be read, no part of the
screen may call a zone or a trip recommended.

The same object carries the window. From it come the hour the sea layers are
asked for (`at`) and the departure a route is planned for (`departAt`), so the
map cannot show today while the answer is about tomorrow.

## Schema

| Table                            | Purpose                                                                                                                                      |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `chat_sessions`, `chat_messages` | Conversations. `seq` orders a thread, not `created_at` — both turns of an exchange are written in one transaction where `now()` is identical |
| `coastal_features`               | Ports, fishing harbours, landing centres (GiST-indexed)                                                                                      |
| `land_areas`                     | Natural Earth coastline, the Route Agent's land mask                                                                                         |
| `maritime_zones`                 | EEZ, territorial waters, MPAs. `official` distinguishes real boundaries from derived approximations                                          |
| `alerts`                         | Normalised NDMA SACHET CAP alerts, keyed on (source, upstream id)                                                                            |
| `pfz_snapshots`                  | Durable INCOIS advisory snapshots for the cached fallback                                                                                    |
| `safety_monitors`                | One running safety watch: alerts and distances to zones, never a position. Expires after 6 idle hours                                        |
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

`POST /api/v1/route/plan` assesses one or more trips and compares them. It is an
experimental planning aid on a coarse map, not navigation.

1. **Where from.** A boat afloat starts where it is. In the chat, someone
   on land starts from a port within 50 km, which the answer names; from further
   inland they are asked which harbour. So does a tap on the map.
2. **Where to.** A fishing zone is looked up in the current INCOIS advisory and
   the nearest point on its line is used. "Return to shore" takes the nearest
   harbours (up to four within 200 km) and the one the boat left from.
3. **A path.** One PostGIS query turns the coastline and areas into a mask of at
   most 100 × 100 cells; A\* searches it in memory. Verified official restricted
   areas are walls. Derived protected areas only cost more. The path is
   straightened, then each segment is checked in PostGIS against the real
   shapes; a segment that fails is blocked and the search repeated, three times
   at most, before the option is excluded.
4. **Conditions.** 3 to 7 points along the path, each with the forecast for the
   hour the boat would be there at the stated speed (15 km/h when not given, and
   labelled as assumed). Two batched Open-Meteo requests cover all options.
5. **Verdict.** `candidate_for_comparison`, `caution`, `insufficient_evidence` or
   `excluded`. Exclusions and missing evidence come before any cost. "Exposure"
   (hours weighted by waves, swell and wind) only orders options within one
   answer; the weights are demonstration heuristics.
6. **A calmer path** is searched for when waves reach 1.25 m or on request, and
   shown only if it lowers the highest waves by 0.2 m.

On the phone, `useRoutePlanner` marks a route out of date when the boat leaves
it, has moved on 10 km, a new or worse warning arrives, or an hour passes. While
the safety watch runs it fetches a new assessment (at most every 3 minutes) and
offers it beside the old one. The last assessment is kept for 24 hours on the
phone only, marked as saved. There is no offline routing.

## How an answer is worded

`buildTalk` (`agents/conversation.ts`) picks whole sentences from `llm/talkText.ts` in ten
languages. What was asked comes first, and three levels hold the rest: the chat says what is
needed to decide, Details holds figures, categories and reasons, and Sources holds providers,
times and limits. A model words an open question only, and never the decision, a warning or
what could not be checked; when it is out of quota or says something the facts lack, the
fixed sentences stand.

The answer's language comes from the question itself when it is recognisable, in its own
script or in Latin letters, and from the app's language otherwise. "Answer in Hindi" outranks
both and is remembered for the conversation.

A follow-up about a place ("how will that affect Mangaluru?") keeps the day and the weather
system talked about, says that the effect is not known, and gives that place's own forecast.

## Providers: who may answer for what

`datasources/providers.ts` declares each provider's authority, terms, coverage and the
capabilities it offers (types in shared `providers.ts`). `providerService.ts` combines
that with how each source last did and reports, for a place and a time, who answers for
each capability: a working provider that offers it, an official page to open, or nobody.

Three rules keep a fallback honest:

- A fallback counts only for what it lists in `standsInFor`. GDACS, JTWC and NASA
  EONET list a cyclone's position, and nothing else.
- Cyclone reports from all of them are merged into one list by `cycloneIntelligence.ts`
  (pure): IMD first, each storm keeping who reported it and how far apart the reports
  are. `findings.cycloneSource` says which list the answer stands on; `supplementary`
  (JTWC or NASA only) can add a storm but never says there is none.
- IMD's tropical outlook (`findings.outlook`) is about each sea, never a harbour. Its
  coast warning (`outlookWarning`) raises the hazard reading for that coast.
- `ProviderStatus` and `ProviderVerification` say how each provider stands. IMD's
  account feeds are `samples_only` until one has answered.
- `bulletinStanding.ts` decides whether IMD's coastal bulletin was read _for this coast
  and this time_. Everything that can let a trip be put forward reads that one answer
  (`findings.bulletinsRead`).
- IMD's high-seas bulletin has its own type and finding (`highSeas`). It can raise the
  hazard reading and nothing else.

## Fisherman UI: contracts the backend does not yet provide

The chat-and-map shell (`frontend/src/app/page.tsx`) is built only on existing
endpoints. These parts of the design are shown as "not available" rather than
filled in, because no response carries the data:

- **Community verification and moderation.** Reports exist
  (`/api/v1/community/*`, `communityService.ts`) and are always labelled
  user-reported. A `hidden` status is stored, but nothing sets it yet: there is
  no moderator role, flagging or verification process.
- **Trip mode (at shore / at sea).** Inferred in the browser
  (`hooks/useTripMode.ts`) from `/geo/geofence` and `/geo/features/nearby`,
  and asked when unclear. It is sent with each message as `context.mode` and
  remembered, but no agent changes its answer because of it yet.
- **Structured recommended actions on warnings.** `MarineAlert` carries the
  issuer's headline and description only, so the warning panel shows those
  verbatim and says to follow the issuer. A dedicated `instruction` field
  (CAP `<instruction>`, which SACHET publishes) would let it state the action.
- **Navigable water.** There is no depth, channel, traffic or harbour-access
  data, and no real international boundary is loaded, so a path can only be
  compared, never called navigable.

## Database test isolation

Database suites run only against a database whose name contains "test"
(`tests/helpers/testDatabase.ts`, `db/assertTestDatabase.ts`). CI requires them and fails
on any skipped test. Record: [PHASE_8C1_VERIFICATION.md](PHASE_8C1_VERIFICATION.md).
