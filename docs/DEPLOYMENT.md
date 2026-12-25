# Deployment

How to put SaagarDrishti on a server, check it, watch it and undo it.

**Status:** this setup has been built and run on one Windows machine. It has not
been tried on a hosted server. Use a staging address first. The platform is a
research prototype: do not offer it to people who will go to sea on its word.

## The parts

| Part     | Suggested place                   | Settings                                                                     |
| -------- | --------------------------------- | ---------------------------------------------------------------------------- |
| Database | Supabase Free, or any PostGIS 3   | `backend/migrations/`                                                        |
| Backend  | Any Node.js 20.9+ host, or Render | [`render.yaml`](../render.yaml)                                              |
| Frontend | Vercel, or any Next.js host       | [`frontend/vercel.json`](../frontend/vercel.json), root directory `frontend` |

Free plans change, sleep when idle and have limits. Read the current terms of
each before relying on it. Open-Meteo's free service is for non-commercial use,
and the public OpenStreetMap tile server is not meant for heavy traffic: choose
other providers (`NEXT_PUBLIC_MAP_TILE_URL`) before the app grows.

## First release

1. **Database.** Create it, allow the `postgis` extension, and keep the
   connection string out of Git.
2. **Tables and reference data.** Run this from your own computer, with
   `DATABASE_URL` and `DATABASE_SSL=true` pointing at the new database:

   ```bash
   npm ci
   npm run build -w @saagardrishti/backend
   npm run db:deploy -w @saagardrishti/backend
   ```

   It applies new migrations, the harbour list, and the coastline with its
   approximate zones. Running it again is safe. `db:reset` deletes everything
   and is refused when `NODE_ENV=production`.

3. **Backend.** Create the service from `render.yaml`, or by hand with the same
   values. The important ones:

   | Variable             | Value                                                                            |
   | -------------------- | -------------------------------------------------------------------------------- |
   | `NODE_ENV`           | `production`                                                                     |
   | `API_PORT`           | The port the host expects                                                        |
   | `JWT_SECRET`         | A long random value. The server refuses to start without it                      |
   | `DATABASE_URL`       | With `DATABASE_SSL=true`, and `DATABASE_SSL_CA` so that the server is verified   |
   | `CORS_ORIGINS`       | The frontend's exact address. Never `*`                                          |
   | `TRUST_PROXY`        | How many proxies stand in front: `1` for the host's own, `2` with the frontend's |
   | `ADMIN_TOKEN`        | Opens the manual warning refresh. Leave it out to keep that closed               |
   | `INCOIS_PFZ_WFS_URL` | See [DATA_SOURCES.md](DATA_SOURCES.md)                                           |

4. **Frontend.** Set `API_PROXY_TARGET` to the backend's address and leave
   `NEXT_PUBLIC_API_URL` empty. The browser then talks to one site only, so
   signed-out chats work in every browser.

### What the free plans allow

Read on 25 December 2026; check again before relying on it.

- **Render free: 512 MB and a tenth of a processor.** Enough to show the app to a
  few people at a time. A question needs about a quarter of a second of a laptop's
  processor, so there it takes seconds, and a crowd waits in line.
- **It sleeps after 15 minutes without a visitor** and takes about a minute to
  wake. Open the site a few minutes before showing it.
- **It cannot send email through Gmail.** Ports 25, 465 and 587 are blocked, so
  sign-up by password and password reset need a mail service that listens on 2525,
  such as Brevo (SETUP.md, 3a).
  Google sign-in and signed-out use work without any.
- **The region is chosen once.** `render.yaml` names Frankfurt because the database
  is in eu-central-1. For a database elsewhere, change it before the first deploy.
- **Supabase's session pooler shares a small number of connections** between
  everything that uses the database. Each running backend takes up to
  `DATABASE_POOL_MAX` (10). A laptop left running with the live `.env` takes them
  from the live site, so give it `DATABASE_POOL_MAX=3`, or a database of its own.

## Release checklist

Do this on staging, then again after each release.

- [ ] CI is green for the commit being released.
- [ ] A database backup was taken today (see below).
- [ ] `npm run db:deploy` ran without errors.
- [ ] `/health/ready` answers 200, and `/health` lists the expected models.
- [ ] The backend's start-up log has no warnings about settings.
- [ ] The dashboard shows the warning feed as read, with a recent time.
- [ ] Two different browsers, both signed out, cannot see each other's chats.
- [ ] The map, the satellite view and Google sign-in work in the browser, with no
      "Content Security Policy" message in its console: a new outside address has to
      be allowed in `frontend/next.config.ts`.
- [ ] Twenty quick requests from one phone do not slow down another: if they do,
      `TRUST_PROXY` is wrong.
- [ ] "Waves near Kochi tomorrow?" names Kochi, and "near Atlantis" asks.
- [ ] Route and go/no-go answers still show the safety disclaimer.
- [ ] No key, password or private report is in the commit.

## After the server has been asleep

A free host stops the backend when nobody uses it, and the official warnings
are not refreshed meanwhile. On waking, the backend reads the feed after about
five seconds. Until that succeeds, a reading more than an hour old is shown as
**out of date** or **not checked**, never as "no warnings". A warning issued and
withdrawn while the server slept may never be seen, and the app reports the gap.

People who depend on the watch need a server that does not sleep.

## Watching it

There is no paid monitoring. The least that should be in place:

- A free uptime checker on `GET /health/ready`, every five minutes, sending
  email to whoever is on duty. It answers 503 when the database is down.
- A daily look at `/dashboard`: when the warnings were last read, how many
  entries could not be, and which sources fail.
- The host's log, searched for `"level":50` (errors) and `Alert poll failed`.
  Every response carries an `X-Request-Id` that also appears in the log.

An outage of the warning feed is a safety event, not only a technical one.

## Backup and restore

The database holds accounts, chats and community reports. Official data can be
fetched again. Free database plans may include no backups, so take your own:

```bash
pg_dump --format=custom --no-owner --file=saagardrishti-$(date +%F).dump "$DATABASE_URL"
```

Take one daily and before each release. The file holds personal data: encrypt it,
keep it out of Git, and delete it after 30 days.

Practise the restore into an empty database, never over the live one:

```bash
createdb saagardrishti_restore
psql -d saagardrishti_restore -c 'CREATE EXTENSION IF NOT EXISTS postgis'
pg_restore --no-owner --dbname=saagardrishti_restore saagardrishti-2026-01-31.dump
```

Then start a backend against the copy and check `/health/ready`, a sign-in and
an old chat. Only after that point the real backend at it.

## Undoing a release

Redeploy the previous commit. Migrations only go forward and add to what is
there, so the earlier code keeps working with the newer tables. If data was
damaged, restore the backup into a new database as above.
