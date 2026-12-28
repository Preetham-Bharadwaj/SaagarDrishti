import { createHash, randomBytes } from 'node:crypto';

import {
  FAMILY_RULES,
  type FamilyPlace,
  type FamilyTrip,
  type FamilyTripKeys,
  type GeoPoint,
} from '@saagardrishti/shared';

import { query } from '../db/pool';
import { HttpError } from '../utils/httpError';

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

const newKey = (): string => randomBytes(32).toString('base64url');
const hashOf = (key: string): Buffer => {
  if (!KEY.test(key)) throw gone();
  return createHash('sha256').update(key).digest();
};
const gone = (): HttpError => HttpError.notFound('This trip is not shared any more');

let ready = false;
let placeReady = false;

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

function toTrip(row: Row | undefined): FamilyTrip {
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
  return { ...keys, trip: toTrip(rows[0]) };
}

export async function viewTrip(viewKey: string): Promise<FamilyTrip> {
  await requireReady();
  const { rows } = await query<Row>(`SELECT ${COLUMNS} FROM family_trips WHERE view_hash = $1`, [
    hashOf(viewKey),
  ]);
  return toTrip(rows[0]);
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
  return toTrip(rows[0]);
}

/** Nearer than this to a harbour is at it; farther than this from land is out at sea. */
const SHORE_M = 2_000;

/**
 * Where the phone is now. An older place than the one known changes nothing. The time is
 * given as an age, because a phone's clock may be wrong.
 */
export async function showPlace(
  ownerKey: string,
  fix: { point: GeoPoint; accuracyM: number; ageSeconds: number },
): Promise<FamilyTrip> {
  await requirePlace();
  const { rows } = await query<Row>(
    `WITH seen AS (
       SELECT o.g, now() - make_interval(secs => $5) AS at, $4::int <= $6 AS accurate
         FROM (SELECT ST_SetSRID(ST_MakePoint($2::double precision, $3::double precision), 4326)::geography AS g) o
     ), harbour AS (
       SELECT f.name FROM coastal_features f, seen
        WHERE seen.accurate AND ST_DWithin(f.geom, seen.g, $7)
        ORDER BY f.geom <-> seen.g LIMIT 1
     ), spot AS (
       SELECT seen.at, (SELECT name FROM harbour) AS near,
              seen.accurate AND ((SELECT name FROM harbour) IS NOT NULL OR EXISTS (
                SELECT 1 FROM land_areas l WHERE ST_Intersects(l.geom, seen.g))) AS shore,
              seen.accurate AND NOT EXISTS (
                SELECT 1 FROM land_areas l WHERE ST_DWithin(l.geom, seen.g, $7)) AS sea
         FROM seen
     )
     UPDATE family_trips t
        SET seen_lon = $2, seen_lat = $3, seen_accuracy_m = $4, seen_at = spot.at,
            seen_near = spot.near,
            seen_ashore = spot.shore AND (t.went_out OR spot.at >= t.back_by - interval '1 hour'),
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

async function ownTrip(ownerKey: string): Promise<FamilyTrip> {
  const { rows } = await query<Row>(`SELECT ${COLUMNS} FROM family_trips WHERE owner_hash = $1`, [
    hashOf(ownerKey),
  ]);
  return toTrip(rows[0]);
}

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
}
