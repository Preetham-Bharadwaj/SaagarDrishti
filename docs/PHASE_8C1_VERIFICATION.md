# Phase 8C.1 — verification record (2026-12-21)

Everything below ran on this Windows PC (PostgreSQL 16.9, PostGIS 3.7.0, local only).
The live Supabase database was not read, migrated or written. Nothing was committed,
pushed or deployed.

## Root causes found and fixed

| Problem                                                                          | Cause                                                                         | Fix                                                                                                  |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| CI passed while 36 database tests were skipped                                   | CI database was named `ci`; guarded suites need "test"; a skip failed nothing | Test-named CI database, `db:assert-test`, `REQUIRE_DATABASE_TESTS`, `scripts/check-no-skipped.mjs`   |
| "This spot is inside Gulf of Mannar Marine National Park"                        | An approximate circle and a named town were treated as a boat's position      | Approximate areas say "may be nearby"; named places are "measured from the place"; all ten languages |
| Route "passes through" the park                                                  | Same outline, route wording                                                   | `ca_zone_approx`: "may pass through … approximate"                                                   |
| "Protected fishing areas" answered with fishing zones                            | Read as fishing zones                                                         | Read as areas with rules                                                                             |
| GPS turning uncertain was not said again                                         | Same severity, same material key                                              | Material key includes crossed/uncertain                                                              |
| Tamil "from Rameswaram" asked "where are you?"                                   | Final ம் drops before a long case ending                                       | Stem and ending length for Tamil                                                                     |
| "Kovalam" answered for Kerala without asking                                     | Covelong's other name was ignored                                             | Asks which Kovalam                                                                                   |
| Boundary line turned white when a later answer asked about it                    | White edge mounted after the line                                             | Edge always mounted first                                                                            |
| 12 nm band card: "Limit of Indian waters, 3.8 km"                                | Distance measured to the shoreward side of the band                           | Band named; no distance                                                                              |
| Simulation: "moving away" while inside; "nothing within reach" when data missing | Wording                                                                       | Both fixed                                                                                           |

Each has a regression test.

## Database isolation

`npm run db:assert-test` refused the Supabase URL, a local database without "test" in
its name and mismatched `DATABASE_URL`/`TEST_DATABASE_URL`. It accepted only
`saagar_phase8c1_test` and `saagar_phase8c1_e2e_test` at 127.0.0.1:5432. Existing
databases were not touched.

## Migration and import

15 of 15 migrations applied; a second run applied none. Migration 015's tables, GiST
index, constraints and row-level security were inspected. Dry runs, a swapped-axes file
and a self-crossing file were refused without partial activation. Rollback worked.

Imported: **8 lines, 69 positions** (7 lines from `un-treaty-lines`, 1 from
`bay-of-bengal-award-2014`); re-import added nothing. All MultiLineString, SRID 4326,
valid. Joint gaps 0 m; the Thailand–Myanmar gap is 38.2 km (as the texts leave it).

## Coordinate verification

All 69 positions match the printed UN Treaty Series and Reports of International
Arbitral Awards texts. This verifies copying only: no agreement names a datum (the 2014
award states WGS 84), and it gives no operational authority. "Straight line" agreements
may differ by up to 345 m from the great circle drawn.

| Line (treaty source)                                                                                         | Point                    | As printed                        | Converted (lon, lat) | In the project       | Result  |
| ------------------------------------------------------------------------------------------------------------ | ------------------------ | --------------------------------- | -------------------- | -------------------- | ------- |
| lk-1974-palk-strait (UNTS vol. 1049, No. 15802, Article 1)                                                   | Position 1               | 10°05′N 80°03′E                   | 80.050000, 10.083333 | 80.050000, 10.083333 | matches |
| lk-1974-palk-strait (UNTS vol. 1049, No. 15802, Article 1)                                                   | Position 2               | 09°57′N 79°35′E                   | 79.583333, 9.950000  | 79.583333, 9.950000  | matches |
| lk-1974-palk-strait (UNTS vol. 1049, No. 15802, Article 1)                                                   | Position 3               | 09°40.15′N 79°22.60′E             | 79.376667, 9.669167  | 79.376667, 9.669167  | matches |
| lk-1974-palk-strait (UNTS vol. 1049, No. 15802, Article 1)                                                   | Position 4               | 09°21.80′N 79°30.70′E             | 79.511667, 9.363333  | 79.511667, 9.363333  | matches |
| lk-1974-palk-strait (UNTS vol. 1049, No. 15802, Article 1)                                                   | Position 5               | 09°13′N 79°32′E                   | 79.533333, 9.216667  | 79.533333, 9.216667  | matches |
| lk-1974-palk-strait (UNTS vol. 1049, No. 15802, Article 1)                                                   | Position 6               | 09°06′N 79°32′E                   | 79.533333, 9.100000  | 79.533333, 9.100000  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | 1 m                      | 09°06.0′N 79°32.0′E               | 79.533333, 9.100000  | 79.533333, 9.100000  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | 2 m                      | 09°00.0′N 79°31.3′E               | 79.521667, 9.000000  | 79.521667, 9.000000  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | 3 m                      | 08°53.8′N 79°29.3′E               | 79.488333, 8.896667  | 79.488333, 8.896667  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | 4 m                      | 08°40.0′N 79°18.2′E               | 79.303333, 8.666667  | 79.303333, 8.666667  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | 5 m                      | 08°37.2′N 79°13.0′E               | 79.216667, 8.620000  | 79.216667, 8.620000  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | 6 m                      | 08°31.2′N 79°04.7′E               | 79.078333, 8.520000  | 79.078333, 8.520000  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | 7 m                      | 08°22.2′N 78°55.4′E               | 78.923333, 8.370000  | 78.923333, 8.370000  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | 8 m                      | 08°12.2′N 78°53.7′E               | 78.895000, 8.203333  | 78.895000, 8.203333  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | 9 m                      | 07°35.3′N 78°45.7′E               | 78.761667, 7.588333  | 78.761667, 7.588333  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | 10 m                     | 07°21.0′N 78°38.8′E               | 78.646667, 7.350000  | 78.646667, 7.350000  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | 11 m                     | 06°30.8′N 78°12.2′E               | 78.203333, 6.513333  | 78.203333, 6.513333  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | 12 m                     | 05°53.9′N 77°50.7′E               | 77.845000, 5.898333  | 77.845000, 5.898333  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | 13 m                     | 05°00.0′N 77°10.6′E               | 77.176667, 5.000000  | 77.176667, 5.000000  | matches |
| lk-1976-gulf-of-mannar (UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1)    | Point T                  | 04°47.04′N 77°01.40′E             | 77.023333, 4.784000  | 77.023333, 4.784000  | matches |
| lk-1976-bay-of-bengal (UNTS vol. 1049, No. 15804, Article II)                                                | 1 b                      | 10°05.0′N 80°03.0′E               | 80.050000, 10.083333 | 80.050000, 10.083333 | matches |
| lk-1976-bay-of-bengal (UNTS vol. 1049, No. 15804, Article II)                                                | 1 ba                     | 10°05.8′N 80°05.0′E               | 80.083333, 10.096667 | 80.083333, 10.096667 | matches |
| lk-1976-bay-of-bengal (UNTS vol. 1049, No. 15804, Article II)                                                | 1 bb                     | 10°08.4′N 80°09.5′E               | 80.158333, 10.140000 | 80.158333, 10.140000 | matches |
| lk-1976-bay-of-bengal (UNTS vol. 1049, No. 15804, Article II)                                                | 2 b                      | 10°33.0′N 80°46.0′E               | 80.766667, 10.550000 | 80.766667, 10.550000 | matches |
| lk-1976-bay-of-bengal (UNTS vol. 1049, No. 15804, Article II)                                                | 3 b                      | 10°41.7′N 81°02.5′E               | 81.041667, 10.695000 | 81.041667, 10.695000 | matches |
| lk-1976-bay-of-bengal (UNTS vol. 1049, No. 15804, Article II)                                                | 4 b                      | 11°02.7′N 81°56.0′E               | 81.933333, 11.045000 | 81.933333, 11.045000 | matches |
| lk-1976-bay-of-bengal (UNTS vol. 1049, No. 15804, Article II)                                                | 5 b                      | 11°16.0′N 82°24.4′E               | 82.406667, 11.266667 | 82.406667, 11.266667 | matches |
| lk-1976-bay-of-bengal (UNTS vol. 1049, No. 15804, Article II)                                                | 6 b                      | 11°26.6′N 83°22.0′E               | 83.366667, 11.443333 | 83.366667, 11.443333 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 1                        | 09°38′00″N 95°35′25″E             | 95.590278, 9.633333  | 95.590278, 9.633333  | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 2                        | 09°53′14″N 95°28′00″E             | 95.466667, 9.887222  | 95.466667, 9.887222  | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 3                        | 10°18′42″N 95°16′02″E             | 95.267222, 10.311667 | 95.267222, 10.311667 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 4                        | 10°28′00″N 95°15′58″E             | 95.266111, 10.466667 | 95.266111, 10.466667 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 5                        | 10°44′53″N 95°22′00″E             | 95.366667, 10.748056 | 95.366667, 10.748056 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 6                        | 11°43′17″N 95°26′00″E             | 95.433333, 11.721389 | 95.433333, 11.721389 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 7                        | 12°19′43″N 95°30′00″E             | 95.500000, 12.328611 | 95.500000, 12.328611 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 8                        | 12°54′07″N 95°41′00″E             | 95.683333, 12.901944 | 95.683333, 12.901944 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 9                        | 13°48′00″N 95°02′00″E             | 95.033333, 13.800000 | 95.033333, 13.800000 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 10                       | 13°48′00″N 93°50′00″E             | 93.833333, 13.800000 | 93.833333, 13.800000 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 11                       | 13°34′18″N 93°40′59″E             | 93.683056, 13.571667 | 93.683056, 13.571667 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 12                       | 13°49′11″N 93°08′05″E             | 93.134722, 13.819722 | 93.134722, 13.819722 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 13                       | 13°57′29″N 92°54′50″E             | 92.913889, 13.958056 | 92.913889, 13.958056 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 14                       | 14°00′59″N 92°50′02″E             | 92.833889, 14.016389 | 92.833889, 14.016389 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 15                       | 14°17′42″N 92°24′17″E             | 92.404722, 14.295000 | 92.404722, 14.295000 | matches |
| mm-1986 (UNTS vol. 1484, No. 25390, Articles I and II)                                                       | 16                       | 15°42′50″N 90°14′01″E             | 90.233611, 15.713889 | 90.233611, 15.713889 | matches |
| id-1974-1977-indian-ocean (UNTS vol. 1208, No. 19474, Article I (1 to 4), and No. 19475, Article 2 (R to U)) | 1                        | 06°38.5′N 94°38.0′E               | 94.633333, 6.641667  | 94.633333, 6.641667  | matches |
| id-1974-1977-indian-ocean (UNTS vol. 1208, No. 19474, Article I (1 to 4), and No. 19475, Article 2 (R to U)) | 2                        | 06°30.0′N 94°32.4′E               | 94.540000, 6.500000  | 94.540000, 6.500000  | matches |
| id-1974-1977-indian-ocean (UNTS vol. 1208, No. 19474, Article I (1 to 4), and No. 19475, Article 2 (R to U)) | 3                        | 06°16.2′N 94°24.2′E               | 94.403333, 6.270000  | 94.403333, 6.270000  | matches |
| id-1974-1977-indian-ocean (UNTS vol. 1208, No. 19474, Article I (1 to 4), and No. 19475, Article 2 (R to U)) | 4                        | 06°00.0′N 94°10.3′E               | 94.171667, 6.000000  | 94.171667, 6.000000  | matches |
| id-1974-1977-indian-ocean (UNTS vol. 1208, No. 19474, Article I (1 to 4), and No. 19475, Article 2 (R to U)) | R                        | 05°25′20″N 93°41′12″E             | 93.686667, 5.422222  | 93.686667, 5.422222  | matches |
| id-1974-1977-indian-ocean (UNTS vol. 1208, No. 19474, Article I (1 to 4), and No. 19475, Article 2 (R to U)) | S                        | 04°27′34″N 92°51′17″E             | 92.854722, 4.459444  | 92.854722, 4.459444  | matches |
| id-1974-1977-indian-ocean (UNTS vol. 1208, No. 19474, Article I (1 to 4), and No. 19475, Article 2 (R to U)) | T                        | 04°18′31″N 92°43′31″E             | 92.725278, 4.308611  | 92.725278, 4.308611  | matches |
| id-1974-1977-indian-ocean (UNTS vol. 1208, No. 19474, Article I (1 to 4), and No. 19475, Article 2 (R to U)) | U                        | 04°01′40″N 92°23′55″E             | 92.398611, 4.027778  | 92.398611, 4.027778  | matches |
| id-1977-andaman-sea (UNTS vol. 1208, No. 19475, Article 1, and No. 19476, Article I)                         | 1                        | 06°38.5′N 94°38.0′E               | 94.633333, 6.641667  | 94.633333, 6.641667  | matches |
| id-1977-andaman-sea (UNTS vol. 1208, No. 19475, Article 1, and No. 19476, Article I)                         | K                        | 07°02′24″N 94°55′37″E             | 94.926944, 7.040000  | 94.926944, 7.040000  | matches |
| id-1977-andaman-sea (UNTS vol. 1208, No. 19475, Article 1, and No. 19476, Article I)                         | N                        | 07°40′06″N 95°25′45″E             | 95.429167, 7.668333  | 95.429167, 7.668333  | matches |
| id-1977-andaman-sea (UNTS vol. 1208, No. 19475, Article 1, and No. 19476, Article I)                         | O                        | 07°46′06″N 95°31′12″E             | 95.520000, 7.768333  | 95.520000, 7.768333  | matches |
| id-1977-andaman-sea (UNTS vol. 1208, No. 19475, Article 1, and No. 19476, Article I)                         | Trijunction              | 07°47′00″N 95°31′48″E             | 95.530000, 7.783333  | 95.530000, 7.783333  | matches |
| th-1978 (UNTS vol. 1208, No. 19476, Article I, and vol. 1122, No. 17433, Article 1)                          | Trijunction              | 07°47′00″N 95°31′48″E             | 95.530000, 7.783333  | 95.530000, 7.783333  | matches |
| th-1978 (UNTS vol. 1208, No. 19476, Article I, and vol. 1122, No. 17433, Article 1)                          | 1                        | 07°48′00″N 95°32′48″E             | 95.546667, 7.800000  | 95.546667, 7.800000  | matches |
| th-1978 (UNTS vol. 1208, No. 19476, Article I, and vol. 1122, No. 17433, Article 1)                          | 2                        | 07°57′30″N 95°41′48″E             | 95.696667, 7.958333  | 95.696667, 7.958333  | matches |
| th-1978 (UNTS vol. 1208, No. 19476, Article I, and vol. 1122, No. 17433, Article 1)                          | 3                        | 08°09′54″N 95°39′16″E             | 95.654444, 8.165000  | 95.654444, 8.165000  | matches |
| th-1978 (UNTS vol. 1208, No. 19476, Article I, and vol. 1122, No. 17433, Article 1)                          | 4                        | 08°13′47″N 95°39′11″E             | 95.653056, 8.229722  | 95.653056, 8.229722  | matches |
| th-1978 (UNTS vol. 1208, No. 19476, Article I, and vol. 1122, No. 17433, Article 1)                          | 5                        | 08°45′11″N 95°37′42″E             | 95.628333, 8.753056  | 95.628333, 8.753056  | matches |
| th-1978 (UNTS vol. 1208, No. 19476, Article I, and vol. 1122, No. 17433, Article 1)                          | 6                        | 08°48′04″N 95°37′40″E             | 95.627778, 8.801111  | 95.627778, 8.801111  | matches |
| th-1978 (UNTS vol. 1208, No. 19476, Article I, and vol. 1122, No. 17433, Article 1)                          | 7                        | 09°17′18″N 95°36′31″E             | 95.608611, 9.288333  | 95.608611, 9.288333  | matches |
| bd-2014 (RIAA vol. XXXII: award, paragraph 509; technical report, paragraph 23)                              | Delimitation Point 1     | 21°38′40.2″N 89°09′20.0″E         | 89.155556, 21.644500 | 89.155556, 21.644500 | matches |
| bd-2014 (RIAA vol. XXXII: award, paragraph 509; technical report, paragraph 23)                              | Delimitation Point 2     | 21°26′43.6″N 89°10′59.2″E         | 89.183111, 21.445444 | 89.183111, 21.445444 | matches |
| bd-2014 (RIAA vol. XXXII: award, paragraph 509; technical report, paragraph 23)                              | Delimitation Point 3     | 21°07′44.8″N 89°13′56.5″E         | 89.232361, 21.129111 | 89.232361, 21.129111 | matches |
| bd-2014 (RIAA vol. XXXII: award, paragraph 509; technical report, paragraph 23)                              | End of the geodetic line | 16°43′28.77187″N 89°25′54.39092″E | 89.431775, 16.724659 | 89.431775, 16.724658 | matches |

## Simulations (simulated data only)

All 14 were stepped through in a real browser at 1366x768, with the permanent
"SIMULATION — NOT LIVE MARINE DATA" label; 2 and 9 also at 390x844; Kannada and Tamil
on 5 and 7.

| #   | Scenario                        | Result                                                              |
| --- | ------------------------------- | ------------------------------------------------------------------- |
| 1   | Far from any boundary           | no warning, no all-clear                                            |
| 2   | Approaching a boundary          | notice from 9.5 km (under 30 min away), stronger at 2 km, each once |
| 3   | Approaching a restriction       | warning escalates (checked by API; no screenshot)                   |
| 4   | Moving away                     | eases, then ends at 13 km                                           |
| 5   | Possible crossing               | "may have crossed", from the second fix past the line               |
| 6   | GPS uncertain                   | says once that the side cannot be told                              |
| 7   | Inside a restricted area        | "inside", warned                                                    |
| 8   | Fishing zone in restricted area | line A excluded, line B kept                                        |
| 9   | Route around                    | 36 km by sea, avoiding the area                                     |
| 10  | No safe route                   | "No route offered"                                                  |
| 11  | Expired restriction             | no warning                                                          |
| 12  | Connection lost                 | "not checked"                                                       |
| 13  | Boundary data missing           | says not loaded, gives no distance                                  |
| 14  | Sources disagree                | says so; nearer line used                                           |

No simulated row reached the database (no TEST AREA zones, safety monitors, shares or
reports). Screenshots: `docs/screenshots/phase-8c1/` (`SIMULATED-*`).

## Application checks (isolated servers, real providers)

Checked by API and browser: Rameswaram (English, Kannada, Tamil), Thoothukudi, Chennai,
Kochi, Visakhapatnam, Port Blair, Mangaluru, a simulated GPS fix near the line, an 8 km
accuracy fix, GPS refused then a harbour by hand, language switching, backend down then
"Try again". Sir Creek, Dhanushkodi and Jakhau are **not in the place list**: the app
asks which place. Screenshots `chat-*`. The log held no coordinates.

## Tests and checks

- Backend: 1255 passed, 0 failed, 0 skipped (database suites required).
- Frontend: 249 passed.
- Typecheck, lint, Prettier: pass. Shared, backend and frontend builds: pass.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilities.
- With the demo servers running, up to three database tests hit the 10 s limit; all
  pass on a quiet machine. One accounts test now allows 30 s. No assertion changed.

## CI changes

`.github/workflows/ci.yml`: database `saagardrishti_ci_test`, `db:assert-test`,
`REQUIRE_DATABASE_TESTS=true`, and a failure on any skipped test. **Not run on GitHub.**
Differences from the local run: Ubuntu and Node 22 there, Windows here; the PostGIS
image version may differ; a slower runner could hit the 10 s test limit.

## Performance (local database, 30 runs, cache cleared each run)

| Check                   | First   | Median | p95    |
| ----------------------- | ------- | ------ | ------ |
| Geofence check          | 1445 ms | 532 ms | 770 ms |
| Zone survey, 60 km      | 991 ms  | 474 ms | 617 ms |
| Boundary layer load     | 108 ms  | 99 ms  | 210 ms |
| Areas crossed by a path | 819 ms  | 5 ms   | 15 ms  |
| Safety-watch track      | 45 ms   | 14 ms  | 27 ms  |

Nearest-line and intersection queries use the GiST index (0.7 ms and 6.5 ms). Simulation
API responses took 0.1–1.2 s. The zone survey is the slow part (cause not profiled).
The hosted database was not measured and is likely slower.

## Remaining limitations

- No authoritative boundary or restricted-area data; nothing enforces anything.
- Protected areas are approximate circles with no rules.
- Routes keep 2.5 km from land but no margin from a closed area (about 250 m in the demo).
- The OpenStreetMap basemap draws its own boundary lines, not from this app.
- Where sources conflict, the map draws one line and measures to the nearer.
- Ten-language wording is not reviewed by native speakers.
- No Maldives or Pakistan line; no seasonal or port restrictions; no background tracking.

## Demonstration (zero cost)

With local PostgreSQL running, from the repository root:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\geofence-demo.ps1
```

It creates `saagar_demo_test` if needed, checks it is local and test-named, migrates,
seeds, imports the lines, then starts the API on 4100 and the app on
`http://127.0.0.1:3100/simulation`. `-SetupOnly` was run successfully; the server start
uses the same commands as this verification but was not run through the script. Stop any
server already on 3100 or 4100 first. The first setup takes a few minutes.

## Readiness

| Use                       | Verdict                                                                  |
| ------------------------- | ------------------------------------------------------------------------ |
| Local development         | Ready                                                                    |
| SIH demonstration         | Ready, using the labelled simulation                                     |
| Public research prototype | Not yet: apply migration 015 after review, run CI, have wording reviewed |
| Real-world marine use     | Not suitable                                                             |
