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

The RSS feed is polled, and the most recent entries are resolved to their full
CAP documents for severity, timing and the affected polygon. Severity is taken
from CAP; where it cannot be read it stays `unknown` rather than being guessed
from a headline, because guessing low on a real warning is the failure that
costs lives.

**Many SACHET alerts name districts and carry no polygon.** The safety watch
then matches them by state and shows them as text. It never draws an area the
issuer did not publish.

### Lightning

No free, verified live lightning feed was found for Indian waters. The safety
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
cannot warn about crossing it. No restricted area is shipped either.

### Loading authoritative boundaries

Drop GeoJSON into `backend/data/zones/` and re-run `npm run db:seed:geo`.
Anything found there is loaded with `official = true`, replaces the derived
equivalent, and stops being labelled approximate.

```jsonc
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "properties": {
        "name": "India EEZ",
        "kind": "eez", // see below for valid kinds
        "authority": "Ministry of External Affairs",
        "description": "Official EEZ boundary",
        // Optional, shown to the user with a boundary warning:
        // "source", "version", "updated", "restrictions", "usage"
      },
      "geometry": { "type": "MultiPolygon", "coordinates": [] },
    },
  ],
}
```

Valid `kind` values: `eez`, `territorial_waters`, `contiguous_zone`,
`international_boundary`, `restricted_area`, `marine_protected_area`.

Candidate sources: Marine Regions (VLIZ) for EEZ polygons, the Ministry of
Ports / Sagarmala datasets for harbours, and state forest or fisheries
departments for protected-area outlines.

### Coastal reference points

The 30 seeded ports, fishing harbours and landing centres are real places, but
their coordinates are approximate (rounded to roughly 100 m) and intended as
demo reference points. Replace them from the Ministry of Ports registry or the
CMFRI harbour census before any operational use.

---

## How provenance reaches the user

Every answer carries a `sources` array. Each entry has:

- `status` — `live`, `cached` or `unavailable`
- `retrievedAt` and `ageSeconds` — when the data was actually fetched
- `note` — why it is cached or unavailable, in plain words

The web client renders these as chips under every reply, with the **Sources**
and **Agents** tabs showing the full provenance and the per-agent trace. If a
figure has no source chip, it did not come from a source.
