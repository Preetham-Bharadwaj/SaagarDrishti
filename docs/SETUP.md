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

1. Create a project at <https://supabase.com/dashboard>.
2. **Database → Extensions**: enable `postgis` (the first migration also tries
   `CREATE EXTENSION IF NOT EXISTS postgis`).
3. **Connect** (top bar) → **Session pooler** → copy the URI and put your
   database password into it.
4. In `backend/.env`:

   ```
   DATABASE_URL=postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
   DATABASE_SSL=true
   ```

Free-tier projects pause after a week without activity; resume them from the
dashboard. Keep the connection string out of Git — it is a password.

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
