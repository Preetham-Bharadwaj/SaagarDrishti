import { createHash, randomBytes } from 'node:crypto';

import {
  FAMILY_RULES,
  forecastPeak,
  RECORD_RULES,
  type FamilyPlace,
  type FamilyTrip,
  type FamilyTripKeys,
  type ForecastRecord,
  type GeoPoint,
  type SeaAnswer,
} from '@saagardrishti/shared';

import { fetchMarineForecast, fetchWeatherForecast } from '../datasources';
import { query } from '../db/pool';
import { HttpError } from '../utils/httpError';
import { logger } from '../utils/logger';

/**
 * "Tell my family": the trip a fisherman shares by link. It reminds, and calls
 * nobody. What is not known is never "back safe": only his own tap says that. If he
 * turns it on, the newest place of his phone is shown too: one place, never a track.
 */

/** 32 random bytes in base64url. */
const KEY = /^[A-Za-z0-9_-]{43}$/;
/** A trip nobody closed is kept this long: the page must not go quiet on a late boat. */
const KEEP_OPEN_DAYS = 7;
const KEEP_HOME_DAYS = 1;
const KEEP_ANSWERS_DAYS = 365;

const newKey = (): string => randomBytes(32).toString('base64url');
const hashOf = (key: string): Buffer => {
  if (!KEY.test(key)) throw gone();
  return createHash('sha256').update(key).digest();
};
const gone = (): HttpError => HttpError.notFound('This trip is not shared any more');

let ready = false;
let placeReady = false;
let recordReady = false;

/** Whether migration 017 has been run here. Asked again until it has. */
export async function familyReady(): Promise<boolean> {
  if (!ready) {
    const { rows } = await query<{ there: boolean }>(
      `SELECT to_regclass('public.family_trips') IS NOT NULL AS there`,
    );
    ready = rows[0]?.there === true;
  }
  return ready;
}

/** Whether migration 018 has been run here too: the place can be kept. */
export async function familyPlaceReady(): Promise<boolean> {
  if (!placeReady) {
    const { rows } = await query<{ there: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'family_trips'
                         AND column_name = 'went_out') AS there`,
    );
    placeReady = rows[0]?.there === true;
  }
  return placeReady;
}

/** Whether migration 019 has been run here too: the forecast can be asked about. */
export async function familyRecordReady(): Promise<boolean> {
  if (!recordReady) {
    const { rows } = await query<{ there: boolean }>(
      `SELECT to_regclass('public.forecast_answers') IS NOT NULL AS there`,
    );
    recordReady = rows[0]?.there === true;
  }
  return recordReady;
}

async function requireReady(): Promise<void> {
  if (!(await familyReady())) {
    throw new HttpError(503, 'NOT_CONFIGURED', 'Sharing a trip is not set up on this server');
  }
}

interface Row {
  name: string | null;
  harbour: string;
  zone_lat: number | null;
  zone_lon: number | null;
  back_by: Date;
  home_at: Date | null;
  created_at: Date;
  now: Date;
  // Missing until migration 018 has been run.
  seen_lat?: number | null;
  seen_lon?: number | null;
  seen_accuracy_m?: number | null;
  seen_at?: Date | null;
  seen_near?: string | null;
  seen_ashore?: boolean;
  // Missing until migration 019 has been run.
  said_wave_m?: number | null;
  said_wind_kmh?: number | null;
  answered?: boolean;
}
// Every column, so that one query serves a database with and without migration 018.
// `toTrip` picks what goes out: the hashes never do.
const COLUMNS = '*, clock_timestamp() AS now';
const FORGET_PLACE = `seen_lat = NULL, seen_lon = NULL, seen_accuracy_m = NULL, seen_at = NULL,
  seen_near = NULL, seen_ashore = false`;

function toPlace(row: Row): FamilyPlace | null {
  if (typeof row.seen_lat !== 'number' || typeof row.seen_lon !== 'number' || !row.seen_at) {
    return null;
  }
  return {
    point: { latitude: row.seen_lat, longitude: row.seen_lon },
    accuracyM: row.seen_accuracy_m ?? 0,
    at: row.seen_at.toISOString(),
    near: row.seen_near ?? null,
    ashore: row.seen_ashore === true,
  };
}

/** What to ask him about, once he is back from a trip whose forecast was noted. */
function toAsk(row: Row): FamilyTrip['ask'] {
  const { home_at, said_wave_m, said_wind_kmh } = row;
  if (!home_at || typeof said_wave_m !== 'number' || typeof said_wind_kmh !== 'number') return null;
  const gone = home_at.getTime() - row.created_at.getTime();
  return row.answered || gone < RECORD_RULES.shortestTripMs
    ? null
    : { waveM: said_wave_m, windKmh: said_wind_kmh };
}

function toTrip(row: Row | undefined, to: 'owner' | 'family' = 'owner'): FamilyTrip {
  if (!row) throw gone();
  return {
    name: row.name,
    harbour: row.harbour,
    zone:
      row.zone_lat === null || row.zone_lon === null
        ? null
        : { latitude: row.zone_lat, longitude: row.zone_lon },
    sharedAt: row.created_at.toISOString(),
    backBy: row.back_by.toISOString(),
    homeAt: row.home_at?.toISOString() ?? null,
    place: row.home_at ? null : toPlace(row),
    ask: to === 'owner' ? toAsk(row) : null,
    now: row.now.toISOString(),
  };
}

export async function shareTrip(input: {
  name: string | null;
  harbour: string;
  zone: GeoPoint | null;
  backBy: Date;
}): Promise<FamilyTripKeys & { trip: FamilyTrip }> {
  await requireReady();
  const keys = { viewKey: newKey(), ownerKey: newKey() };
  const { rows } = await query<Row>(
    `INSERT INTO family_trips (view_hash, owner_hash, name, harbour, zone_lat, zone_lon, back_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING ${COLUMNS}`,
    [
      hashOf(keys.viewKey),
      hashOf(keys.ownerKey),
      input.name,
      input.harbour,
      input.zone?.latitude ?? null,
      input.zone?.longitude ?? null,
      input.backBy.toISOString(),
    ],
  );
  // Not waited for: a slow forecast must not keep him from sending the link.
  noteLater(keys.ownerKey, input.harbour, input.backBy);
  return { ...keys, trip: toTrip(rows[0]) };
}

const noteLater = (...about: Parameters<typeof noteForecast>): void =>
  void noteForecast(...about).catch((error: unknown) =>
    logger.warn({ err: error }, 'The forecast for a shared trip was not noted'),
  );

/**
 * Keeps what the forecast says for the trip, to ask about it afterwards. Only for a harbour
 * of our own list and only when waves and wind were read for every hour: he is never asked
 * about a figure that nobody gave.
 */
export async function noteForecast(
  ownerKey: string,
  name: string,
  backBy: Date,
  longer = false,
): Promise<void> {
  if (!(await familyRecordReady())) return;
  const { rows } = await query<{ lat: number; lon: number }>(
    `SELECT ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lon
       FROM coastal_features WHERE name = $1`,
    [name],
  );
  const [harbour] = rows;
  if (!harbour || rows.length > 1) return;
  const from = Date.now();
  const to = backBy.getTime();
  const at = { latitude: harbour.lat, longitude: harbour.lon };
  const days = Math.min(7, Math.ceil((to - from) / 86_400_000) + 1);
  const [marine, weather] = await Promise.all([
    fetchMarineForecast(at, days),
    fetchWeatherForecast(at, days),
  ]);
  const waveM = marine.ok
    ? forecastPeak(marine.value.hours, (hour) => hour.waveHeightM, from, to)
    : null;
  const windKmh = weather.ok
    ? forecastPeak(weather.value.hours, (hour) => hour.windSpeedKmh, from, to)
    : null;
  const whole = waveM !== null && windKmh !== null;
  await query(
    // Out for longer than first said: the highest of the whole trip, or nothing at all when
    // any part of it was not read.
    `UPDATE family_trips
        SET said_wave_m = CASE WHEN $4 AND (NOT $5 OR said_wave_m IS NOT NULL)
                               THEN GREATEST(said_wave_m, $2) END,
            said_wind_kmh = CASE WHEN $4 AND (NOT $5 OR said_wind_kmh IS NOT NULL)
                                 THEN GREATEST(said_wind_kmh, $3) END
      WHERE owner_hash = $1 AND home_at IS NULL`,
    [hashOf(ownerKey), waveM, windKmh, whole, longer],
  );
}

/** His answer, counted once for a trip, and what the harbour's answers say with it. */
export async function answerForecast(ownerKey: string, answer: SeaAnswer): Promise<ForecastRecord> {
  await requireRecord();
  const trip = await ownRow(ownerKey);
  if (toAsk(trip)) {
    await query(
      `WITH trip AS (
         UPDATE family_trips SET answered = true
          WHERE owner_hash = $1 AND NOT answered
          RETURNING harbour, said_wave_m, said_wind_kmh
       )
       INSERT INTO forecast_answers (harbour, answer, said_wave_m, said_wind_kmh)
       SELECT harbour, $2, said_wave_m, said_wind_kmh FROM trip`,
      [hashOf(ownerKey), answer],
    );
  }
  return forecastRecord(trip.harbour);
}

/** How often fishermen found the forecast right at a harbour. */
export async function forecastRecord(harbour: string): Promise<ForecastRecord> {
  await requireRecord();
  const { days, fewest } = RECORD_RULES;
  const { rows } = await query<{ answer: SeaAnswer; n: string }>(
    `SELECT answer, count(*) AS n FROM forecast_answers
      WHERE harbour = $1 AND day > current_date - $2::int
      GROUP BY answer`,
    [harbour, days],
  );
  const counts = { calmer: 0, same: 0, rougher: 0 };
  for (const row of rows) counts[row.answer] = Number(row.n);
  const answers = counts.calmer + counts.same + counts.rougher;
  return { harbour, days, answers, counts: answers >= fewest ? counts : null };
}

async function requireRecord(): Promise<void> {
  await requireReady();
  if (!(await familyRecordReady())) {
    throw new HttpError(503, 'NOT_CONFIGURED', 'Asking about the forecast is not set up here');
  }
}

export async function viewTrip(viewKey: string): Promise<FamilyTrip> {
  await requireReady();
  const { rows } = await query<Row>(`SELECT ${COLUMNS} FROM family_trips WHERE view_hash = $1`, [
    hashOf(viewKey),
  ]);
  return toTrip(rows[0], 'family');
}

/** Said twice (a phone that tries again), the first time stands. */
export async function sayHome(ownerKey: string): Promise<FamilyTrip> {
  await requireReady();
  // Once he is back, where he was is nobody's business.
  const forget = (await familyPlaceReady()) ? `, ${FORGET_PLACE}` : '';
  const { rows } = await query<Row>(
    `UPDATE family_trips SET home_at = COALESCE(home_at, now())${forget}
      WHERE owner_hash = $1 RETURNING ${COLUMNS}`,
    [hashOf(ownerKey)],
  );
  return toTrip(rows[0]);
}

export async function comeLater(ownerKey: string, backBy: Date): Promise<FamilyTrip> {
  await requireReady();
  const { rows } = await query<Row>(
    `UPDATE family_trips SET back_by = $2
      WHERE owner_hash = $1 AND home_at IS NULL RETURNING ${COLUMNS}`,
    [hashOf(ownerKey), backBy.toISOString()],
  );
  if (rows[0]) noteLater(ownerKey, rows[0].harbour, backBy, true);
  return toTrip(rows[0]);
}

/** Nearer than this to a harbour is at it. */
const SHORE_M = 2_000;
/**
 * Farther than this from land and from every harbour is out at sea. Well beyond `SHORE_M`,
 * so that a boat that is leaving, or a rough fix, is not taken for one that is back.
 */
const SEA_M = 4_000;
/**
 * A boat that only passes a harbour is not back: two places in a row must be at the shore,
 * this long apart, and no farther from each other than this and their errors explain.
 */
const STILL_M = 50;
const APART_S = 30;

/**
 * Where the phone is now. An older place than the one known changes nothing. The time is
 * given as an age, because a phone's clock may be wrong. The phone's own error always counts
 * against what is claimed: "out at sea" and "at the shore" must hold anywhere within it.
 */
export async function showPlace(
  ownerKey: string,
  fix: { point: GeoPoint; accuracyM: number; ageSeconds: number },
): Promise<FamilyTrip> {
  await requirePlace();
  const { rows } = await query<Row>(
    `WITH seen AS (
       SELECT o.g, $4::int AS error, now() - make_interval(secs => $5) AS at, $4::int <= $6 AS accurate
         FROM (SELECT ST_SetSRID(ST_MakePoint($2::double precision, $3::double precision), 4326)::geography AS g) o
     ), harbour AS (
       SELECT f.name FROM coastal_features f, seen
        WHERE seen.accurate AND ST_DWithin(f.geom, seen.g, $7 - seen.error)
        ORDER BY f.geom <-> seen.g LIMIT 1
     ), spot AS (
       SELECT seen.at, (SELECT name FROM harbour) AS near,
              seen.accurate AND ((SELECT name FROM harbour) IS NOT NULL OR EXISTS (
                SELECT 1 FROM land_areas l WHERE ST_Intersects(l.geom, seen.g))) AS shore,
              seen.accurate AND NOT EXISTS (
                SELECT 1 FROM land_areas l WHERE ST_DWithin(l.geom, seen.g, $8 + seen.error))
              AND NOT EXISTS (
                SELECT 1 FROM coastal_features f WHERE ST_DWithin(f.geom, seen.g, $8 + seen.error)) AS sea
         FROM seen
     ), before AS (
       SELECT EXISTS (
                SELECT 1 FROM coastal_features f WHERE ST_DWithin(f.geom, p.g, $7 - p.error))
              OR EXISTS (SELECT 1 FROM land_areas l WHERE ST_Intersects(l.geom, p.g)) AS shore,
              ST_Distance(p.g, seen.g) <= $9 + sqrt(p.error ^ 2 + seen.error ^ 2)
              AND seen.at >= p.at + make_interval(secs => $10) AS still
         FROM seen, (
           SELECT ST_SetSRID(ST_MakePoint(seen_lon, seen_lat), 4326)::geography AS g,
                  seen_accuracy_m AS error, seen_at AS at
             FROM family_trips
            WHERE owner_hash = $1 AND seen_at IS NOT NULL AND seen_accuracy_m <= $6) p
     )
     UPDATE family_trips t
        SET seen_lon = $2, seen_lat = $3, seen_accuracy_m = $4, seen_at = spot.at,
            seen_near = spot.near,
            seen_ashore = spot.shore AND (t.went_out OR spot.at >= t.back_by - interval '1 hour')
              AND (t.seen_ashore OR COALESCE((SELECT shore AND still FROM before), false)),
            went_out = t.went_out OR spot.sea
       FROM spot
      WHERE t.owner_hash = $1 AND t.home_at IS NULL
        AND (t.seen_at IS NULL OR t.seen_at <= spot.at)
      RETURNING t.*, clock_timestamp() AS now`,
    [
      hashOf(ownerKey),
      fix.point.longitude,
      fix.point.latitude,
      Math.round(fix.accuracyM),
      fix.ageSeconds,
      FAMILY_RULES.accurateM,
      SHORE_M,
      SEA_M,
      STILL_M,
      APART_S,
    ],
  );
  return rows[0] ? toTrip(rows[0]) : ownTrip(ownerKey);
}

export async function hidePlace(ownerKey: string): Promise<FamilyTrip> {
  await requirePlace();
  const { rows } = await query<Row>(
    `UPDATE family_trips SET ${FORGET_PLACE} WHERE owner_hash = $1 RETURNING ${COLUMNS}`,
    [hashOf(ownerKey)],
  );
  return toTrip(rows[0]);
}

async function ownRow(ownerKey: string): Promise<Row> {
  const { rows } = await query<Row>(`SELECT ${COLUMNS} FROM family_trips WHERE owner_hash = $1`, [
    hashOf(ownerKey),
  ]);
  if (!rows[0]) throw gone();
  return rows[0];
}
const ownTrip = async (ownerKey: string): Promise<FamilyTrip> => toTrip(await ownRow(ownerKey));

async function requirePlace(): Promise<void> {
  await requireReady();
  if (!(await familyPlaceReady())) {
    throw new HttpError(503, 'NOT_CONFIGURED', 'Showing the place is not set up on this server');
  }
}

export async function endTrip(ownerKey: string): Promise<void> {
  await requireReady();
  await query('DELETE FROM family_trips WHERE owner_hash = $1', [hashOf(ownerKey)]);
}

export async function purgeFamilyTrips(): Promise<void> {
  if (!(await familyReady())) return;
  await query(
    `DELETE FROM family_trips
      WHERE home_at < now() - make_interval(days => $1)
         OR back_by < now() - make_interval(days => $2)`,
    [KEEP_HOME_DAYS, KEEP_OPEN_DAYS],
  );
  if (await familyRecordReady()) {
    await query('DELETE FROM forecast_answers WHERE day < current_date - $1::int', [
      KEEP_ANSWERS_DAYS,
    ]);
  }
}
