# Data sources

This document states exactly where every figure in SaagarDrishti comes from,
which sources were verified, and which were not. Read the last section before
trusting any boundary the platform draws.

**The platform never invents marine data.** When a source is unreachable the
answer says so and the hazard reading is marked incomplete. There is no code
path that substitutes a plausible-looking wave height, fishing zone or warning
for a real one.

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
- Variables used: `temperature_2m`, `wind_speed_10m`, `wind_gusts_10m`,
  `wind_direction_10m`, `precipitation`, `visibility`, `weather_code`

### IMD — the official Indian authority

- Base: `https://api.imd.gov.in/api/v1`
- Reference: <https://api.imd.gov.in/public/api_reference.html>

| Endpoint           | Used for                                 |
| ------------------ | ---------------------------------------- |
| `/cyclone_track`   | Active cyclone positions and categories  |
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

**Access needs IMD-issued credentials.** Every endpoint answers `401
Unauthorized` without both `IMD_API_KEY` (sent as `x-api-key`) and
`IMD_AUTH_TOKEN` (a bearer JWT). IMD issues these on request: apply through
the API reference page above (contact details are on it), and set both in
`backend/.env`. Never use keys found in public repositories: they belong to
whoever registered them and are revoked without notice, so the feed would fail
silently at sea. Until real credentials are set, the dashboard honestly shows
these three sources as `unavailable`.

### GDACS — cyclone fallback when IMD is unavailable

- Feed: `https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC`
- Public, no key. Run by the UN and the European Commission; aggregates JTWC
  and RSMC advisories. `backend/src/datasources/gdacs.ts`.

Used only when the IMD cyclone feed fails or is unconfigured
(`fetchCyclonesWithFallback`). Keeps current systems inside the North Indian
Ocean box (30–100° E, 10° S–32° N). The event list carries the latest position
only, with no forecast track. Answers name it ("GDACS (UN/EU) reports …"),
never as IMD. `HTTP 204 No Content` means no cyclone in the window and is
reported as "no active systems", not as a failure. Bulletins and port warnings
have no public equivalent, so they stay `unavailable` without IMD credentials.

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

**Many SACHET alerts name districts and carry no polygon.** The safety watch
then matches them by state and shows them as text. It never draws an area the
issuer did not publish.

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

Unset, `chlorophyllMgM3` stays `null` and the Ocean Data Agent reports the
reading as unavailable. Sea surface temperature is unaffected — it comes from
Open-Meteo Marine and works out of the box.

### Tide

No free, India-wide, verified tide-prediction API was found while this was
built. NOAA's Tides & Currents API only covers US stations; the commercial
options (Stormglass, WorldTides) are key-gated services this project has not
verified against a real key, so wiring one in would mean guessing a request
shape against an unconfirmed contract — exactly what this document exists to
avoid.

```bash
TIDE_API_BASE=https://<a host you verified>/...
TIDE_API_KEY=<your key>
```

Unset (the default), the Ocean Data Agent reports tide as **explicitly
unavailable**, with the reason, in every answer where it would otherwise be
relevant — never silently dropped. To add a real source, verify it yourself,
then implement the actual request in `backend/src/datasources/tide.ts` (the
env vars and the `TideReading` shape are already wired through to the agent
and the answer text; only the request itself needs writing).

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

**The India–Sri Lanka IMBL is not shipped.** The Palk Bay boundary is where a
wrong line has real consequences for Tamil Nadu fishermen, and no authoritative
geometry was available to this build. The platform says nothing about it rather
than drawing a guess. The safety watch says in every result at sea that it
cannot warn about crossing it. No restricted area is shipped either. No
answer draws a legal conclusion ("you have crossed") from an approximate line.

**The best candidate found** is Marine Regions (Flanders Marine Institute,
VLIZ): maritime boundaries version 12, <https://marineregions.org>, CC BY 4.0,
with a public WFS. It holds the India–Sri Lanka treaty lines of 1974 and 1976,
the Maldives treaty line and the 2014 Bangladesh award. The line with Pakistan
is only a median line there, as none is agreed. It is **not imported**: its terms
say it has no legal standing and is not for navigation. It is the right dataset
to check an official line against. Legal geometry has to come from the Ministry
of External Affairs or the National Hydrographic Office.

### Loading authoritative boundaries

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

### Place names — GeoNames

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

## What is still missing

Checked in December 2026. "Cost" means what the project would pay.

| Data                             | Where it could come from                                       | What is needed                                     | Settings                                           | Now                                                         |
| -------------------------------- | -------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------- |
| Marine bulletins, port warnings  | IMD API                                                        | Register with IMD, then be granted access. No cost | `IMD_API_KEY`, `IMD_AUTH_TOKEN`                    | Built, never run against real credentials                   |
| Live lightning                   | IITM or IMD                                                    | A written request                                  | None yet                                           | Not available; forecast thunderstorm codes only             |
| Tide times and heights           | INCOIS or the Survey of India's tide tables                    | Permission to reuse them                           | `TIDE_API_BASE`, `TIDE_API_KEY`                    | Not available, and said so                                  |
| Chlorophyll as a number          | NOAA CoastWatch ERDDAP (see below); INCOIS ERDDAP ends in 2006 | Nothing: public, no key                            | `INCOIS_ERDDAP_BASE`, `INCOIS_CHLOROPHYLL_DATASET` | Not wired in. The NASA GIBS layer is a picture, not a value |
| Sea temperature, currents, waves | Open-Meteo Marine                                              | Nothing for non-commercial use                     | `OPEN_METEO_MARINE_URL`                            | Working: model values, not measurements                     |
| Legal boundaries, closed areas   | Ministry of External Affairs, National Hydrographic Office     | Official geometry with permission to use it        | Files in `backend/data/zones/`                     | Not available. Crossing warnings stay off                   |
| Harbours and landing centres     | CMFRI, state fisheries departments                             | A list with positions and permission to use it     | `backend/seeds/`                                   | 30 approximate entries                                      |

None of these is filled with an estimate that looks like the real thing.

**Chlorophyll, the next thing worth adding.** NOAA CoastWatch
(<https://coastwatch.noaa.gov/erddap>) serves measured values in mg/m³, free to
use and redistribute. One request was made on 17 December 2026: the gap-filled
daily 9 km dataset `noaacwNPPN20VIIRSDINEOFDaily` answered 0.33 mg/m³ off Kochi,
dated **3 November 2026**. Its values are partly interpolated and that one was six
weeks old, so an adapter must show the date and say which values are filled in.
It also needs its own source name: the current adapter would label it INCOIS.

---

## How provenance reaches the user

Every answer carries a `sources` array. Each entry has:

- `status` — `live`, `cached` or `unavailable`
- `retrievedAt` and `ageSeconds` — when the data was actually fetched
- `note` — why it is cached or unavailable, in plain words

The web client renders these as chips under every reply, with the **Sources**
and **Agents** tabs showing the full provenance and the per-agent trace. If a
figure has no source chip, it did not come from a source.
