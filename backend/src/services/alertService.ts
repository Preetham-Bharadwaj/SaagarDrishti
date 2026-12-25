import {
  byRelevance,
  readWarning,
  type AlertFeedReport,
  type AlertKind,
  type AlertSeverity,
  type GeoPoint,
  type MarineAlert,
  type Position,
  type WarningMention,
  type WarningTrip,
} from '@saagardrishti/shared';

import { env } from '../config/env';
import { fetchSachetAlerts, type FeedProblem, type SachetEntry } from '../datasources';
import type { PoolClient } from 'pg';

import { query, withTransaction } from '../db/pool';
import { referenceQuery } from '../db/referenceQuery';
import { findNearestFeature } from './geoService';
import { roundTo } from '../utils/geo';
import { logger } from '../utils/logger';

const FEED_ID = 'ndma-sachet';

/** What the issuer said beyond the columns, kept in `raw`. */
interface IssuerFields {
  event: string | null;
  instruction: string | null;
  certainty: string | null;
  mentions: WarningMention[];
}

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
  raw: Partial<IssuerFields> | null;
  area_json: string | null;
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
  a.raw,
  ST_AsGeoJSON(a.area::geometry) AS area_json,
  ST_X(a.centroid::geometry) AS centroid_lon,
  ST_Y(a.centroid::geometry) AS centroid_lat
`;

/** The outer ring of every affected polygon. */
function parseArea(json: string | null): Position[][] {
  if (!json) {
    return [];
  }
  try {
    const parsed = JSON.parse(json) as { coordinates: number[][][][] };
    return parsed.coordinates
      .map((polygon) => polygon[0] as Position[] | undefined)
      .filter((ring): ring is Position[] => ring !== undefined && ring.length >= 3);
  } catch {
    return [];
  }
}

function toAlert(row: AlertRow): MarineAlert {
  const rings = parseArea(row.area_json);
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
    polygon: rings[0] ?? null,
    ...(rings.length > 1 ? { polygons: rings } : {}),
    centroid:
      row.centroid_lon === null || row.centroid_lat === null
        ? null
        : { longitude: row.centroid_lon, latitude: row.centroid_lat },
    sourceId: row.source_id,
    sourceUrl: row.source_url,
    event: row.raw?.event ?? null,
    instruction: row.raw?.instruction ?? null,
    certainty: row.raw?.certainty ?? null,
    mentions: row.raw?.mentions ?? [],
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
  /** Entries in the feed, usable or not. */
  fetched: number;
  stored: number;
  rejected: number;
  unresolved: number;
  status: 'ok' | 'degraded' | 'failed';
  message: string;
}

/** `$13` is one WKT polygon per affected area; overlapping ones are merged. */
const UPSERT_ALERT = `
  INSERT INTO alerts (external_id, source_id, kind, severity, headline, description,
                      areas, issued_by, issued_at, effective_from, expires_at, source_url,
                      area, polygon, centroid, raw, last_seen_at)
  SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10::timestamptz, $11::timestamptz, $12,
         shape.area, ST_GeometryN(shape.area::geometry, 1)::geography,
         CASE WHEN shape.area IS NULL THEN NULL
              ELSE ST_Centroid(shape.area::geometry)::geography END,
         $14::jsonb, now()
    FROM (
      SELECT CASE WHEN ST_IsEmpty(merged.g) THEN NULL ELSE ST_Multi(merged.g)::geography END AS area
        FROM (
          SELECT ST_Union(
                   ST_CollectionExtract(ST_MakeValid(ST_GeomFromText(wkt, 4326)), 3)
                 ) AS g
            FROM unnest($13::text[]) AS wkt
        ) merged
    ) shape
  ON CONFLICT (source_id, external_id) DO UPDATE
    SET severity = EXCLUDED.severity,
        kind = EXCLUDED.kind,
        headline = EXCLUDED.headline,
        description = EXCLUDED.description,
        areas = EXCLUDED.areas,
        issued_by = EXCLUDED.issued_by,
        issued_at = EXCLUDED.issued_at,
        effective_from = EXCLUDED.effective_from,
        expires_at = EXCLUDED.expires_at,
        area = EXCLUDED.area,
        polygon = EXCLUDED.polygon,
        centroid = EXCLUDED.centroid,
        raw = EXCLUDED.raw,
        last_seen_at = now()
  RETURNING area IS NOT NULL AS placed`;

type Stored = 'stored' | 'stored_without_shape' | 'failed';

/**
 * Stores one warning without putting the others at risk.
 *
 * PostgreSQL abandons a whole transaction at the first error, so catching the
 * error in JavaScript is not enough: each warning needs its own savepoint.
 * One whose shape cannot be used is kept without it, and then counts for the
 * whole coast it names. A missed warning is far worse than a wide one.
 */
async function storeAlert(client: PoolClient, entry: SachetEntry): Promise<Stored> {
  const { alert } = entry;
  const write = async (polygons: Position[][]): Promise<boolean> => {
    await client.query('SAVEPOINT one_alert');
    try {
      const { rows } = await client.query<{ placed: boolean }>(UPSERT_ALERT, [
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
        polygons.map(polygonWkt),
        JSON.stringify({
          kind: alert.kind,
          resolved: entry.resolved,
          event: alert.event ?? null,
          instruction: alert.instruction?.slice(0, 1000) ?? null,
          certainty: alert.certainty ?? null,
          mentions: alert.mentions ?? [],
        }),
      ]);
      await client.query('RELEASE SAVEPOINT one_alert');
      return polygons.length === 0 || rows[0]?.placed === true;
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT one_alert');
      logger.debug({ err: error, alert: alert.id }, 'A warning could not be stored as it came');
      return false;
    }
  };

  const shapes = alert.polygons ?? (alert.polygon ? [alert.polygon] : []);
  if (await write(shapes)) {
    return 'stored';
  }
  return shapes.length > 0 && (await write([])) ? 'stored_without_shape' : 'failed';
}

/**
 * Pulls the official feed and upserts it.
 *
 * Alerts are keyed on (source, upstream id), so re-running is safe and an
 * amended alert replaces its earlier version rather than duplicating it. What
 * was read, and what could not be, is recorded in the same transaction:
 * `alertFeedStatus` then speaks about warnings stored, not bytes received.
 */
export async function refreshAlerts(): Promise<RefreshResult> {
  const outcome = await fetchSachetAlerts();

  if (!outcome.ok) {
    // Nothing is written: the stored warnings stay in force, and the last
    // check ages until the interface says it is out of date.
    return {
      fetched: 0,
      stored: 0,
      rejected: 0,
      unresolved: 0,
      status: 'failed',
      message: `Could not reach the alert feed: ${outcome.error}`,
    };
  }

  const feed = outcome.value;
  const problems: FeedProblem[] = [...feed.problems];
  let stored = 0;
  let rejected = feed.rejected;

  await withTransaction(async (client) => {
    const lost = new Set<string>();
    for (const entry of feed.entries) {
      const result = await storeAlert(client, entry);
      if (result === 'failed') {
        lost.add(entry.alert.id);
        rejected += 1;
        problems.push({ entry: null, reason: 'not_storable' });
        continue;
      }
      stored += 1;
      if (result === 'stored_without_shape') {
        problems.push({ entry: null, reason: 'bad_polygon' });
      }
      // The headline-only copy is keyed on the link. It goes once the details
      // are known, and comes back if a newer version cannot be read.
      await client.query(
        `UPDATE alerts SET superseded_by = $3
          WHERE source_id = $1 AND external_id = $2`,
        entry.resolved
          ? [FEED_ID, entry.alert.sourceUrl, entry.alert.id]
          : [FEED_ID, entry.alert.id, null],
      );
    }

    for (const old of feed.superseded) {
      // A replacement that was lost replaces nothing.
      if (old.by !== old.externalId && !lost.has(old.by)) {
        await client.query(
          `UPDATE alerts SET superseded_by = $4
            WHERE source_id = $1 AND external_id = $2 AND issued_by = $3`,
          [FEED_ID, old.externalId, old.issuedBy, old.by],
        );
      }
    }

    // Alerts nobody has seen for a fortnight and that have expired are dropped.
    await client.query(
      `DELETE FROM alerts
        WHERE last_seen_at < now() - interval '14 days'
          AND (expires_at IS NULL OR expires_at < now())`,
    );

    await client.query(
      `INSERT INTO feed_coverage AS c
              (source_id, checked_at, retrieved, valid, rejected, unresolved, duplicates, problems)
       VALUES ($1, $2::timestamptz, $3, $4, $5, $6, $7, $8::jsonb)
       ON CONFLICT (source_id) DO UPDATE
         SET checked_at = EXCLUDED.checked_at,
             retrieved = EXCLUDED.retrieved,
             valid = EXCLUDED.valid,
             rejected = EXCLUDED.rejected,
             unresolved = EXCLUDED.unresolved,
             duplicates = EXCLUDED.duplicates,
             problems = EXCLUDED.problems,
             -- The feed holds only the newest warnings. If its oldest is newer
             -- than the last check, some came and went unseen in between.
             gap_at = CASE WHEN $9::timestamptz > c.checked_at THEN now() ELSE c.gap_at END`,
      [
        FEED_ID,
        outcome.source.retrievedAt ?? new Date().toISOString(),
        feed.retrieved,
        Math.max(0, stored - feed.unresolved),
        rejected,
        feed.unresolved,
        feed.duplicates,
        JSON.stringify(problems.slice(0, 50)),
        feed.oldest,
      ],
    );
  });

  if (problems.length > 0) {
    logger.warn({ problems: problems.slice(0, 20) }, 'Some official warnings had problems');
  }

  const cached = outcome.source.status === 'cached';
  return {
    fetched: feed.retrieved,
    stored,
    rejected,
    unresolved: feed.unresolved,
    status: cached || rejected > 0 || feed.unresolved > 0 ? 'degraded' : 'ok',
    message: cached
      ? 'Alert feed served from cache; upstream was unreachable.'
      : `Read all ${feed.retrieved} entries: ${stored} warnings stored, ${rejected} unusable, ${feed.unresolved} with a headline only.`,
  };
}

const ACTIVE_PREDICATE =
  '(a.superseded_by IS NULL AND (a.expires_at IS NULL OR a.expires_at > now()))';

const SEVERITY_ORDER = `CASE near.severity
          WHEN 'extreme' THEN 0 WHEN 'severe' THEN 1 WHEN 'moderate' THEN 2
          WHEN 'minor' THEN 3 ELSE 4 END`;

/**
 * Warnings drawn nowhere near the coast. India's own waters begin at the shore,
 * islands included, so they stand for it: our few harbours leave gaps wider than a
 * district. Half a degree is about 50 km, and the outlines are thinned first: exact
 * ones took over a minute for a day's warnings, and this only sorts a list.
 *
 * With no waters loaded nothing is known, and nothing is said to be inland.
 */
const DRAWN_INLAND = `
  WITH sea AS MATERIALIZED (
    SELECT ST_Simplify(geom::geometry, 0.05) AS g FROM maritime_zones WHERE kind = 'eez'
  )
  SELECT a.id FROM alerts a
   WHERE ${ACTIVE_PREDICATE}
     AND COALESCE(a.area, a.centroid) IS NOT NULL
     AND EXISTS (SELECT 1 FROM sea)
     AND NOT EXISTS (
       SELECT 1 FROM sea
        WHERE ST_DWithin(sea.g, ST_Simplify(COALESCE(a.area, a.centroid)::geometry, 0.02, true), 0.5))`;

/** What an alert says and covers. Any change of it makes another version. */
const VERSION = `md5(concat_ws('|', a.id, a.kind, a.severity, a.headline, a.description,
  a.areas::text, a.issued_by, a.issued_at, a.effective_from, a.expires_at, a.source_url, a.raw::text,
  md5(ST_AsBinary(a.area)), md5(ST_AsBinary(a.centroid))))`;

/**
 * Alert texts and outlines already read, by version. The database is still asked
 * every time which warnings are in force and where; only a body it has sent
 * before is not sent again. One question asks about seven places, and on a slow
 * line the same outlines took two seconds each time.
 */
const bodies = new Map<string, AlertRow>();
const BODIES_KEPT = 400;

/** `near` selects id, severity, issued_at, version and distance_km of the alerts wanted. */
async function readAlerts(
  near: string,
  order: string,
  limit: number,
  params: unknown[],
): Promise<MarineAlert[]> {
  const read = (known: string[]) =>
    query<AlertRow & { near_id: string; version: string; near_km: number | null }>(
      `WITH near AS MATERIALIZED (${near})
       SELECT near.id AS near_id, near.version, near.distance_km AS near_km, body.*
         FROM near
         LEFT JOIN LATERAL (
           SELECT ${ALERT_COLUMNS}, near.distance_km FROM alerts a
            WHERE a.id = near.id AND near.version <> ALL($1::text[])
         ) body ON true
        ORDER BY ${order}
        LIMIT ${limit}`,
      [known, ...params],
    );
  let { rows } = await read([...bodies.keys()]);
  // Dropped meanwhile to make room: a warning is read again, never left out.
  if (rows.some((row) => !row.id && !bodies.has(row.version))) ({ rows } = await read([]));
  return rows.flatMap((row) => {
    if (row.id) {
      if (row.version) bodies.set(row.version, row);
      const oldest = bodies.keys().next().value;
      if (bodies.size > BODIES_KEPT && oldest !== undefined) bodies.delete(oldest);
      return [toAlert(row)];
    }
    const held = bodies.get(row.version);
    return held ? [toAlert({ ...held, distance_km: row.near_km })] : [];
  });
}

/**
 * Every warning in force in India, for somebody whose place is not known. It is
 * an overview and never "the warnings here", so each one says whether it reaches
 * the coast at all: snow in Ladakh was once listed beside a gale, as if both
 * concerned a boat. One that does not is marked `outside_area`, never left out,
 * and comes last, so that the limit cannot cut a sea warning to keep it.
 */
export async function listActiveAlerts(limit = 50): Promise<MarineAlert[]> {
  const wanted = Math.trunc(limit);
  const [coast, inland] = await Promise.all([
    referenceQuery<{ state: string }>('SELECT DISTINCT state FROM coastal_features'),
    query<{ id: string }>(DRAWN_INLAND),
  ]);
  const drawnInland = new Set(inland.rows.map(({ id }) => id));
  const alerts = await readAlerts(
    `SELECT a.id, a.severity, a.issued_at, ${VERSION} AS version, NULL::double precision AS distance_km
       FROM alerts a
      WHERE ${ACTIVE_PREDICATE}`,
    `near.id = ANY($2::uuid[]), ${SEVERITY_ORDER}, near.issued_at DESC NULLS LAST`,
    Math.max(wanted, 100),
    [[...drawnInland]],
  );
  const states = coast.rows.map(({ state }) => state);
  const awayFromCoast = (alert: MarineAlert): boolean =>
    alert.polygon || alert.centroid
      ? drawnInland.has(alert.id)
      : states.length > 0 && !states.some((state) => alertConcernsState(alert, state));
  return byRelevance(
    alerts.map((alert) => {
      const reading = readWarning(alert);
      // An order to fishermen is kept as one, wherever its area was drawn.
      if (reading.basis.includes('fishermen_told') || !awayFromCoast(alert)) {
        return { ...alert, reading };
      }
      const basis = [...new Set(['drawn_elsewhere' as const, ...reading.basis])];
      return { ...alert, reading: { ...reading, relevance: 'outside_area' as const, basis } };
    }),
  ).slice(0, wanted);
}

/** Every state and territory, so "somewhere else" can be told from "unknown". */
const REGIONS = [
  'andaman',
  'andhra pradesh',
  'arunachal pradesh',
  'assam',
  'bihar',
  'chandigarh',
  'chhattisgarh',
  'dadra',
  'daman',
  'delhi',
  'goa',
  'gujarat',
  'haryana',
  'himachal pradesh',
  'jammu',
  'jharkhand',
  'karnataka',
  'kerala',
  'ladakh',
  'lakshadweep',
  'madhya pradesh',
  'maharashtra',
  'manipur',
  'meghalaya',
  'mizoram',
  'nagaland',
  'odisha',
  'puducherry',
  'punjab',
  'rajasthan',
  'sikkim',
  'tamil nadu',
  'telangana',
  'tripura',
  'uttar pradesh',
  'uttarakhand',
  'west bengal',
] as const;

/**
 * IMD offices whose area has no coast, so their notices are never for a boat.
 * Offices that do serve a coast are left out on purpose: Chennai also warns
 * for Puducherry, and Kolkata for the Andamans.
 */
const INLAND_OFFICES = [
  'lucknow',
  'jaipur',
  'bhopal',
  'patna',
  'ranchi',
  'raipur',
  'dehradun',
  'shimla',
  'srinagar',
  'leh',
  'chandigarh',
  'new delhi',
  'guwahati',
  'gangtok',
];

const mentions = (text: string, name: string): boolean => new RegExp(`\\b${name}\\b`).test(text);

/**
 * Whether an alert that has no position on the map concerns this state.
 *
 * SACHET's list arrives without geometry, so a boat off Mangaluru was being
 * shown forest-fire risk in Himachal Pradesh. An alert is dropped only when it
 * says it is about somewhere else. One that names just districts ("Dakshina
 * Kannada, Udupi") or nothing at all is kept: a missed warning is far worse
 * than one extra.
 */
export function alertConcernsState(
  alert: Pick<MarineAlert, 'areas' | 'issuedBy'>,
  coast: string,
): boolean {
  const here = coast.toLowerCase();
  const areas = alert.areas.join(' ').toLowerCase();
  const issuer = (alert.issuedBy ?? '').toLowerCase().replace(/-/g, ' ');
  const named = REGIONS.filter((region) => mentions(areas, region));
  if (named.length > 0) {
    return named.some((region) => here.includes(region));
  }
  const office = REGIONS.filter((region) => mentions(issuer, region));
  if (office.length > 0) {
    return office.some((region) => here.includes(region));
  }
  return !INLAND_OFFICES.some((city) => mentions(issuer, city));
}

/**
 * Alerts affecting a position: any part of the official area is within the
 * radius, measured from its edge. Alerts with no geometry at all are
 * included only when `includeUnlocated` is set, because a national bulletin
 * still matters even though it cannot be placed on the map; of those, the ones
 * about another state are left out.
 *
 * Each comes back with what it has to do with the trip (`readWarning`).
 *
 * `limit` is applied last. Applied in the query, ten severe alerts for Uttar
 * Pradesh would crowd out the one for the coast the boat is on.
 */
export async function findAlertsNear(
  location: GeoPoint,
  radiusKm = 200,
  options: {
    limit?: number;
    includeUnlocated?: boolean;
    /** When, and the other places of the trip. The position itself is always one of them. */
    trip?: WarningTrip;
  } = {},
): Promise<MarineAlert[]> {
  const { limit = 20, includeUnlocated = true, trip = {} } = options;

  const alerts = await readAlerts(
    `SELECT a.id, a.severity, a.issued_at, ${VERSION} AS version,
            ST_Distance(COALESCE(a.area, a.centroid), o.g) / 1000.0 AS distance_km
       FROM alerts a
       CROSS JOIN (
         SELECT ST_SetSRID(ST_MakePoint($2::double precision, $3::double precision), 4326)::geography AS g
       ) o
      WHERE ${ACTIVE_PREDICATE}
        AND (
          ST_DWithin(a.area, o.g, $4::double precision)
          OR (a.area IS NULL AND ST_DWithin(a.centroid, o.g, $4::double precision))
          OR ($5::boolean AND a.area IS NULL AND a.centroid IS NULL)
        )`,
    `${SEVERITY_ORDER}, near.distance_km ASC NULLS LAST`,
    500,
    [location.longitude, location.latitude, radiusKm * 1000, includeUnlocated],
  );

  const unplaced = (alert: MarineAlert): boolean => !alert.polygon && !alert.centroid;
  // No idea which coast this is: keeping everything is the safe direction.
  const coast = alerts.some(unplaced)
    ? (await findNearestFeature(location).catch(() => null))?.properties.state
    : undefined;
  const places = [location, ...(trip.places ?? [])];
  // Those that bear on the trip come first, so the limit never cuts one of them
  // to make room for a land warning.
  return byRelevance(
    alerts
      .filter((alert) => !coast || !unplaced(alert) || alertConcernsState(alert, coast))
      .map((alert) => ({ ...alert, reading: readWarning(alert, { ...trip, places }) })),
  ).slice(0, limit);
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

/** Two missed polls and a margin; never tighter than an hour. */
const FEED_FRESH_MS = Math.max(3_600_000, env.alerts.pollIntervalSeconds * 3_000);

/** How long warnings missed between two checks could still be in force. */
const GAP_MATTERS = '24 hours';

/**
 * Whether the official alert feed was actually read recently, and all of it.
 *
 * The alert table being empty means "no alerts" only if someone looked at
 * every entry. When the feed has been failing, or part of it could not be
 * read, an empty result must be reported as unverified, never as an all-clear.
 */
let statusRead: Promise<AlertFeedReport> | null = null;

/** Zones, risk and route ask this at the same moment: one reading serves all. */
export function alertFeedStatus(): Promise<AlertFeedReport> {
  statusRead ??= readFeedStatus().finally(() => {
    statusRead = null;
  });
  return statusRead;
}

async function readFeedStatus(): Promise<AlertFeedReport> {
  const { rows } = await query<{
    checked_at: Date;
    retrieved: number;
    valid: number;
    rejected: number;
    unresolved: number;
    gap: boolean;
  }>(
    `SELECT checked_at, retrieved, valid, rejected, unresolved,
            COALESCE(gap_at > now() - interval '${GAP_MATTERS}', false) AS gap
       FROM feed_coverage WHERE source_id = $1`,
    [FEED_ID],
  );
  const row = rows[0];
  if (!row) {
    return { status: 'unavailable', checkedAt: null, coverage: null };
  }
  const { retrieved, valid, rejected, unresolved, gap } = row;
  const complete = rejected === 0 && unresolved === 0 && !gap;
  return {
    status:
      Date.now() - row.checked_at.getTime() > FEED_FRESH_MS
        ? 'stale'
        : complete
          ? 'checked'
          : 'partial',
    checkedAt: row.checked_at.toISOString(),
    coverage: { retrieved, valid, rejected, unresolved, gap },
  };
}
