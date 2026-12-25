# Local setup (Windows)

This gets SaagarDrishti running on a Windows machine with a normal PostgreSQL
install, or with Supabase instead of a local database. Commands are for
PowerShell; they work the same in Git Bash apart from `copy` (use `cp`).

## 1. Requirements

- **Node.js 20.9+** (22 LTS recommended): <https://nodejs.org>
- **One database**, either:
  - local **PostgreSQL 16 + PostGIS** (section 2), or
  - a free **Supabase** project (section 3).
- Optional: a **Gemini** and/or **Groq** API key (section 4).

## 2. Local PostgreSQL + PostGIS

1. Download the PostgreSQL 16 installer for Windows from
   <https://www.postgresql.org/download/windows/> (EDB installer). Keep the
   default port **5432** and note the password you set for `postgres`.
2. When the installer finishes it offers **Stack Builder**. Open it, pick your
   PostgreSQL 16 server, then **Spatial Extensions → PostGIS 3.x Bundle** and
   install it. (If you skipped it, run Stack Builder from the Start menu.)
3. Create the database and user. Open **SQL Shell (psql)** from the Start menu,
   log in as `postgres`, and run:

   ```sql
   CREATE USER saagar WITH PASSWORD 'saagar';
   CREATE DATABASE saagardrishti OWNER saagar;
   \c saagardrishti
   CREATE EXTENSION IF NOT EXISTS postgis;
   ```

   The extension is created here as the superuser because a normal user may
   not be allowed to; the first migration then finds it already present.

4. In `backend/.env`:

   ```
   DATABASE_URL=postgresql://saagar:saagar@localhost:5432/saagardrishti
   DATABASE_SSL=false
   ```

**Portable option (no installer, no admin rights).** Unzip the EDB
"binaries" zip for PostgreSQL 16 and the PostGIS bundle
(`postgis-bundle-pg16-*x64.zip` from download.osgeo.org) into one folder,
copying the bundle's `bin`, `lib`, `share` and `gdal-data` over `pgsql`. Run
`initdb` once, then start the server whenever you need it. It is not a Windows
service, so after a reboot start it again:

```powershell
& "$env:LOCALAPPDATA\saagardrishti-pg\pgsql\bin\pg_ctl.exe" -D "$env:LOCALAPPDATA\saagardrishti-pg\data" -l "$env:LOCALAPPDATA\saagardrishti-pg\pg.log" -o "-p 5432" start
```

## 3. Supabase Free (instead of a local database)

1. Create a project at <https://supabase.com/dashboard> (region Mumbai). Use a
   database password of letters and digits only: other characters have to be
   percent-encoded in the URI.
2. **Database → Extensions**: enable `postgis`, in the `extensions` schema
   (the first migration also tries `CREATE EXTENSION IF NOT EXISTS postgis`).
3. **Connect** (top bar) → **Connection string** → **Session pooler** (port
   5432, not the transaction pooler on 6543) → copy the URI. Replace the whole
   of `[YOUR-PASSWORD]`, square brackets included, with the password.
4. The certificate is already in the project: `backend/prod-ca-2021.crt`, Supabase's
   public one. If your project uses another, download it from **Project Settings →
   Database → SSL Configuration** into the same folder.
5. In `backend/.env`:

   ```
   DATABASE_URL=postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
   DATABASE_SSL=true
   DATABASE_SSL_CA=prod-ca-2021.crt
   ```

6. `npm run db:migrate`, `npm run db:seed`, `npm run db:seed:geo`.

The app does not use Supabase's own client libraries, Auth or Data API: the
browser talks only to this API, which connects to the database as its owner
and does its own sign-in. Migration 013 turns row-level security on for every
table and removes the `anon`/`authenticated` grants, so the project's
publishable key reads nothing (a request answers `permission denied`). A new
table needs `ENABLE ROW LEVEL SECURITY` in its own migration.

Free-tier projects pause after a week without activity; resume them from the
dashboard. Keep the connection string out of Git — it is a password. Tests
never use it: database tests run only against `TEST_DATABASE_URL`.

## 3a. Sign-in: Google and email (optional)

Without these, the app still runs: people use it signed out, and the sign-in
page says which ways are switched off. Settings go in `backend/.env` (see
`backend/.env.example` for every line).

**Google** — <https://console.cloud.google.com/> → new project → **APIs &
Services → OAuth consent screen** (External; app name, your email) →
**Credentials → Create credentials → OAuth client ID** → Web application →
under **Authorised JavaScript origins** add `http://localhost:3000` (and the
real web address later). Copy the **Client ID** into `GOOGLE_CLIENT_ID`. The
client secret is not used; keep it out of the project.

**Email** — for the confirmation and reset links. With Brevo's
free plan: confirm an address under "Senders", create an SMTP key under "SMTP &
API", then set `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=2525`, `SMTP_USER`
(the login shown there), `SMTP_PASS` (the SMTP key, not an API key) and
`MAIL_FROM` (the confirmed address). Set `APP_URL` to the web app's address so
links open it. Any other mail service that speaks SMTP works the same way.

## 4. AI models (optional)

Without any key the platform still works: queries are planned by rules and
answers are written in English. A key adds model planning and answers in the
user's own language.

| Provider | Get a key                            | Settings in `backend/.env`       |
| -------- | ------------------------------------ | -------------------------------- |
| Gemini   | <https://aistudio.google.com/apikey> | `GEMINI_API_KEY`, `GEMINI_MODEL` |
| Groq     | <https://console.groq.com/keys>      | `GROQ_API_KEY`, `GROQ_MODEL`     |

`LLM_PROVIDER=gemini` (default) tries Gemini first and Groq if Gemini fails;
`LLM_PROVIDER=groq` reverses that. Each answer's **Agents** tab (open the app with `?dev=1`) says which one
actually wrote it, or that the deterministic writer did. `GET /health` lists
the configured chain.

Keys live only in `backend/.env`. Never put one in `frontend/.env.local`:
anything named `NEXT_PUBLIC_*` is shipped to every browser.

If Gemini keeps falling back, the model id is usually stale:

```powershell
cd backend
npm run models:list
```

## 5. Install and run

Backend (terminal 1):

```powershell
cd backend
npm install
copy .env.example .env
# edit .env: DATABASE_URL, and optionally GEMINI_API_KEY / GROQ_API_KEY
npm run db:migrate
npm run db:seed
npm run db:seed:geo
npm run dev
```

Frontend (terminal 2):

```powershell
cd frontend
npm install
copy .env.example .env.local
npm run dev
```

Open <http://localhost:3000>. <http://localhost:4000/health> should report
`"database": "up"` and `"postgis": "up"`.

`npm install` inside either folder installs through the repository's npm
workspace, so the shared types package is linked automatically, and `npm run
dev` builds it first.

## 6. Checks

```powershell
npm run format:check; npm run lint; npm run typecheck; npm test; npm run build
```

Run them from the repository root; `.github/workflows/ci.yml` runs the same.

The database tests need PostGIS and are skipped by default. Use a separate test
database, never the one with your data:

```powershell
cd backend
$env:TEST_DATABASE_URL = "<a migrated and seeded test database>"
npx vitest run
```

## 7. Commands

Each side has its own scripts (`cd backend` or `cd frontend`). From the
repository root:

| Script                                         | What it does                                     |
| ---------------------------------------------- | ------------------------------------------------ |
| `npm run dev`                                  | Shared watch + backend (tsx watch) + frontend    |
| `npm run dev:backend` / `npm run dev:frontend` | Run one side only                                |
| `npm run build`                                | Builds shared → backend → frontend, in order     |
| `npm run typecheck`                            | `tsc --noEmit` across every workspace            |
| `npm test`                                     | Vitest suites in `backend/` and `frontend/`      |
| `npm run lint`                                 | ESLint, for mistakes rather than style           |
| `npm run format` / `format:check`              | Prettier                                         |
| `npm run db:migrate`                           | Apply pending migrations                         |
| `npm run db:seed`                              | Coastal reference points (safe to re-run)        |
| `npm run db:seed:geo`                          | Coastline + maritime zones (safe to re-run)      |
| `npm run db:reset`                             | Drop, re-migrate, re-seed (**development only**) |
| `npm run models:list`                          | List Gemini models your key can call             |
| `npm run clean`                                | Remove build output                              |

## 8. Running without an AI key

The platform is fully functional with no `GEMINI_API_KEY` or `GROQ_API_KEY`:

|                 | With a key                          | Without             |
| --------------- | ----------------------------------- | ------------------- |
| Query planning  | LLM, widened from the rule baseline | Deterministic rules |
| Agents and data | Identical                           | Identical           |
| Hazard scoring  | Identical                           | Identical           |
| Answer content  | Identical facts                     | Identical facts     |
| Answer language | User's own language                 | User's own language |

Every reply records which path produced it — Gemini, Groq or the
deterministic writer — visible in the **Agents** tab (add `?dev=1` to the address). `LLM_PROVIDER` picks
which model is tried first; if it fails (quota, timeout, outage) the other is
tried, then the deterministic writer. A failure is never reported as success.

Google's model line changes often, and a stale model id is the usual reason the
language path falls back. After adding a key:

```bash
npm run models:list     # prints exactly which models your key can call
```

Then set `GEMINI_MODEL` to one of them.

## 9. Troubleshooting

| Symptom                                | Fix                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------ |
| `extension "postgis" is not available` | Install PostGIS via Stack Builder, or use Supabase — see section 3       |
| Health shows `"postgis": "down"`       | Run `npm run db:migrate`                                                 |
| `Spatial tables are missing`           | Run `npm run db:migrate && npm run db:seed`                              |
| Empty map, no harbours                 | Run `npm run db:seed`                                                    |
| No boundaries on the map               | Run `npm run db:seed:geo`                                                |
| Replies are English despite a locale   | No `GEMINI_API_KEY`/`GROQ_API_KEY`; see section 8                        |
| Language path silently falls back      | Run `npm run models:list` and fix `GEMINI_MODEL`                         |
| "INCOIS PFZ could not be retrieved"    | Expected until `INCOIS_PFZ_WFS_URL` is set — see `DATA_SOURCES.md`       |
| `Cannot reach the API` banner          | Start the backend, or set `NEXT_PUBLIC_API_URL` in `frontend/.env.local` |
| Migration checksum error               | You edited an applied migration. Add a new one, or `npm run db:reset`    |
