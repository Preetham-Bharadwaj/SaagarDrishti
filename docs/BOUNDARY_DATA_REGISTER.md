# Boundary data register

Every maritime boundary and restricted-area dataset SaagarDrishti may load, what it
is worth, and what it may decide. The machine-readable copy of each entry is
`DATASET_SOURCES` in [`backend/src/db/boundarySources.ts`](../backend/src/db/boundarySources.ts);
the database copy is the `geo_datasets` table (migration 015). If this page and the
code disagree, the code is what runs: fix whichever is wrong.

**Nothing in this register is operational.** No dataset loaded today may enforce a
restriction, decide whether a route or a fishing zone is allowed, or say which
country a boat is in. Each may only be drawn and give an advisory distance.

## Classes

Authority is recorded apart from accuracy, validity and permitted use. A government
domain, a dataset's name or a URL never gives a dataset authority by itself.

| Class                       | Meaning                                                          | Loaded today                                             |
| --------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------- |
| `authoritative_operational` | Published by the responsible authority for use at sea            | None                                                     |
| `official_documentary`      | The text of a treaty, award or notification, with coordinates    | Treaty lines, 2014 award                                 |
| `research_grade`            | Careful work by someone who is not the authority, and says so    | Marine Regions, OSM (download only)                      |
| `derived_approximation`     | Worked out by this app (12 nm, 24 nm, 200 nm bands; MPA circles) | Yes, since migration 004                                 |
| `disputed_unresolved`       | No line both sides accept                                        | Sir Creek / Pakistan (as a gap, never a line)            |
| `missing_coverage`          | Nobody's data for this water is loaded                           | Maldives, and any neighbour whose lines are not imported |
| Synthetic fixture           | Invented for the simulation, only inside a rolled-back sandbox   | Simulation only                                          |

## Capabilities

Each dataset carries six flags. Anything not stated is `false`.

| Flag (`geo_datasets` column) | What it allows                                  | Any dataset with it on? |
| ---------------------------- | ----------------------------------------------- | ----------------------- |
| `can_visualise`              | Drawn on the map                                | All four                |
| `can_warn_proximity`         | "About N km from the mapped boundary"           | All four                |
| `can_enforce`                | A restriction treated as in force at a position | **None**                |
| `can_decide_route`           | A route withheld because it crosses it          | **None**                |
| `can_decide_pfz`             | A fishing zone excluded from recommendation     | **None**                |
| `can_classify_legal`         | Saying which side of a border a boat is on      | **None**                |

A test (`tests/geofencing.test.ts`, "lets none of it clear anybody") fails if any
built-in dataset is given authority `authoritative_operational` or a capability whose
name mentions clearing, legal or operational use.

## Datasets

### `un-treaty-lines` — India's maritime boundary agreements, 1974 to 1986

- **Class:** official documentary reference. In the repository (built in).
- **Issuer:** the signing governments; texts published by UN DOALOS.
- **Lines (7, 65 vertices):** Sri Lanka 1974 (Palk Strait to Adam's Bridge), Sri Lanka
  1976 (Gulf of Mannar, with the November 1976 extension), Sri Lanka 1976 (Bay of
  Bengal), Myanmar 1986, Indonesia 1974/1977 (two sea-floor lines), Thailand 1978
  (sea floor).
- **Source:** `https://static.un.org/Depts/los/LEGISLATIONANDTREATIES/PDFFILES/TREATIES/`
  (`LKA-IND1974BW.PDF`, `LKA-IND1976MB.PDF`, `MMR-IND1986MB.PDF`, `IND-IDN1977CS.PDF`,
  `THA-IND1978SB.PDF`).
- **Datum / CRS:** not stated in the texts. No datum shift was made. Stored as SRID 4326.
- **Construction:** points joined as the texts describe; densified for drawing only.
- **Horizontal accuracy:** unknown (null). It stays unknown.
- **Legal status:** in force between the parties. This copy has no legal value.
- **Licence:** public treaty text. **Permitted use:** information only.
- **Sea-floor lines** (Indonesia, Thailand) divide the continental shelf only. They are
  drawn thinner and never worded as a border on the water.
- **Verification:** the code records "copied position by position from the UN texts
  and compared with Marine Regions v12". That was done by the session that wrote the
  code. **On 2026-12-20 it could not be repeated:** static.un.org returned HTTP 403 to
  automated reads. Before any wider use, compare each position by hand against the PDF.
  One printing slip is noted in the code (a Gulf of Mannar longitude printed "N").

### `bay-of-bengal-award-2014` — Bangladesh v. India

- **Class:** official documentary reference. Built in. 1 line, 4 vertices.
- **Issuer:** Arbitral Tribunal under UNCLOS Annex VII; registry: PCA (case 2010-16).
- **Source:** <https://pca-cpa.org/en/cases/18/>, award of 7 July 2014, para. 509.
- **Content:** delimitation points 1–3, then a geodetic line of initial azimuth
  177°30′ to the Bangladesh–Myanmar boundary. Beyond 200 nm it divides the
  continental shelf only.
- **Accuracy:** unknown. **Legal status:** final and binding; this copy has no legal value.
- **Verification:** recorded as copied from the award and compared with Marine
  Regions v12. pca-cpa.org returned HTTP 403 to automated reads on 2026-12-20, so this
  could not be repeated here either.

### `marine-regions-v12` — Maritime Boundaries Geodatabase (VLIZ)

- **Class:** research grade. **Downloaded, not in Git.** Version v12 (2023-10-25).
- **Licence:** CC BY 4.0. **Permitted use:** scientific, educational and research use.
  The disclaimer excludes navigational and legal use: "no legal value whatsoever".
- **Import keeps only India's lines.** VLIZ "Median line" features (e.g. with Pakistan)
  are dropped: they are VLIZ's own construction where no agreement exists.
- **Imported geometry count:** none in any database this session could reach (see
  "Import status" below).

### `osm-protected-areas` — marine protected areas in OpenStreetMap

- **Class:** research grade. Downloaded, not in Git. Six named marine parks and
  sanctuaries (`OSM_AREAS`), not every protected area.
- **Licence:** ODbL 1.0, © OpenStreetMap contributors.
- **Rules:** outlines carry **no** fishing or passage rule (`fishing_rule` and
  `transit_rule` stay `unknown`). Only the government notification defines a
  protected area and what it forbids.

### `derived-coastline` — the app's own bands (since migration 004)

Territorial sea, contiguous zone and EEZ as buffers of the coastline, and protected
areas as circles. `derived_approximation`. Never produces a crossing warning. The
circles stop being drawn once OSM outlines are loaded.

## Looked at and not loaded

| Source                                   | Why not                                                                                                                                                                                                                                              |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| India–Maldives agreement (1976)          | No primary text held. Its water is a `missing_coverage` gap.                                                                                                                                                                                         |
| India–Pakistan, Sir Creek                | No agreed maritime boundary. Recorded as `unresolved`; no line is drawn.                                                                                                                                                                             |
| Survey of India, NHO (hydro.gov.in)      | Not assessed in this work. No boundary download is wired. Treat as **requires permission/validation**. Any map shown officially in India must follow the Survey of India's depiction of national borders, which this prototype does not claim to do. |
| MEA, DST geospatial guidelines           | Not assessed in this work. Guidance, not geometry.                                                                                                                                                                                                   |
| Protected Planet (WDPA)                  | Not downloaded. Its terms of use were not confirmed here: **requires permission** before any redistribution.                                                                                                                                         |
| MoEFCC, state fisheries and port notices | Not assessed. No seasonal or port restriction is loaded; the seasonal columns stay empty. Monsoon fishing bans are therefore **not** checked.                                                                                                        |

## Coverage by neighbour

| Neighbour  | Line held               | Status shown at sea                                |
| ---------- | ----------------------- | -------------------------------------------------- |
| Sri Lanka  | 1974, 1976 treaty lines | Distance to the mapped line, worded as approximate |
| Bangladesh | 2014 award              | Same                                               |
| Myanmar    | 1986 agreement          | Same                                               |
| Indonesia  | Sea-floor lines only    | "Sea-floor boundary, does not divide the water"    |
| Thailand   | Sea-floor line only     | Same                                               |
| Maldives   | None                    | "Boundary data not loaded"                         |
| Pakistan   | None (none agreed)      | "No agreed boundary in this water"                 |

Coastal states and territories are not separately "covered": a boundary is between
two countries. Gujarat (off Sir Creek) gets the unresolved message; Tamil Nadu,
Puducherry, Andhra Pradesh, Odisha, West Bengal and Andaman & Nicobar are near a held
line; Kerala, Karnataka, Goa, Maharashtra, Daman and Diu are far from any neighbour's
line, and Lakshadweep is in the Maldives gap. **No India-wide coverage is claimed.**

## Import status (2026-12-21)

Imported only into local test databases: 8 lines, 69 positions. Migration 015 has
**not** been applied to the live hosted database. All positions match the printed UNTS
(vols. 1049, 1122, 1208, 1484) and RIAA vol. XXXII texts: see
[PHASE_8C1_VERIFICATION.md](PHASE_8C1_VERIFICATION.md). That checks copying only.
The `official-zone-files` dataset has every capability on and no data: a person must
review any file before it is put there.

To import, see [GEOFENCING.md](GEOFENCING.md#migration-and-import).
