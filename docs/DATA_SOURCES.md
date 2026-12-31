# Data sources

This document states exactly where every figure in SaagarDrishti comes from,
which sources were verified, and which were not. Read the last section before
trusting any boundary the platform draws.

**The platform never invents marine data.** When a source is unreachable the
answer says so and the hazard reading is marked incomplete. There is no code
path that substitutes a plausible-looking wave height, fishing zone or warning
for a real one.

---

## Provider matrix

Checked on 20 December 2026. The same facts, with the full terms, are declared in
`backend/src/datasources/providers.ts` and served by `GET /api/v1/dashboard/providers`
(shown on the dashboard).

| Information                        | Provider                     | Standing                                          |
| ---------------------------------- | ---------------------------- | ------------------------------------------------- |
| Waves, swell, sea temperature      | Open-Meteo Marine (model)    | Working automatically                             |
| Wind, rain, thunderstorm forecast  | Open-Meteo Forecast (model)  | Working automatically                             |
| Wind and rain, backup              | MET Norway (model)           | Off until `MET_NORWAY_CONTACT` is set             |
| Estimated sea level                | Open-Meteo Marine (model)    | Working automatically                             |
| Fishing-zone advisory              | INCOIS                       | Working automatically                             |
| Official disaster alerts           | NDMA SACHET                  | Working automatically                             |
| Cyclone position                   | GDACS, standing in for IMD   | Working automatically                             |
| Cyclone outlook (seven days)       | IMD WTIN20, via the US NWS   | Working automatically; never a coastal warning    |
| Cyclone position and forecast      | JTWC WTIO31-33, via US NWS   | Working automatically; not an Indian warning      |
| Cyclone position (copy of JTWC)    | NASA EONET                   | Working automatically; extra only                 |
| Storm bulletin                     | IMD WTIN01, via the US NWS   | Partially supported: seen only expired            |
| Satellite chlorophyll, sea surface | NOAA CoastWatch              | Working automatically                             |
| High-seas bulletin                 | IMD, relayed by the US NWS   | Partially supported: open sea only, not the coast |
| Ocean archive                      | INCOIS ERDDAP                | Partially supported: past data only               |
| Sea-area and coastal bulletin      | IMD API                      | Working with credentials (never seen live)        |
| Port warnings                      | IMD API                      | Working with credentials (never seen live)        |
| Cyclone track                      | IMD API                      | Working with credentials (never seen live)        |
| Coastal bulletin, port warning     | IMD website                  | Official link only                                |
| Official cyclone warning           | IMD website (RSMC New Delhi) | Official link only                                |
| Ocean State Forecast               | INCOIS                       | Requires permission; linked                       |
| Official tide tables               | Survey of India              | Requires permission                               |
| Observed lightning                 | IMD or IITM                  | Requires permission; unavailable                  |
| Satellite cyclone products         | ISRO MOSDAC                  | Account required; linked only                     |
| Extended range forecast (WTIN31)   | IMD                          | Rejected: its text cannot be read safely          |

"With credentials" means the adapter is written and tested against IMD's documented
samples. Nobody has run it against a real account, so it is not a verified integration.
The dashboard says so: each IMD account feed is reported as `samples_only`
(`ProviderVerification`), and turns `live` only after a real reply.

**Official warning coverage is not complete.** Without IMD access the app reads no
coastal bulletin, no port warning and no cyclone warning. No other source replaces
them: a trip is never put forward on forecasts, GDACS or an empty alert list alone.

### What each source may stand in for

A provider answers only for the capabilities it lists, where and for as long as it
lists them. GDACS, JTWC and NASA EONET may stand in for a cyclone's _position_.
Nothing may stand in for a coastal bulletin, a port warning or an official cyclone
warning. When IMD cannot be read, the answer says "I couldn't check IMD's official
cyclone warnings" (or port warnings, or the bulletin) by name, and gives the official
page under it with "Check that the bulletin covers your departure time".

---

## Verified and enabled by default

These endpoints were confirmed against their own published documentation while
this repository was built. None requires an API key.

### Open-Meteo Marine — waves, swell, sea surface temperature, currents

- Endpoint: `https://marine-api.open-meteo.com/v1/marine`
- Docs: <https://open-meteo.com/en/docs/marine-weather-api>
- Variables used: `wave_height`, `wave_direction`, `wave_period`,
  `wind_wave_height`, `swell_wave_height`, `sea_surface_temperature`,
  `ocean_current_velocity`, `ocean_current_direction`
- Free for non-commercial use.

> Open-Meteo genuinely returns `null` for variables a model does not cover at a
> given point (see open-meteo/open-meteo#1364). Every value is treated as
> nullable throughout; a missing swell reading never becomes a zero.

### Open-Meteo Forecast — wind, rain, visibility

- Endpoint: `https://api.open-meteo.com/v1/forecast`
- Asked for with `cell_selection=sea`. By default the service answers for the land
  beside a harbour, where the wind is weaker: on 26 December 2026 it gave 6 km/h
  at Malpe with 13 km/h on the sea, and 12 at Jakhau with 21.
- Variables used: `temperature_2m`, `wind_speed_10m`, `wind_gusts_10m`,
  `wind_direction_10m`, `precipitation`, `visibility`, `weather_code`
- The free service allows 10,000 calls a day for one internet address, counted
  until 00:00 UTC (5:30 am IST). On shared hosting that address is shared, so
  others can use it up. Seen on 26 December 2026 from a shared cloud address: HTTP
  429, "Daily API request limit exceeded. Please try again tomorrow."
- One visitor may use 3,000 of them a day (`utils/forecastAllowance.ts`), so that
  nobody can leave the others without a forecast. A ten-hour trip with the safety
  watch on takes up to about 600.

### MET Norway — backup for wind and rain

- Endpoint: `https://api.met.no/weatherapi/locationforecast/2.0/complete`
- Terms: <https://api.met.no/doc/TermsOfService>. Credit: "Data from MET Norway",
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Wind is converted from
  m/s to km/h.
- Asked only when Open-Meteo cannot be read and has no copy under six hours old,
  and only for one place at a time: routes and the wind picture stay unread.
- Off unless `MET_NORWAY_CONTACT` holds a website or e-mail address. The terms ask
  for one, and it is sent with each request.
- A reply is kept for three hours, or until its `Expires` time when that is later.
- For India it gives steady wind, rain and a symbol, hourly for about two and a half
  days. **No gusts, no visibility and no chance of thunder.** Those stay "not read":
  with this source alone the sea is never called calm, and "no thunderstorm" is
  never said.
- There is no choice of a sea cell. On 26 December 2026 its mean wind at Malpe was
  12 km/h at the harbour and 14 out at sea; at Jakhau 21 and 22.

### IMD — the official Indian authority

- Base: `https://api.imd.gov.in/api/v1`
- Reference: <https://api.imd.gov.in/public/api_reference.html>

| Endpoint           | Used for                                 |
| ------------------ | ---------------------------------------- |
| `/cyclonetrack`    | Active cyclone positions and categories  |
| `/seabulletin`     | Sea-area bulletins (offshore conditions) |
| `/coastalbulletin` | Coastal bulletins and port signals       |
| `/portwarning`     | Per-port warnings                        |

IMD bulletins are what a fisherman is actually required to follow, so the
platform quotes the warning text rather than paraphrasing it, and the risk
scorer rates any bulletin warning as **at least high** regardless of what the
models say.

> The IMD reference documents two _different_ colour-code orders — the nowcast
> endpoints use 1 = green … 4 = red, while the district warning endpoint uses
> 1 = red … 4 = green. This project does not currently read either colour
> field; if you add one, check which convention that endpoint uses.

The path is `/cyclonetrack`, as the reference has it. The adapter asked for
`/cyclone_track` until December 2026, which nobody could notice without an account.

How a bulletin is read (`imd.ts`, `bulletinStanding.ts`):

- `"NIL"` is no warning. A hoisted port signal is one.
- `"Validity": "12"` means hours. IMD does not say whether `Valid From` is Indian time
  or UTC, so both are considered: it stops counting at the earlier end, and a warning
  is dropped only at the later one.
- It counts for a trip only if it is the _coastal_ bulletin, names that coast, and is
  in force when the trip starts. Otherwise the answer says it was not read.
- An error body, a login page or rows that cannot be read are failures, never an
  empty list. Of two copies of one bulletin the newer is kept.

Documented by IMD but not used: `/cyclonewind`, `/districtnowcast`, `/stationnowcast`,
the fishermen warning and the lightning data. They need the same account, and a reader
for them could not be checked without one.

**Access needs IMD-issued credentials.** Every endpoint answers `401
Unauthorized` without both `IMD_API_KEY` (sent as `x-api-key`) and
`IMD_AUTH_TOKEN` (a bearer JWT). Registration is open at
<https://api.imd.gov.in/public/register.php>; an official e-mail address is asked for
only when registering for a government body. Set both values in `backend/.env`. Without
them these endpoints are not asked at all. Never use keys found in public repositories: they belong to
whoever registered them and are revoked without notice, so the feed would fail
silently at sea. Until real credentials are set, the dashboard honestly shows
these three sources as `unavailable`.

### IMD's high-seas bulletin — the open sea only

- Read from `https://tgftp.nws.noaa.gov/data/raw/fq/fqin01.dems..txt` (`HIGH_SEAS_URL`),
  every three hours at most. `backend/src/datasources/highSeas.ts`.
- IMD's text `FQIN01 DEMS`, issued about twice a day for ships in METAREA VIII (N).

What was checked on 20 December 2026:

| Question           | Finding                                                                                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WMO's own page     | [Shows the bulletin](https://wwmiws.wmo.int/index.php/metareas/bulletinset/8N/html); documents no machine access and leaves reuse to the issuer. Linked, not read |
| US NWS file server | [Meant for programs](https://www.weather.gov/tg/dataprod), and its information is [public domain unless noted](https://www.weather.gov/disclaimer)                |
| WMO Resolution 40  | India is not in the [list of restricted products](https://www.weather.gov/tg/addata). That list is old, so ask IMD before any commercial use                      |
| Issue and validity | Validity always stated, in UTC, about 42 hours. The time of issue is missing on some days (24 December 2026)                                                      |
| Units              | Knots and metres, as printed; they are quoted, not converted                                                                                                      |
| Area               | Four areas from the equator to 23°45′N. They leave a gap in the Palk Strait                                                                                       |

It may add a storm warning to an answer. Its "NIL" never removes one, and the bulletin
never counts as a coastal bulletin or a port warning: it has a type of its own, so it
cannot be put in their place. It is quoted unaltered, with attribution. A text whose
heading, times or storm-warning part cannot be read is refused whole. Without a time of
issue it is read by its validity, which must agree with the day and hour in its heading;
the time of issue is then unknown and is not shown.

### Links to the official bulletins

Each answer whose coastal bulletin was not read has a "View official bulletin" button
for its own coast (`packages/shared/src/officialLinks.ts`). The pairs of coast and page
are IMD's own, from <https://mausam.imd.gov.in/responsive/coastal_forecast.php>, and the
heading of every page was read to check them.

| Coast                            | Page                            |
| -------------------------------- | ------------------------------- |
| West Bengal, Andaman and Nicobar | `coastal_bulletin_new.php`      |
| Kerala, Karnataka, Lakshadweep   | `coastal_bulletin_new.php?id=2` |
| Gujarat                          | `coastal_bulletin_new.php?id=3` |
| Maharashtra, Goa                 | `coastal_bulletin_new.php?id=4` |
| Odisha                           | `coastal_bulletin_new.php?id=5` |
| Tamil Nadu                       | `coastal_bulletin_new.php?id=6` |
| Andhra Pradesh                   | `coastal_bulletin_new.php?id=7` |
| Puducherry, Daman and Diu        | The general marine page         |

Never work out a number. `id=8` does not exist, and shows Kolkata's bulletin instead of
an error. The pages are not read by the app: IMD states no permission for that, and
offers the same data through its API.

### Looked at and not used

- **INCOIS Ocean State Forecast.** Its pages draw from internal map and file addresses
  that INCOIS does not document, and INCOIS's public ERDDAP server lists no ocean-state
  forecast. INCOIS would have to agree and name a stable address. Until then
  the app links to <https://incois.gov.in/site/services/osf.jsp>.
- **IMD's CAP feed** (`cap-sources.s3.amazonaws.com/in-imd-en`). Linked from IMD's site,
  but empty and last built on 27 September 2026. An empty, abandoned feed would read as
  "no warnings", so it is not used. IMD's alerts come through SACHET.

### Cyclones: one storm, several reports

Checked on 20 December 2026. Files on the US NWS server are relayed copies of what
each agency sends on the WMO network; the server is
[meant for programs](https://www.weather.gov/tg/dataprod). Every reading is checked
for its own date at the time of use, because the server keeps a file until the next
one of its name replaces it: JTWC's `wtio32` was still Cyclone Ditwah of November 2025,
and `wtio33` a 2018 warning with no year in it.

| Provider           | Address (env variable)                                                         | Freshness                    | What it may say                                    |
| ------------------ | ------------------------------------------------------------------------------ | ---------------------------- | -------------------------------------------------- |
| IMD cyclone track  | `api.imd.gov.in/api/v1/cyclonetrack` (`IMD_API_KEY`)                           | Account; never seen live     | Official position and track                        |
| IMD storm bulletin | `tgftp…/wt/wtin01.dems..txt` (`IMD_STORM_BULLETIN_URL`)                        | Its own validity, +6 h early | IMD's position, forecast and wind (3-min, km/h)    |
| IMD outlook        | `tgftp…/wt/wtin20.dems..txt` (`IMD_OUTLOOK_URL`)                               | 36 h from issue (our limit)  | Systems now, chance of a depression for 7 days     |
| JTWC               | `tgftp…/wt/wtio31.pgtw..txt` to `33` (`JTWC_WARNING_URL`, `{n}`)               | 12 h from issue (our limit)  | Position, forecast, movement, accuracy, 1-min wind |
| GDACS              | `gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC`               | As listed                    | Latest position only                               |
| NASA EONET         | `eonet.gsfc.nasa.gov/api/v3/events?category=severeStorms` (`EONET_STORMS_URL`) | Latest point within 24 h     | Position; its storms here are JTWC's               |

All are free and need no key except IMD's API. NASA EONET is public. GDACS is run by
the UN and the European Commission.

**JTWC's terms (checked 20 Dec 2026).** JTWC's own notice page
(`https://www.metoc.navy.mil/jtwc/jtwc.html?notices=`) answers automated reading with
HTTP 403, and that refusal was respected. Search-engine copies of that notice say JTWC's
material is public information that may be distributed or copied, that third parties
must carry the 17 U.S.C. § 403 notice, that the products are meant for US government
use, that their dates should be checked, and that no endorsement is implied. This was
not read first-hand, so permission is not taken as established:

- `JTWC_ENABLED` decides whether JTWC is asked at all. Unset, it is **on** in
  development and tests and **off when `NODE_ENV=production`**. Someone who has read
  the notice themselves may set `JTWC_ENABLED=true` on a public server.
- Off, no JTWC file is fetched, no JTWC source is listed under an answer (never "no
  storm"), and the provider dashboard says "Turned off on this server".
- The attribution stays "Joint Typhoon Warning Center; relayed by the US National
  Weather Service", and JTWC is never an official warning.

A file of another ocean left in a North Indian Ocean slot (WTIO33 held a 2018 West
Pacific storm, `NORTHWESTPAC`) is read as no warning, not as a broken file.

**Freshness of each source** (`services/sourceFreshness.ts`, `SourceRef.freshness`).
"Checked" is when we read it; a file's own dates are said beside it, so a 2018 file read
four minutes ago is never taken for one issued then. Standings: in force; kept from an
earlier read (a refresh failed, the copy is still within its own time); only an expired
file; newest file out of date; no storm listed; no bulletin in force; outside its area;
could not be read; needs an account; could not be understood (its parser refused it,
`Unreadable data:`); partly read (one JTWC file missing beside others). Published,
observed, valid-from and valid-until come from the file itself.

Rules (`services/cycloneIntelligence.ts`, `agents/weatherAgent.ts`):

- **Order of authority:** IMD's track, IMD's storm bulletin in force, JTWC, GDACS, NASA.
  The first report of a storm gives its position and wind; the others are listed in
  `reportedBy` with who issued them. NASA's copy of a JTWC storm says JTWC, and is not
  counted as a second confirmation.
- **One storm or two:** the same JTWC number; or the same real name within 600 km and
  24 h; or, without names, within 250 km and 12 h. A name alone never joins two storms.
- **Reports that disagree** are not averaged: `spreadKm` is the largest distance between
  them, and from 100 km the answer says how far apart they are.
- **Wind is quoted as given:** IMD in km/h over 3 minutes, JTWC in knots over 1 minute.
  Neither is converted into the other.
- **A list read and empty is "none" only from IMD or GDACS.** When both fail, JTWC and
  NASA can add a storm but their silence is never "no cyclone": the answer says the
  cyclone lists could not be checked.
- **The outlook** gives each sea's systems and chance of a depression by day. It is
  never a warning for a harbour and never counts as the coastal bulletin. Its own
  "squally weather" line for a coast raises the hazard reading for that coast only; a
  part named north or south counts only on that side of the state's middle.
- **The map** draws each storm's centre, where it has been (solid) and where it may go
  (broken), with a popup: last update, who reported it, movement, stated accuracy and
  wind as issued. No cone or radius of our own is drawn.
- **Speed:** these reads go out only for a question about storms, a trip or warnings,
  in parallel, with 1.5 s patience and a stored copy; the alert poller refreshes them
  in the background.

"Is there a low in the Arabian Sea?" is answered for that sea from the outlook and the
storm lists alone (`plan.seaBasin`), whether or not a position or harbour is known; a
sea's name is never read as a place ("Bay of Bengal" is not West Bengal).

**The outlook's own words.** IMD's NIL is said as "does not show a depression forming
there up to <the end of its last period>. Conditions can change.", never "no chance". A
dash is "no chance figure", never NIL; days already past are not used; periods run 03 to
03 UTC (08:30 IST). An outlook over 36 hours old is named as out of date and not used.

**Two layouts.** Until 20 December 2026 the seven-day table came row by row; on the 24th it
came column by column. Both are read. A sea's figures count only when there are exactly
seven, each a word IMD uses, under the seven periods in order. Otherwise that sea is said
to be unread, with "that does not mean no storm is coming". Tests keep a real file of each.

**What this does not replace.** IMD's official cyclone warnings for the coast still need
IMD access, or the official page. The outlook and the storm bulletin are IMD's own, but
neither is a coastal warning, and the bulletin has only been seen expired.

### NDMA SACHET — official disaster alerts (CAP 1.2)

- Feed: `https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml`
- Portal: <https://sachet.ndma.gov.in/>

The RSS feed is polled, and **every** entry in it is resolved to its full CAP
document for severity, timing and the affected polygons. Each is stored on its
own, so one that cannot be read never holds back the rest: it is counted, and
the app then says the check was partial. Severity is taken
from CAP; where it cannot be read it stays `unknown` rather than being guessed
from a headline, because guessing low on a real warning is the failure that
costs lives.

NDMA's server does not answer every hosting company: connections from Render time
out. The backend then asks for the same documents through the website
(`/relay/ndma`, `frontend/src/app/relay/ndma`), which passes on these public files
of NDMA and nothing else, unchanged. It finds the website by `APP_URL`, or the
first address in `CORS_ORIGINS`, and only when that is an `https` address.

**Many SACHET alerts name districts and carry no polygon.** The safety watch
then matches them by state and shows them as text. It never draws an area the
issuer did not publish.

### Satellite chlorophyll and sea temperature: NOAA CoastWatch

- Servers: `https://coastwatch.noaa.gov/thredds` (`NOAA_THREDDS_BASE`) first, and
  `https://coastwatch.noaa.gov/erddap` (`NOAA_ERDDAP_BASE`) when it does not answer.
  Both belong to CoastWatch. No key; NOAA lets the data be used and redistributed
  for free. On 31 December 2026 ERDDAP did not answer at all from our side, while
  THREDDS gave ten images in about two seconds, the newest of 28 December.
- Chlorophyll: `noaacwN20VIIRSchlaDaily`, mg/m³, 4 km, daily since August 2021.
- Sea temperature: `noaacwBLENDEDCsstDaily`, °C, 5 km, daily since 2002. Used only
  for the comparison with earlier years; forecasts stay with Open-Meteo.
- Checked on 19 December 2026: the newest chlorophyll image was of 16 December,
  and ten images together covered 343 of 361 grid points off Karnataka.

ERDDAP is slow on some days (25 seconds for a page on 26 December 2026). An
answer waits 12 seconds for the latest images and then says that they could not
be reached, which is not the same as cloud. What arrives later is kept for the
next question.

Cloud hides the sea from the chlorophyll sensor on many days, so
`datasources/satelliteOcean.ts` takes the middle value of the last ten images
within about 28 km, and every answer carries the dates of those images. Fewer
than three clear points means no value. These are measured values, not the
gap-filled product, which interpolates. Near river mouths mud reads as
chlorophyll; answers say so, and a survey does not rank such water first.

"Why has the catch fallen" compares the last ten images with the same two weeks
of the three years before. It states the figures and never a cause.

### Tide estimate: Open-Meteo sea level

`sea_level_height_msl` from the same marine endpoint, hourly. `datasources/tide.ts`
finds the turning points. **It is a model estimate, not a tide table**, and every
answer says that. Heights are above mean sea level, not above a chart's zero, and
the tide inside a creek or river mouth can turn at another time.

### Lightning

No free, verified live lightning feed was found for Indian waters. IITM runs a
lightning network and the Damini app, and publishes no open API; access would
have to be requested from IITM or IMD. The safety
watch uses only the thunderstorm codes in the Open-Meteo forecast and says in
every result that there is no live lightning data.

---

## NOT verified — disabled until you configure them

### INCOIS Potential Fishing Zone advisories

**This is the most important entry in this document.**

INCOIS publishes PFZ advisories through a GeoServer WFS whose layer is named
`PFZ_Automation:pfzlines`. The base URL for that server could not be confirmed
as a stable public contract while this repository was built, and independent
implementations report the service returning HTTP 503 intermittently.

A guessed URL would produce an application that quietly answers "no fishing
zones found" — indistinguishable, to the user, from "the sea is empty today".
So the PFZ source ships **unset**:

```bash
INCOIS_PFZ_WFS_URL=https://<the host you verified>/geoserver/PFZ_Automation/ows
INCOIS_PFZ_LAYER=PFZ_Automation:pfzlines
```

Behaviour at each stage:

| State                     | What the user sees                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Unset                     | "INCOIS PFZ advisory could not be retrieved"; source marked `unavailable`                                           |
| Set and reachable         | Live advisory lines; source marked `live`; snapshot stored                                                          |
| Set but failing           | The last stored snapshot, marked `cached` **with its true age** and a note to confirm against the official bulletin |
| Set, failing, no snapshot | `unavailable` — never an empty "no zones" answer                                                                    |

INCOIS is slow at times; a first request has taken over 30 seconds. An answer
tries twice, 11 seconds each, and then uses the stored advisory, marked `cached`
with its age. A background refresh, on the same timer as the warnings, waits up
to a minute and keeps that stored copy recent.

To verify the host yourself, open the INCOIS PFZ WebGIS page in a browser with
the network tab open and read the WFS request it issues.

**Dates.** Each line carries its year and day of the year, and no end date.
INCOIS's own bulletin page prints "valid upto", usually the next day, but
nothing official ties that to a line, so the app does not state it as fact.
Instead it stops using a line two days after its date (`PFZ_MAX_AGE_DAYS`, our
own cut-off and labelled so), checked against the time of the trip. Older lines
and lines with no date are shown as old, never recommended and never routed to.

**What an empty answer means** is kept apart all the way to the screen: read and
none near, read and none published, shown from our stored copy, partly read, or
not read at all. Only the first two are ever said as "no zones".

PFZ advisories are issued about three times a week and are suspended during the
monsoon fishing ban (roughly 1 June – 31 July), so an empty advisory is a normal
state at those times, not a fault.

### INCOIS ERDDAP — chlorophyll-a

ERDDAP's griddap query grammar is dataset-specific, so the dataset id is
configuration rather than a hardcoded guess:

```bash
INCOIS_ERDDAP_BASE=https://<verified erddap host>/erddap
INCOIS_CHLOROPHYLL_DATASET=<datasetID>
```

Unset, NOAA CoastWatch is used (above). INCOIS's own chlorophyll dataset ends in
2006, so there is nothing to set here unless INCOIS publishes a current one.

### ISRO — MOSDAC

MOSDAC publishes Oceansat-3 chlorophyll and sea temperature. Its download API
asks for a MOSDAC account (user name and password in its `config.json`; manual at
<https://mosdac.gov.in/node/2070>, read on 19 December 2026), so nothing here uses
it. Its cyclone products (track and intensity from satellites) need the same account,
so they are linked only (`mosdac-cyclone`). With an account, an adapter would go beside `satelliteOcean.ts` and run in
the background, because MOSDAC serves whole files and not single points.

---

## Geospatial reference layers

### Coastline — real data

Loaded from Natural Earth 1:50m via the `world-atlas` npm package
(`npm run db:seed:geo`). It is several kilometres out in places, so
routes keep 2.5 km off it where they can, and the last stretch into a harbour
that it draws as land is left unchecked and reported as such. This is genuine
coastline data and is what the Route
Agent uses to keep a planned track off the shore.

### Maritime zones — DERIVED APPROXIMATIONS, NOT LEGAL BOUNDARIES

Every zone this project seeds is stored with `official = false` and is labelled
as derived wherever it reaches the user — in the geofence API, in the agent's
evidence, as a dashed outline on the map, and as a caveat in the answer.

| Zone                       | How it is derived                                                                   | How good is it?                                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Territorial waters (12 nm) | Buffer of the coastline                                                             | Close. Territorial sea genuinely is 12 nm from the baseline; the approximation is the baseline, not the distance. |
| Contiguous zone (24 nm)    | Buffer of the coastline                                                             | Same.                                                                                                             |
| EEZ (200 nm)               | 200 nm band, kept only where it is closer to India than to any neighbouring country | A median-line approximation. Far better than a plain buffer near Sri Lanka, but **not** the negotiated boundary.  |
| Marine protected areas     | Circles around published centres of four real parks                                 | Shows roughly where they are, not their legal outline.                                                            |

**Maritime boundary lines (Phase 8C).** India's published agreements with Sri
Lanka (1974, 1976), Myanmar (1986), Indonesia (1974/1977, sea floor) and Thailand
(1978, sea floor), and the 2014 Bangladesh award, are held in the repository as
**official documentary reference** lines: the agreed text, not an operational chart.
Their datum is unstated and their accuracy unknown. They give an advisory distance
only and can never establish that anybody crossed a border. Marine Regions v12
(VLIZ, CC BY 4.0, research only) and OpenStreetMap protected-area outlines (ODbL)
can be downloaded at import time and are **research grade**. No line is drawn with
Pakistan (none is agreed, Sir Creek is unresolved) or the Maldives (no primary text
held): those waters say so instead. Full register, licences and capabilities:
[BOUNDARY_DATA_REGISTER.md](BOUNDARY_DATA_REGISTER.md); rules:
[GEOFENCING.md](GEOFENCING.md). No restricted area with an enforceable rule is
shipped, and no answer draws a legal conclusion from any line.

### Loading authoritative boundaries

Boundary **lines** are imported with `npm run db:boundaries` (see
[GEOFENCING.md](GEOFENCING.md#migration-and-import)). Areas:

Drop GeoJSON into `backend/data/zones/` and re-run `npm run db:seed:geo`.
A zone is loaded with `official = true`, and starts producing crossing
warnings, only if its file names the authority, source, version and permitted
use, and marks it `"legallyAuthoritative": true`. Anything else is refused. The
[README there](../backend/data/zones/README.md) has the full shape.

### Harbours

The 30 seeded ports, fishing harbours and landing centres are real places, but
their coordinates are approximate and intended as demo reference points. Compared
with GeoNames, 24 have a same-named place or port within about 5 km. Visakhapatnam
is 6 km from its namesake. The other five (V.O. Chidambaranar, Syama Prasad
Mookerjee, Mirkarwada, Kasimedu and Chilika Mouth) had no same-named entry close by.
That supports the positions. It does not verify them.

India has well over a thousand marine landing centres, so "nearest" always means
nearest **in our list**, and the app says so. Lakshadweep has none listed. The
list says nothing about depth, shelter, opening hours or which vessels fit.
Better sources, none of which offers an open download with positions that we
could find: the CMFRI Marine Fisheries Census, the state fisheries departments,
and the Ministry of Ports, Shipping and Waterways.

### Place names — the coastal location registry

Since phase 8C.2 names come from three open sources: GeoNames (CC BY 4.0), Wikidata
(CC0) and OpenStreetMap (ODbL 1.0, in part). What was used, rejected or could not be
read is in [COASTAL_LOCATION_REGISTRY.md](COASTAL_LOCATION_REGISTRY.md), and the
counts are in [LOCATION_COVERAGE.md](LOCATION_COVERAGE.md). The older GeoNames file
below is still part of it.

### Place names — the older GeoNames file

`backend/seeds/data/coastal_places.json` holds 962 coastal towns and 93 states
and districts with their other names, old and new, in several scripts. It is
taken from [GeoNames](https://www.geonames.org/), **CC BY 4.0**, and built by
`backend/src/db/buildPlaces.ts`; each entry keeps its GeoNames id.

A few everyday spellings are added by hand in `placeService.ts`. They only add a
name to a GeoNames entry: no position is ever typed in. The regional spellings
have not been reviewed by native speakers.

A name that is not found, or fits several places or a whole state, is asked
about. It is never replaced by the user's position, an earlier place or a
similar name. Town positions are good for choosing a stretch of sea, not for
entering a harbour.

---

### Inland towns

`backend/seeds/data/inland_towns.json` holds 3,021 Indian towns of 5,000 people or
more that are not in the coastal registry, each with its state, position and
population. It is used only to measure which harbours are closest to a town that
has no coast. Source: GeoNames (geonames.org), CC BY 4.0, by way of the npm
package `all-the-cities` 3.1.0. The distances shown are straight lines, not roads.

## What is still missing

Checked in December 2026. "Cost" means what the project would pay.

| Data                             | Where it could come from                                   | What is needed                                 | Settings                        | Now                                              |
| -------------------------------- | ---------------------------------------------------------- | ---------------------------------------------- | ------------------------------- | ------------------------------------------------ |
| Marine bulletins, port warnings  | IMD API                                                    | Register with IMD, then be granted access      | `IMD_API_KEY`, `IMD_AUTH_TOKEN` | Built, never run against real credentials        |
| Live lightning                   | IITM or IMD                                                | A written request                              | None yet                        | Not available; forecast thunderstorm codes only  |
| Official tide tables             | INCOIS or the Survey of India                              | Permission to reuse them                       | None yet                        | Model estimate from Open-Meteo, labelled as one  |
| ISRO satellite data              | MOSDAC (Oceansat-3)                                        | A MOSDAC account. No cost                      | None yet                        | Not used. NOAA satellite values are used instead |
| Sea temperature, currents, waves | Open-Meteo Marine                                          | Nothing for non-commercial use                 | `OPEN_METEO_MARINE_URL`         | Working: model values, not measurements          |
| Legal boundaries, closed areas   | Ministry of External Affairs, National Hydrographic Office | Official geometry with permission to use it    | Files in `backend/data/zones/`  | Not available. Crossing warnings stay off        |
| Harbours and landing centres     | CMFRI, state fisheries departments                         | A list with positions and permission to use it | `backend/seeds/`                | 30 approximate entries                           |

None of these is filled with an estimate that looks like the real thing.

---

## How provenance reaches the user

Every answer carries a `sources` array. Each entry has:

- `status` — `live`, `cached` or `unavailable`
- `retrievedAt` and `ageSeconds` — when the data was actually fetched
- `note` — why it is cached or unavailable, in plain words

The web client renders these as chips under every reply, with the **Sources**
and **Agents** tabs showing the full provenance and the per-agent trace. If a
figure has no source chip, it did not come from a source.

## Map pictures and map layers

None needs a key or a payment, and none is a nautical chart.

| On the map                       | Source                                          | Terms                                                                        |
| -------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------- |
| Marine view                      | EOX Terrain Light, `tiles.maps.eox.at`          | Attribution. Offered as is, without a service guarantee                      |
| Standard view (default)          | OpenStreetMap, `tile.openstreetmap.org`         | Attribution, light use only; set `NEXT_PUBLIC_MAP_TILE_URL` for real traffic |
| Satellite view                   | EOxCloudless 2016 (Copernicus Sentinel-2)       | CC BY 4.0. Later editions are non-commercial and are not used                |
| Chlorophyll                      | NASA GIBS, VIIRS/NOAA-20, two days back         | Attribution. A picture only: no figure is read from it                       |
| Wind                             | Open-Meteo, 7×7 forecast points, 330 km across  | As for the weather forecast                                                  |
| Waves, sea temperature, currents | Open-Meteo marine, sampled points near the user | As for the marine forecast                                                   |

If a view cannot be loaded the map changes to the other one and says so. Between wind
points the moving streaks are filled in by interpolation; beyond the grid nothing is drawn.

The treaty positions were compared with the printed UN texts on 2026-12-21.

### Map pictures without internet

Read on 23 December 2026. No map picture is ever stored for offline use.

- **OpenStreetMap** (`tile.openstreetmap.org`): the
  [tile policy](https://operations.osmfoundation.org/policies/tiles/) says "Offline use is not
  permitted" and forbids downloading in bulk.
- **EOX** (Marine view): neither [maps.eox.at](https://maps.eox.at/) nor the
  [licence page](https://cloudless.eox.at/documentation/license) permits it; offline maps are by
  arrangement.
- **Natural Earth 1:50m land** (public domain, from the `world-atlas` package): the plain coast
  shown instead, clipped to the seas around India (`frontend/public/offline/coast.json`, 27 KB, made by
  `scripts/build-offline-files.mjs`). It can be a kilometre or more off, and the map says that it is
  not a chart.
