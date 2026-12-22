# Coastal location registry

How the app knows the places a fisherman names: where the records come from, what
each may be used for, and how to rebuild them. The numbers by state are in
[LOCATION_COVERAGE.md](LOCATION_COVERAGE.md).

Two things are kept apart on purpose:

- **A place that can be asked about**: any of the 6,440 records. Its position picks
  the stretch of sea for forecasts, warnings and the map.
- **A harbour a trip can start from or go to**: only the 30 harbours in
  `coastal_features`. A village, beach, island or creek never becomes one.

## Sources

Checked on 22 December 2026.

### Used

| Source                                                   | What it gives                                                             | Licence                           | Limits                                                                                        |
| -------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------- |
| [GeoNames](https://www.geonames.org)                     | Villages, towns, islands, ports, creeks, districts, names in many scripts | CC BY 4.0. Credit GeoNames        | Village points are often a kilometre or more off; a few are filed under the wrong state       |
| [Wikidata](https://www.wikidata.org)                     | Ports and harbours, names in Indian languages                             | CC0 1.0. No credit required       | Many small ports were copied from GeoNames, so it does not count as a second opinion on those |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | Confirms 769 records and adds 770                                         | ODbL 1.0. Credit, and share alike | **Only part of the coast**: see below                                                         |
| The app's own list                                       | The 30 harbours it already had                                            | Part of this project              | Positions are approximate                                                                     |

OpenStreetMap data is in a file of its own (`coastal_osm.json`), because its licence
asks that anything made from it is shared under the same terms.

**OpenStreetMap is incomplete here.** The Geofabrik downloads broke off part-way and the
server then stopped answering, after too many retries from our side. The Overpass
harbour query returned only server errors. What was read is points only: harbours drawn
as areas, which is how most are drawn, are missing. A complete download is the cheapest way to
improve this registry. Fetch one file at a time.

### Looked at and not used

| Source                                                                                                                  | Finding                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ICAR-CMFRI landing-centre inventory](https://eprints.cmfri.org.in/13606)                                               | **The best lead.** Described as holding name, district and GPS position of the landing centres (about 1,200). The [site terms](https://cmfri.org.in/terms-condition) claim copyright and allow personal copying. Needs written permission |
| [MPEDA list of harbours](https://mpeda.gov.in/?p=1007)                                                                  | All rights reserved. Names, no positions seen                                                                                                                                                                                             |
| data.gov.in                                                                                                             | Counts of landing centres by state. No positions found                                                                                                                                                                                    |
| [Ministry of Ports, Basic Port Statistics](https://www.shipmin.gov.in/sites/default/files/BPS%202024-25_compressed.pdf) | A list of non-major ports. No open licence or positions seen in what we read; commercial ports, not fishing harbours                                                                                                                      |
| Tamil Nadu gazette, 2015                                                                                                | A search result shows fishing ports with positions. A PDF whose reuse terms were not established. Not extracted                                                                                                                           |
| Public Nominatim                                                                                                        | Its rules forbid bulk use and autocomplete. Never called                                                                                                                                                                                  |

### Could not be read

| Source                                           | What happened                                                              |
| ------------------------------------------------ | -------------------------------------------------------------------------- |
| Fishery Survey of India, Department of Fisheries | No usable page, or no answer. No reuse terms or harbour data found         |
| Indian Ports Association                         | No answer. Covers the major ports, which are already listed                |
| Gujarat and Maharashtra Maritime Boards          | No answer. Other state boards were not tried                               |
| Goa fisheries department                         | No answer                                                                  |
| INCOIS terms page                                | "Not found". Its harbour names in the fishing-zone feed stay a live source |

We found **no open dataset of Indian fishing harbours or landing centres with
positions**. That is the main gap, and code cannot close it.

## Categories

| Category                            | Can be asked about | Can be left from or sailed to                                                                                                                     |
| ----------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fishing harbour, landing centre     | Yes                | If it is one of the app's 30                                                                                                                      |
| Commercial port                     | Yes                | Can be picked by the user if it is one of the 30. Never suggested as a way back unless it is the user's own: whether boats may enter is not known |
| Town, village, island, beach, creek | Yes                | No. The nearest listed harbour is shown beside it, by name                                                                                        |
| District, region                    | Yes                | No. The app asks which part                                                                                                                       |

`coastal_fishing_village` exists as a category and has **no records**: no source says
which villages fish, so they are listed as coastal villages.

## Verification and eligibility

- `cross_checked`: two independent sources put the same name at the same place.
  This is not a survey of the position.
- `single_source`: everything else.
- `departure_eligible` and `landing_eligible` are empty when not known, which is never
  read as "yes". The database itself refuses "yes" for anything but a cross-checked
  fishing harbour or landing centre. **Only Sassoon Docks meets that today.**
- The other 29 harbours stay selectable, as before, with the note that depth, space and
  opening times are not known.

## Corrections made to the sources

| Record                                   | Problem                                                  | Done                         |
| ---------------------------------------- | -------------------------------------------------------- | ---------------------------- |
| Mahe (1264403), Yanam (1252795)          | GeoNames files them under Kerala and Andhra Pradesh      | Set to Puducherry            |
| V.O. Chidambaranar Port (Q12988613)      | Wikidata has it 32 km from the port                      | Left out; the app's own kept |
| 97 villages, 2 districts of north Bengal | Our mistake: the edge of the map was measured as a shore | Removed, and now refused     |

Known and left: Royapuram and Kasimedu fishing harbours in Chennai are 700 m apart and
are probably one harbour under two names. Some records in Kottayam lie on the backwaters,
not the open sea.

## How a name is matched

`services/placeService.ts`, in memory, with no network call and no language model:

1. The exact name, then other names, spellings and scripts.
2. A close spelling, only when one place clearly fits.
3. A district or state in the question settles which one is meant.
4. Several places fit: "Which Kovalam do you mean?", with buttons.
5. Nothing fits: the app says so and asks for a nearby harbour or district.

A language model may point out a word that looks like a place. It is then looked up in
the same way. The model never supplies a position and never settles a doubtful match.

## Rebuild and import

```bash
# On a local test database with the coastline loaded. Reads a folder of downloads:
# IN.txt and alternate.txt (GeoNames), wikidata-ports.json, wikidata-names.json, osm-*.json
npx tsx src/db/buildLocations.ts <folder>

npm run db:locations -w @saagardrishti/backend -- --dry-run   # report only
npm run db:locations -w @saagardrishti/backend                # writes; repeat-safe
npm run bench:locations -w @saagardrishti/backend             # timings
```

`db:locations` writes to whatever `DATABASE_URL` names. On a developer machine without
the test settings that is the hosted database, so set them first (see `docs/SETUP.md`).

The import runs in one transaction. It stops, and writes nothing, if a record:

- has no position, an impossible one, or latitude and longitude swapped;
- is in no coastal state, or far from the rest of its state;
- is a settlement or harbour on land more than about 20 km from any shore.

It reports, without stopping, on repeated names, missing districts and places
surrounded by another state. There is no box of allowed coordinates: islands pass.

## Database

Migration `016_coastal_locations.sql` adds one table, `coastal_locations`, with a spatial
index and row-level security. It changes no existing table. The app works without it,
because names are matched from the files. Migration 015 (boundaries) comes before it.
