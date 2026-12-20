import type { GeoPoint, OceanField, OceanFieldPoint } from '@saagardrishti/shared';

import { fetchMarineForecast } from '../datasources';
import { query } from '../db/pool';
import { haversineKm } from '../utils/geo';
import { logger } from '../utils/logger';

/**
 * Sampled ocean fields for the map overlays (SST, currents, waves).
 *
 * This is a COARSE grid of real Open-Meteo samples, not a raster. Every value
 * is nullable and a point is dropped only when it carries no data at all, so the
 * overlay never implies coverage the source did not provide. Land points are
 * removed first (via the PostGIS land mask) so we neither draw sea colours over
 * land nor waste calls on points Open-Meteo would return empty for.
 */

/** Grid resolution per axis across the 2·radius box. 5 → up to 25 candidates. */
const GRID_SIDE = 5;
/** Hard cap on how many points we actually sample, to bound external calls. */
const MAX_SAMPLES = 24;
/** Clearance from land, km — matches the router's land avoidance. */
const LAND_CLEARANCE_KM = 2;

/** Builds the candidate lattice inside the radius circle. */
function candidatePoints(center: GeoPoint, radiusKm: number): GeoPoint[] {
  const latSpanDeg = radiusKm / 111;
  const lonSpanDeg = radiusKm / (111 * Math.max(0.2, Math.cos((center.latitude * Math.PI) / 180)));
  const points: GeoPoint[] = [];

  for (let i = 0; i < GRID_SIDE; i += 1) {
    for (let j = 0; j < GRID_SIDE; j += 1) {
      const fracLat = i / (GRID_SIDE - 1);
      const fracLon = j / (GRID_SIDE - 1);
      const point: GeoPoint = {
        latitude: center.latitude + (fracLat - 0.5) * 2 * latSpanDeg,
        longitude: center.longitude + (fracLon - 0.5) * 2 * lonSpanDeg,
      };
      if (haversineKm(center, point) <= radiusKm) {
        points.push(point);
      }
    }
  }
  return points;
}

/** Keeps only points clear of land. Falls back to all points if the mask is absent. */
async function seaPointsOnly(points: GeoPoint[]): Promise<GeoPoint[]> {
  if (points.length === 0) {
    return [];
  }
  try {
    const lons = points.map((p) => p.longitude);
    const lats = points.map((p) => p.latitude);
    const { rows } = await query<{ idx: number }>(
      `SELECT p.idx
         FROM unnest($1::double precision[], $2::double precision[])
              WITH ORDINALITY AS p(lon, lat, idx)
        WHERE NOT EXISTS (
                SELECT 1 FROM land_areas l
                 WHERE ST_DWithin(
                         l.geom,
                         ST_SetSRID(ST_MakePoint(p.lon, p.lat), 4326)::geography,
                         $3::double precision)
              )`,
      [lons, lats, LAND_CLEARANCE_KM * 1000],
    );
    const seaIdx = new Set(rows.map((row) => row.idx));
    const kept = points.filter((_, index) => seaIdx.has(index + 1));
    // If the mask returned nothing (e.g. all inland), fall back rather than blank.
    return kept.length > 0 ? kept : points;
  } catch (error) {
    logger.warn({ err: error }, 'Land mask unavailable; sampling ocean field without it');
    return points;
  }
}

/** A forecast hour further than this from the time asked for is not for it. */
const HOUR_TOLERANCE_MS = 90 * 60_000;
const DAY_MS = 86_400_000;

/** Days of forecast that reach `at`, with one to spare around midnight. */
export const daysUntil = (at: Date): number =>
  Math.min(7, Math.max(2, Math.ceil((at.getTime() - Date.now()) / DAY_MS) + 1));

/**
 * The forecast hour closest to `at`. Null when the forecast does not reach it:
 * today's figures must never stand in for tomorrow's.
 */
export function hourFor<T extends { time: string }>(hours: T[], at: Date): T | null {
  const now = at.getTime();
  if (hours.length === 0) {
    return null;
  }
  let best = hours[0] as T;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const hour of hours) {
    const delta = Math.abs(Date.parse(hour.time) - now);
    if (!Number.isNaN(delta) && delta < bestDelta) {
      bestDelta = delta;
      best = hour;
    }
  }
  return bestDelta <= HOUR_TOLERANCE_MS ? best : null;
}

export async function sampleOceanField(
  center: GeoPoint,
  radiusKm: number,
  at = new Date(),
): Promise<OceanField> {
  const candidates = candidatePoints(center, radiusKm);
  const sea = (await seaPointsOnly(candidates)).slice(0, MAX_SAMPLES);

  const unread: GeoPoint[] = [];
  let forecastFor: string | null = null;
  const sampled = await Promise.all(
    sea.map(async (point): Promise<OceanFieldPoint | null> => {
      const outcome = await fetchMarineForecast(point, daysUntil(at));
      const hour = outcome.ok ? hourFor(outcome.value.hours, at) : null;
      if (!hour) {
        unread.push(point);
        return null;
      }
      const fieldPoint: OceanFieldPoint = {
        point,
        sstC: hour.seaSurfaceTemperatureC,
        currentKmh: hour.currentVelocityKmh,
        currentDirectionDeg: hour.currentDirectionDeg,
        waveHeightM: hour.waveHeightM,
      };
      // The model answered and has no sea here: land its coarse grid covers.
      // That is not a gap in the reading, so it is dropped and not reported.
      const hasData =
        fieldPoint.sstC !== null ||
        fieldPoint.currentKmh !== null ||
        fieldPoint.waveHeightM !== null;
      if (!hasData) return null;
      forecastFor ??= hour.time;
      return fieldPoint;
    }),
  );

  return {
    center,
    radiusKm,
    generatedAt: new Date().toISOString(),
    forecastFor,
    unread,
    points: sampled.filter((point): point is OceanFieldPoint => point !== null),
  };
}
