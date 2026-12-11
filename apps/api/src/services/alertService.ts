import type {
  AlertKind,
  AlertSeverity,
  GeoPoint,
  MarineAlert,
  Position,
} from '@saagardrishti/shared';

import { fetchSachetAlerts } from '../datasources';
import { query, withTransaction } from '../db/pool';
import { roundTo } from '../utils/geo';
import { logger } from '../utils/logger';

interface AlertRow {
  id: string;
  external_id: string;
  source_id: string;
  kind: AlertKind;
  severity: AlertSeverity;
  headline: string;
  description: string | null;
  areas: string[];
  issued_by: string;
  issued_at: Date | null;
  effective_from: Date | null;
  expires_at: Date | null;
  source_url: string | null;
  polygon_json: string | null;
  centroid_lon: number | null;
  centroid_lat: number | null;
  distance_km: number | null;
}

const ALERT_COLUMNS = `
  a.id,
  a.external_id,
  a.source_id,
  a.kind,
  a.severity,
  a.headline,
  a.description,
  a.areas,
  a.issued_by,
  a.issued_at,
  a.effective_from,
  a.expires_at,
  a.source_url,
  ST_AsGeoJSON(a.polygon::geometry) AS polygon_json,
  ST_X(a.centroid::geometry) AS centroid_lon,
  ST_Y(a.centroid::geometry) AS centroid_lat
`;

function parsePolygon(json: string | null): Position[] | null {
  if (!json) {
    return null;
  }
  try {
    const parsed = JSON.parse(json) as { type: string; coordinates: number[][][] };
    const ring = parsed.coordinates?.[0];
    return Array.isArray(ring) && ring.length >= 3 ? (ring as Position[]) : null;
  } catch {
    return null;
  }
}

function toAlert(row: AlertRow): MarineAlert {
  return {
    id: row.id,
    kind: row.kind,
    severity: row.severity,
    headline: row.headline,
    description: row.description,
    areas: row.areas ?? [],
    issuedBy: row.issued_by,
    issuedAt: row.issued_at?.toISOString() ?? null,
    effectiveFrom: row.effective_from?.toISOString() ?? null,
    expiresAt: row.expires_at?.toISOString() ?? null,
    polygon: parsePolygon(row.polygon_json),
    centroid:
      row.centroid_lon === null || row.centroid_lat === null
        ? null
        : { longitude: row.centroid_lon, latitude: row.centroid_lat },
    sourceId: row.source_id,
    sourceUrl: row.source_url,
    ...(row.distance_km === null ? {} : { distanceKm: roundTo(row.distance_km, 1) }),
  };
}

/** Closes an open ring so PostGIS accepts it as a polygon. */
function closeRing(points: Position[]): Position[] {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) {
    return points;
  }
  return first[0] === last[0] && first[1] === last[1] ? points : [...points, first];
}

function polygonWkt(points: Position[]): string {
  const ring = closeRing(points)
    .map(([lon, lat]) => `${lon} ${lat}`)
    .join(',');
  return `POLYGON((${ring}))`;
}

export interface RefreshResult {
  fetched: number;
  stored: number;
  status: 'ok' | 'degraded' | 'failed';
  message: string;
}

/**
 * Pulls the official feed and upserts it.
 *
 * Alerts are keyed on (source, upstream id), so re-running is safe and an
 * amended alert replaces its earlier version rather than duplicating it.
 */
export async function refreshAlerts(): Promise<RefreshResult> {
  const outcome = await fetchSachetAlerts();

  if (!outcome.ok) {
    return {
      fetched: 0,
      stored: 0,
      status: 'failed',
      message: `Could not reach the alert feed: ${outcome.error}`,
    };
  }

  let stored = 0;

  await withTransaction(async (client) => {
    for (const alert of outcome.value) {
      const polygon = alert.polygon && alert.polygon.length >= 3 ? polygonWkt(alert.polygon) : null;
      const centroid = alert.centroid;

      try {
        await client.query(
          `INSERT INTO alerts (external_id, source_id, kind, severity, headline, description,
                               areas, issued_by, issued_at, effective_from, expires_at, source_url,
                               polygon, centroid, raw, last_seen_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10::timestamptz, $11::timestamptz, $12,
                   CASE WHEN $13::text IS NULL THEN NULL
                        ELSE ST_SetSRID(ST_GeomFromText($13::text), 4326)::geography END,
                   CASE WHEN $14::double precision IS NULL OR $15::double precision IS NULL THEN NULL
                        ELSE ST_SetSRID(ST_MakePoint($14::double precision, $15::double precision), 4326)::geography END,
                   $16::jsonb, now())
           ON CONFLICT (source_id, external_id) DO UPDATE
             SET severity = EXCLUDED.severity,
                 kind = EXCLUDED.kind,
                 headline = EXCLUDED.headline,
                 description = EXCLUDED.description,
                 areas = EXCLUDED.areas,
                 expires_at = EXCLUDED.expires_at,
                 polygon = EXCLUDED.polygon,
                 centroid = EXCLUDED.centroid,
                 last_seen_at = now()`,
          [
            alert.id,
            alert.sourceId,
            alert.kind,
            alert.severity,
            alert.headline.slice(0, 500),
            alert.description,
            alert.areas,
            alert.issuedBy,
            alert.issuedAt,
            alert.effectiveFrom,
            alert.expiresAt,
            alert.sourceUrl,
            polygon,
            centroid?.longitude ?? null,
            centroid?.latitude ?? null,
            JSON.stringify({ kind: alert.kind }),
          ],
        );
        stored += 1;
      } catch (error) {
        // One malformed alert must not abandon the rest of the feed.
        logger.debug({ err: error, alert: alert.id }, 'Skipped an alert that could not be stored');
      }
    }

    // Alerts nobody has seen for a fortnight and that have expired are dropped.
    await client.query(
      `DELETE FROM alerts
        WHERE last_seen_at < now() - interval '14 days'
          AND (expires_at IS NULL OR expires_at < now())`,
    );
  });

  const degraded = stored < outcome.value.length;
  return {
    fetched: outcome.value.length,
    stored,
    status: outcome.source.status === 'cached' ? 'degraded' : degraded ? 'degraded' : 'ok',
    message:
      outcome.source.status === 'cached'
        ? 'Alert feed served from cache; upstream was unreachable.'
        : `Stored ${stored} of ${outcome.value.length} alerts from the official feed.`,
  };
}

const ACTIVE_PREDICATE = '(a.expires_at IS NULL OR a.expires_at > now())';

export async function listActiveAlerts(limit = 50): Promise<MarineAlert[]> {
  const { rows } = await query<AlertRow>(
    `SELECT ${ALERT_COLUMNS}, NULL::double precision AS distance_km
       FROM alerts a
      WHERE ${ACTIVE_PREDICATE}
      ORDER BY
        CASE a.severity
          WHEN 'extreme' THEN 0 WHEN 'severe' THEN 1 WHEN 'moderate' THEN 2
          WHEN 'minor' THEN 3 ELSE 4 END,
        a.issued_at DESC NULLS LAST
      LIMIT $1`,
    [limit],
  );
  return rows.map(toAlert);
}

/**
 * Alerts affecting a position: either the official polygon contains it, or the
 * alert's centroid is within the radius. Alerts with no geometry at all are
 * included only when `includeUnlocated` is set, because a national bulletin
 * still matters even though it cannot be placed on the map.
 */
export async function findAlertsNear(
  location: GeoPoint,
  radiusKm = 200,
  options: { limit?: number; includeUnlocated?: boolean } = {},
): Promise<MarineAlert[]> {
  const { limit = 20, includeUnlocated = true } = options;

  const { rows } = await query<AlertRow>(
    `WITH origin AS (
       SELECT ST_SetSRID(ST_MakePoint($1::double precision, $2::double precision), 4326)::geography AS g
     )
     SELECT ${ALERT_COLUMNS},
            CASE WHEN a.centroid IS NULL THEN NULL
                 ELSE ST_Distance(a.centroid, o.g) / 1000.0 END AS distance_km
       FROM alerts a
       CROSS JOIN origin o
      WHERE ${ACTIVE_PREDICATE}
        AND (
          (a.polygon IS NOT NULL AND ST_Covers(a.polygon, o.g))
          OR (a.centroid IS NOT NULL AND ST_DWithin(a.centroid, o.g, $3::double precision))
          OR ($4::boolean AND a.polygon IS NULL AND a.centroid IS NULL)
        )
      ORDER BY
        CASE a.severity
          WHEN 'extreme' THEN 0 WHEN 'severe' THEN 1 WHEN 'moderate' THEN 2
          WHEN 'minor' THEN 3 ELSE 4 END,
        distance_km ASC NULLS LAST
      LIMIT $5`,
    [location.longitude, location.latitude, radiusKm * 1000, includeUnlocated, limit],
  );

  return rows.map(toAlert);
}

export async function countAlertsBySeverity(): Promise<Record<AlertSeverity, number>> {
  const { rows } = await query<{ severity: AlertSeverity; count: string }>(
    `SELECT severity, count(*)::text AS count
       FROM alerts a
      WHERE ${ACTIVE_PREDICATE}
      GROUP BY severity`,
  );

  const counts: Record<AlertSeverity, number> = {
    extreme: 0,
    severe: 0,
    moderate: 0,
    minor: 0,
    unknown: 0,
  };
  for (const row of rows) {
    counts[row.severity] = Number(row.count);
  }
  return counts;
}
