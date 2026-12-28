import { createHash, randomBytes } from 'node:crypto';

import type { FamilyTrip, FamilyTripKeys, GeoPoint } from '@saagardrishti/shared';

import { query } from '../db/pool';
import { HttpError } from '../utils/httpError';

/**
 * "Tell my family": the trip a fisherman shares by link. It reminds, and calls
 * nobody. What is not known is never "back safe": only his own phone says that.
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
}
const COLUMNS =
  'name, harbour, zone_lat, zone_lon, back_by, home_at, created_at, clock_timestamp() AS now';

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
  const { rows } = await query<Row>(
    `UPDATE family_trips SET home_at = COALESCE(home_at, now())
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
