# Browser audit of the interface

Written for: the SaagarDrishti team. 19 December 2026.

The running app was opened in Chrome (driven by Playwright, headless) at 1920×1080,
1366×768, 768×1024, 390×844 and 360×800. Its API calls went to a separate test
backend and a separate test database. GPS positions were simulated. No real phone and
no boat was used. The app has a light theme only.

Screenshots: [docs/screenshots/audit](screenshots/audit).

## Faults found and fixed

| #   | Severity | What happened                                                                                                                   | Cause                                                 | Fix                                                                           |
| --- | -------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| 1   | High     | After choosing Mangalore, the Chennai route, zone and sea reading stayed                                                        | Picking a harbour only moved the position             | Route, zone and the old answer's hold on the map go with the old place        |
| 2   | High     | After an answer about Chennai, "waves today" still showed "Zone 46 · 702 km"                                                    | The chosen zone was never let go                      | It is cleared by the next answer about the user's own sea                     |
| 3   | High     | "Conditions look favourable" stood over "I couldn't read the official sea bulletin"                                             | The chip looked at one feed only                      | It needs the bulletins to have been read too                                  |
| 4   | High     | "Help me return to shore" answered for tomorrow                                                                                 | Follow-ups inherited the last day                     | The way home is always for now                                                |
| 5   | High     | "Am I near restricted waters?" was read as a town called "restricted"                                                           | Word missing from the not-a-town list                 | Read as the boundary question it is                                           |
| 6   | Medium   | "From Mangalore Port" was answered from the GPS position 24 km off it                                                           | Places within 30 km counted as the same               | "From X" means X                                                              |
| 7   | Medium   | A trip kept from an earlier visit was drawn as if live, "Route to Zone 1"                                                       | It was restored like a new route                      | "Saved trip from Chennai Port", not drawn until opened, dropped when far away |
| 8   | Medium   | "I am in Bengaluru" got "I do not know a coastal place…", with a similar name offered                                           | No idea of inland cities                              | Says it is not on the coast and offers real harbours                          |
| 9   | Medium   | "What happens if the fishing-zone source is unavailable?" got a list of zones                                                   | Not recognised (English wording only, even now)       | Explains what the app does                                                    |
| 10  | Medium   | Refusing GPS closed the window with no word, and a picked harbour was lost                                                      | The dialog closed at once; the error reset everything | Reason shown beside the harbour list; the harbour is kept                     |
| 11  | Medium   | On a phone, a report button without sign-in seemed dead                                                                         | The notice was below the fold                         | Shown above the buttons, scrolled into view                                   |
| 12  | Medium   | "Safety watch on" while the position could not be read                                                                          | The chip knew only on and off                         | Says nothing near you is being checked                                        |
| 13  | Medium   | Satellite pictures that failed to load were explained as cloud                                                                  | Failures were not noticed                             | "Could not be read"                                                           |
| 14  | Medium   | The trip plan covered the route it was about                                                                                    | Leaflet drops a move asked for during a zoom          | The map is fitted again when the zoom ends                                    |
| 15  | Medium   | Phone: greeting pushed the four actions out of view; the zone card hid the whole map                                            | Sizes                                                 | Two compact columns; a short card while the sheet is open                     |
| 16  | Medium   | Tapping a Hindi or Tamil button put an English question in the chat                                                             | The fixed English query was shown                     | Shown by its label                                                            |
| 17  | Low      | "Can I go fishing today?" was sent as "Is it safe…", so it got no direct answer                                                 | Wording of the query                                  | The same question is sent                                                     |
| 18  | Low      | The same action twice: "Check today's sea", a second "Help me return to shore" in Safety, and "Ask next" repeating the question | —                                                     | Each is offered once                                                          |
| 19  | Low      | Cut placeholder and place name, double outline, "Warnings: 0" read out                                                          | —                                                     | Fixed                                                                         |

Each fix has a test, except where it is only visual (15, the cut-off text in 19) or where
the test covers the wording but not the picture server itself (13, tried in the browser):
`backend/tests/orchestration.test.ts`, `backend/tests/understanding.test.ts`, and in
`frontend/tests`: `audit`, `tripPage`, `redesign` and `map`.

## Suspected, and not a fault

- Two sets of quick actions: the chips and the cards are never in view together.
- Duplicate navigation on phones: the tabs are for desktop only.
- Community report buttons appear once. Grouped zones are groups, not duplicates.

## What was tried

| Area                                       | Result                                                                                                                            |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| The twelve questions                       | All answered for the right place and day; text, cards and map agreed                                                              |
| Ask, Map, Community, Safety                | Work by click at desktop and 390 px; the chat is kept                                                                             |
| Ten languages at 360 px                    | No overflow; every answer in its own script. Not reviewed by native speakers                                                      |
| Safety watch                               | Starts after consent, stops at once, says what it could not check                                                                 |
| Warnings feed down (simulated)             | "Warnings could not be loaded. This does not mean the sea is safe"                                                                |
| Official warning (TEST row, test database) | Banner, chip, map area, answer and route all showed it; "seen" did not remove it                                                  |
| Emergency help                             | Numbers at once, position from the recent fix                                                                                     |
| Community, signed out                      | Asks to sign in                                                                                                                   |
| Community, signed in (test account)        | Four reports posted; sharing needs consent; stopping removed the stored row                                                       |
| Chat ownership                             | A second browser got 404 reading and posting to another person's chat                                                             |
| Voice                                      | The mic button explains a refused permission, and read-aloud starts. Recognition was **not** tested: there was no real microphone |

## Map layers (Mangaluru)

| Layer             | Shown                           | Time and unit       | When it cannot be read (simulated) |
| ----------------- | ------------------------------- | ------------------- | ---------------------------------- |
| Wind              | Arrows, figures, motion         | Forecast hour, km/h | "Could not be read"                |
| Waves             | Figures                         | Forecast hour, m    | "Could not be read"                |
| Sea temperature   | Figures                         | Forecast hour, °C   | "Could not be read"                |
| Currents          | Arrows, figures                 | Forecast hour, km/h | "Could not be read"                |
| Chlorophyll       | NASA picture                    | Date of the picture | "Could not be read" (fixed)        |
| Warnings          | None in force; TEST row drawn   | —                   | "Could not be read"                |
| Fishermen reports | None nearby                     | —                   | "Could not be read"                |
| Boundaries        | Seven lines, marked approximate | —                   | Not simulated                      |

## Speed (development server, this computer)

First map tiles after about 3 s, zones at about the same time. 13 API calls to open the
page and none while it stood idle for 20 s. 60 frames a second at rest. No console errors
on the home page. Not measured on a real phone or a slow network.

## Still open

- The IMD bulletin could not be read during the audit, so answers say so.
- Google sign-in: the console said this origin is not allowed for the client ID. Add
  `http://localhost:3000` under "Authorised JavaScript origins" in Google Cloud.
- No official international boundary line is loaded, and the app says so.
- Signing in or changing the language starts a new chat.
- On a 360 px phone the fixed safety note takes three or four lines in some languages.
