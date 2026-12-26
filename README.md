<div align="center">

<img src="docs/images/hero.webp" width="100%" alt="SaagarDrishti on a computer and two phones, answering in English, Kannada and Hindi beside a map of the sea" />

# SaagarDrishti

**A multi-agent ocean intelligence platform for India's coast**

Ask about the sea in your own language.
Get fishing zones, weather, warnings and routes on one map, each with its source.

[![Tests](https://github.com/Preetham-Bharadwaj/SaagarDrishti/actions/workflows/ci.yml/badge.svg)](https://github.com/Preetham-Bharadwaj/SaagarDrishti/actions/workflows/ci.yml)
![Languages](https://img.shields.io/badge/languages-10-087F98)
![Agents](https://img.shields.io/badge/AI_agents-7-E08A1E)

### [Open the app](https://saagar-drishti.vercel.app) &nbsp;·&nbsp; [Run it yourself](#run-it-yourself) &nbsp;·&nbsp; [Guides](#guides)

</div>

## What it does

<table>
<tr>
<td align="center" valign="top" width="33%"><img src="docs/images/icon-zones.webp" width="96" alt="" /><br /><b>Fishing zones</b><br />Official INCOIS zones, with distance, waves and wind.</td>
<td align="center" valign="top" width="33%"><img src="docs/images/icon-sea.webp" width="96" alt="" /><br /><b>Sea and weather</b><br />Waves, wind, rain and tide, hour by hour.</td>
<td align="center" valign="top" width="33%"><img src="docs/images/icon-warn.webp" width="96" alt="" /><br /><b>Warnings</b><br />Official alerts, checked for your place and your trip.</td>
</tr>
<tr>
<td align="center" valign="top"><img src="docs/images/icon-route.webp" width="96" alt="" /><br /><b>Sea routes</b><br />Ways out and back that keep off the land.</td>
<td align="center" valign="top"><img src="docs/images/icon-voice.webp" width="96" alt="" /><br /><b>Voice</b><br />Speak, and hear the answer, where your phone has the voice.</td>
<td align="center" valign="top"><img src="docs/images/icon-offline.webp" width="96" alt="" /><br /><b>Offline</b><br />Save a trip and open it with no internet.</td>
</tr>
</table>

<div align="center">

<img src="docs/images/screens.webp" width="100%" alt="Four phones: the first page in Kannada, a cyclone answer in Hindi, a voice conversation in English, and the safety page in Kannada" />

English · हिन्दी · ಕನ್ನಡ · தமிழ் · తెలుగు · മലയാളം · मराठी · ગુજરાતી · বাংলা · ଓଡ଼ିଆ

<sub>Real screens from our tests on 23 to 25 December 2026, some with a test GPS position. Not advice for today.</sub>

</div>

**Try asking**

- "Can I go fishing tomorrow from Malpe?"
- "ಮಲ್ಪೆ ಹತ್ತಿರ ಅಲೆಗಳು ಹೇಗಿವೆ?"
- "Chennai la eppo fishing pogalam?"

## How it works

<img src="docs/images/how-it-works.webp" width="100%" alt="Three layers. Sea data from INCOIS, IMD, NDMA, Open-Meteo, NOAA and GDACS goes to seven agents (fishing zones, weather, ocean, map and risk, routes, community, answer), and you get the answer by chat, voice and map." />

> **One rule above all: it never makes up sea data.**
> If a source can't be read, the answer says so. Missing data never makes a trip look safer.

## Run it yourself

You need **Node.js 22** and **PostgreSQL with PostGIS**, or a free Supabase project. AI keys are optional.

```bash
git clone https://github.com/Preetham-Bharadwaj/SaagarDrishti.git
cd SaagarDrishti
npm install
```

Copy `backend/.env.example` to `backend/.env` and set `DATABASE_URL`. Then:

```bash
npm run db:migrate
npm run db:seed
npm run db:seed:geo
npm run dev
```

Open <http://localhost:3000>. If something goes wrong, see the [setup guide](docs/SETUP.md).

**Built with** Next.js, React, Tailwind CSS, Leaflet, Express, TypeScript, LangGraph.js, Gemini, PostgreSQL and PostGIS.

## Guides

| Guide                                | What is in it                              |
| ------------------------------------ | ------------------------------------------ |
| [Setup](docs/SETUP.md)               | Install, settings, commands, common faults |
| [Architecture](docs/ARCHITECTURE.md) | Agents, safety rules, folders              |
| [Data sources](docs/DATA_SOURCES.md) | Where every number comes from              |
| [Boundaries](docs/GEOFENCING.md)     | Sea borders and restricted areas           |
| [API](docs/API.md)                   | Every address the backend answers          |
| [Deployment](docs/DEPLOYMENT.md)     | Putting it online                          |

## Before you go to sea

> [!WARNING]
> SaagarDrishti is a **research prototype**. It is not a navigation system and no marine authority has approved it.
> Always check the official INCOIS and IMD bulletins, and ask your harbour before you leave.

## Credits

Forecasts by [Open-Meteo](https://open-meteo.com/) (CC BY 4.0), with data from
[MET Norway](https://api.met.no/) (CC BY 4.0) as the backup. Place names from
[GeoNames](https://www.geonames.org/) (CC BY 4.0). Map ©
[OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Coastline from Natural Earth.
Advisories and warnings belong to INCOIS, IMD and NDMA, and are quoted with their source.
[All sources](docs/DATA_SOURCES.md).
