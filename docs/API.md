# API reference

Base URL: `http://localhost:4000`

## Health

| Method | Path            | Notes                                                           |
| ------ | --------------- | --------------------------------------------------------------- |
| `GET`  | `/health`       | Always 200; reports database, PostGIS and language-model status |
| `GET`  | `/health/ready` | 200 when usable, 503 otherwise (readiness probe)                |

## Chat

| Method | Path                                 | Notes                                                           |
| ------ | ------------------------------------ | --------------------------------------------------------------- |
| `POST` | `/api/v1/chat/sessions`              | `{ title?, locale? }` → `201 { session }`                       |
| `GET`  | `/api/v1/chat/sessions?limit=50`     | Most recently updated first                                     |
| `GET`  | `/api/v1/chat/sessions/:id`          | 404 when unknown                                                |
| `GET`  | `/api/v1/chat/sessions/:id/messages` | Oldest first                                                    |
| `POST` | `/api/v1/chat/messages`              | `{ sessionId, content, location? }` → runs the full agent graph |

## Geo

| Method | Path                                              | Notes                                  |
| ------ | ------------------------------------------------- | -------------------------------------- |
| `GET`  | `/api/v1/geo/features?bbox=&kind=&limit=`         | GeoJSON FeatureCollection              |
| `GET`  | `/api/v1/geo/features/nearby?lat=&lon=&radiusKm=` | Nearest first, with `distanceKm`       |
| `GET`  | `/api/v1/geo/zones?kind=&simplify=`               | Zone outlines for the map              |
| `GET`  | `/api/v1/geo/geofence?lat=&lon=&radiusKm=`        | Which zones a position sits in or near |

## Marine

| Method | Path                                      | Notes                                                    |
| ------ | ----------------------------------------- | -------------------------------------------------------- |
| `GET`  | `/api/v1/marine/forecast?lat=&lon=&days=` | Marine + atmospheric forecast                            |
| `GET`  | `/api/v1/marine/pfz?lat=&lon=`            | PFZ advisories; always 200, `source` says if unavailable |
| `GET`  | `/api/v1/marine/ocean?lat=&lon=`          | SST and chlorophyll                                      |

## Alerts, routing, dashboard

| Method | Path                                        | Notes                                                                    |
| ------ | ------------------------------------------- | ------------------------------------------------------------------------ |
| `GET`  | `/api/v1/alerts?limit=`                     | Active official alerts with severity counts                              |
| `GET`  | `/api/v1/alerts/nearby?lat=&lon=&radiusKm=` | Alerts affecting a position                                              |
| `POST` | `/api/v1/alerts/refresh`                    | Pull the official feed now                                               |
| `POST` | `/api/v1/route/plan`                        | `{ origin, destination?, destinationName?, mode?: 'return', speedKmh? }` |
| `GET`  | `/api/v1/dashboard`                         | Activity, source health, agent telemetry                                 |
| `GET`  | `/api/v1/dashboard/history`                 | Recent conversations                                                     |

## Safety watch

| Method   | Path                                                  | Notes                                                                      |
| -------- | ----------------------------------------------------- | -------------------------------------------------------------------------- |
| `POST`   | `/api/v1/safety/check`                                | `{ position, source, locatedAt, accuracyM, monitorId? … }`; 12 a minute    |
| `GET`    | `/api/v1/safety/monitors/:id`                         | Last check and what it could not read; 404 for anyone but the watch's user |
| `GET`    | `/api/v1/safety/monitors/:id/alerts`                  | Active alerts with their evidence                                          |
| `POST`   | `/api/v1/safety/monitors/:id/alerts/:aid/acknowledge` | Marks as seen; never removes                                               |
| `DELETE` | `/api/v1/safety/monitors/:id`                         | Stops the watch and forgets it                                             |

## Trip shared with the family

Keys travel in the body, never in an address. `ready` is false until migration 017 has been run, `place` until 018.

| Method | Path                             | Notes                                                                                                                          |
| ------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `GET`  | `/api/v1/family/ready`           | `{ ready, place, record }`; the app hides the feature, its map, or the question about the forecast while false                 |
| `POST` | `/api/v1/family/trips`           | `{ name?, harbour, zone?, backBy }` → `201 { viewKey, ownerKey, trip }`; 20 an hour                                            |
| `POST` | `/api/v1/family/view`            | `{ viewKey }` → `{ trip }`; 404 once it is no longer shared                                                                    |
| `POST` | `/api/v1/family/home`            | `{ ownerKey }`: "I'm back safe". Said twice, the first time stands                                                             |
| `POST` | `/api/v1/family/later`           | `{ ownerKey, backBy }`: another return time, while not back                                                                    |
| `POST` | `/api/v1/family/place`           | `{ ownerKey, fix: { point, accuracyM, ageSeconds } }`: the newest place; `fix: null` erases it                                 |
| `POST` | `/api/v1/family/answer`          | `{ ownerKey, answer }`: `calmer`, `same` or `rougher` than forecast. Counted once for a trip, and only when the trip had `ask` |
| `GET`  | `/api/v1/family/record?harbour=` | `{ record: { harbour, days, answers, counts } }`; `counts` is null below five answers                                          |
| `POST` | `/api/v1/family/end`             | `{ ownerKey }`: stops sharing and forgets the trip                                                                             |

## Errors

Every failure returns the same envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [{ "path": "lat", "message": "Too big: expected number to be <=90" }]
  }
}
```

Codes: `VALIDATION_ERROR` (400), `NOT_FOUND` (404), `RATE_LIMITED` (429),
`DATABASE_UNAVAILABLE` (503), `INTERNAL_ERROR` (500). Every response carries an
`X-Request-Id`, echoed from the request when you send one.
