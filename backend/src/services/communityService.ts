import {
  COMMUNITY_HAZARD_CATEGORIES,
  COMMUNITY_LIMITS,
  COMMUNITY_REPORT_CATEGORIES,
  compareZoneActivity,
  greatCircleKm,
  pfzUsable,
  ZONE_ACTIVITY,
  type CommunityCrowding,
  type CommunityDataStatus,
  type CommunityEvidence,
  type CommunityReport,
  type CommunityReportCategory,
  type GeoPoint,
  type LocationShareStatus,
  type PfzAdvisory,
  type SharedActivityCell,
  type ZoneActivity,
} from '@saagardrishti/shared';

import { query } from '../db/pool';
import { haversineKm, roundTo } from '../utils/geo';
import { HttpError } from '../utils/httpError';

/**
 * Community Insights: what fishermen chose to share, kept strictly apart from
 * official data.
 *
 * Three rules hold everywhere in this file:
 *   1. Exact coordinates never leave it. Reports are snapped to a ~1 km grid
 *      (and their distance is measured from the snapped point, or a client
 *      could triangulate the exact spot from two distances). Shared positions
 *      are grouped into ~5 km cells inside PostgreSQL, so an individual boat's
 *      position is never even read into the application.
 *      The search radius is tested against the published point too: filtering
 *      on the exact one would let many tiny-radius queries pin down a boat.
 *   2. Nothing identifies a person. No user id, name or contact goes out; a
 *      report only says `mine: true` to its own author.
 *   3. Absence is not evidence. With no reports the crowding is `unknown`,
 *      never "quiet" — most boats on the coast do not use this app.
 */

/** A report body as the service accepts it, already validated by the route. */
export interface NewReportInput {
  category: CommunityReportCategory;
  description: string | null;
  position: GeoPoint;
  ttlHours: number;
}

export interface ShareInput {
  position: GeoPoint;
  accuracyM: number;
}

/** Active reports one person may hold at once; a brake on flooding an area. */
export const MAX_ACTIVE_REPORTS_PER_USER = 20;

const REPORT_PRECISION_KM = roundTo(COMMUNITY_LIMITS.reportGridDeg * 111.32, 1);
const ACTIVITY_CELL_KM = roundTo(COMMUNITY_LIMITS.activityGridDeg * 111.32, 1);

// --- Pure helpers (exported for tests) --------------------------------------

/** Snaps a coordinate to the centre of its grid cell. */
export function snapToGrid(point: GeoPoint, gridDeg: number): GeoPoint {
  const snap = (value: number) => (Math.floor(value / gridDeg) + 0.5) * gridDeg;
  // Rounded so floating-point noise does not leak more digits than the grid has.
  return {
    latitude: roundTo(snap(point.latitude), 5),
    longitude: roundTo(snap(point.longitude), 5),
  };
}

function cellKey(point: GeoPoint, gridDeg: number): string {
  return `${Math.floor(point.latitude / gridDeg)}:${Math.floor(point.longitude / gridDeg)}`;
}

/**
 * Why a description cannot be published, or null when it can.
 *
 * Contact details are refused because the report is shown publicly next to an
 * approximate position: a phone number there identifies the author, which the
 * rest of this design goes to some length to avoid. Links are refused because
 * a field for "nets torn by debris here" has no need for one.
 */
export function descriptionProblem(text: string): string | null {
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|in|net|org|io|me|ly)\b/i.test(text)) {
    return 'Links cannot be included in a report';
  }
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(text)) {
    return 'Email addresses cannot be included in a report';
  }
  // Seven or more digits in any script ("९८४५०…" is a phone number too),
  // allowing spaces, dots and dashes between them.
  if (/(?:\p{Nd}[\s.-]*){7,}/u.test(text)) {
    return 'Phone numbers cannot be included in a report';
  }
  return null;
}

/** Collapses whitespace and strips control characters; empty becomes null. */
export function cleanDescription(text: string | null | undefined): string | null {
  if (text === null || text === undefined) {
    return null;
  }
  const cleaned = text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

interface ReportRow {
  id: string;
  mine: boolean;
  category: CommunityReportCategory;
  description: string | null;
  latitude: number;
  longitude: number;
  created_at: Date | string;
  expires_at: Date | string;
}

const iso = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString();

/** The ONLY way a report leaves this service. */
export function toPublicReport(row: ReportRow, from: GeoPoint | null): CommunityReport {
  const position = snapToGrid(
    { latitude: Number(row.latitude), longitude: Number(row.longitude) },
    COMMUNITY_LIMITS.reportGridDeg,
  );
  return {
    id: row.id,
    category: row.category,
    description: row.description,
    position,
    positionPrecisionKm: REPORT_PRECISION_KM,
    distanceKm: from ? roundTo(haversineKm(from, position), 1) : null,
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
    mine: Boolean(row.mine),
    verification: 'user_reported',
  };
}

interface CellRow {
  cell_lat: number;
  cell_lon: number;
  vessels: number;
  latest: Date | string;
}

export function toActivityCell(row: CellRow): SharedActivityCell {
  const grid = COMMUNITY_LIMITS.activityGridDeg;
  const step = COMMUNITY_LIMITS.activityTimeStepMinutes * 60_000;
  return {
    position: {
      latitude: roundTo((Number(row.cell_lat) + 0.5) * grid, 5),
      longitude: roundTo((Number(row.cell_lon) + 0.5) * grid, 5),
    },
    cellSizeKm: ACTIVITY_CELL_KM,
    participatingVessels: Number(row.vessels),
    latestUpdateAt: new Date(Math.floor(Date.parse(iso(row.latest)) / step) * step).toISOString(),
  };
}

function emptyByCategory(): Record<CommunityReportCategory, number> {
  return Object.fromEntries(COMMUNITY_REPORT_CATEGORIES.map((c) => [c, 0])) as Record<
    CommunityReportCategory,
    number
  >;
}

/** Always said, because each is always true. */
const STANDING_LIMITATIONS = [
  'Reports come from SaagarDrishti users who chose to share them. They are not verified and are not official advisories.',
  'Counts cover participating fishermen only, not every boat in the area.',
  `Shared positions are shown only where at least ${COMMUNITY_LIMITS.minBoatsPerCell} boats are close together.`,
];

/**
 * Turns raw reports and activity cells into evidence. Pure, so the honesty
 * rules — above all "no reports does not mean uncrowded" — are unit-testable.
 */
export function buildEvidence(input: {
  centre: GeoPoint;
  radiusKm: number;
  windowHours: number;
  now?: Date;
  reports: CommunityReport[];
  activity: SharedActivityCell[];
}): CommunityEvidence {
  const now = input.now ?? new Date();
  const fromIso = new Date(now.getTime() - input.windowHours * 3_600_000).toISOString();
  const byCategory = emptyByCategory();
  for (const report of input.reports) {
    byCategory[report.category] += 1;
  }

  const participatingVessels = input.activity.reduce(
    (sum, cell) => sum + cell.participatingVessels,
    0,
  );
  const hazardReports = input.reports.filter((r) =>
    COMMUNITY_HAZARD_CATEGORIES.has(r.category),
  ).length;
  const crowdingReports = byCategory.CROWDED_AREA;

  const times = [
    ...input.reports.map((r) => r.createdAt),
    ...input.activity.map((c) => c.latestUpdateAt),
  ].sort();

  const cells = new Set([
    ...input.reports.map((r) => cellKey(r.position, COMMUNITY_LIMITS.activityGridDeg)),
    ...input.activity.map((c) => cellKey(c.position, COMMUNITY_LIMITS.activityGridDeg)),
  ]);

  const observations = input.reports.length + participatingVessels;
  const status: CommunityDataStatus =
    observations === 0 ? 'none' : observations < 3 ? 'limited' : 'available';

  const crowding: CommunityCrowding =
    crowdingReports > 0 ? 'reported_crowded' : observations > 0 ? 'activity_reported' : 'unknown';

  const limitations = [...STANDING_LIMITATIONS];
  if (status === 'none') {
    limitations.push(
      'Too little has been shared here in this window to show anything, so crowding is unknown — not low.',
    );
  } else if (status === 'limited') {
    limitations.push('Only one or two observations: too few to describe the whole area.');
  }

  return {
    status,
    centre: input.centre,
    radiusKm: input.radiusKm,
    window: { fromIso, toIso: now.toISOString(), hours: input.windowHours },
    participatingVessels,
    activityReports: input.reports.length,
    crowdingReports,
    hazardReports,
    byCategory,
    latestObservationAt: times.at(-1) ?? null,
    oldestObservationAt: times[0] ?? null,
    coverageCells: cells.size,
    crowding,
    limitations,
    source: 'community_user_reported',
  };
}

/** Evidence for when the store could not be read at all. */
export function unavailableEvidence(
  centre: GeoPoint,
  radiusKm: number,
  windowHours: number,
): CommunityEvidence {
  const evidence = buildEvidence({ centre, radiusKm, windowHours, reports: [], activity: [] });
  return {
    ...evidence,
    status: 'unavailable',
    limitations: [
      'Community information could not be read right now. This says nothing about how busy the sea is.',
    ],
  };
}

// --- Database access ----------------------------------------------------------

/** Removes expired rows, so lapsed positions and reports are not retained. */
export async function purgeExpired(): Promise<void> {
  await query('DELETE FROM community_reports WHERE expires_at <= now()');
  await query('DELETE FROM community_location_shares WHERE expires_at <= now()');
}

const POINT_SQL = 'ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography';

/** SQL twin of `snapToGrid`: the published point for a stored position. */
function snappedSql(gridDeg: number): string {
  const axis = (fn: 'ST_X' | 'ST_Y') =>
    `(floor(${fn}(position::geometry) / ${gridDeg}) + 0.5) * ${gridDeg}`;
  return `ST_SetSRID(ST_MakePoint(${axis('ST_X')}, ${axis('ST_Y')}), 4326)::geography`;
}

/**
 * Radius test on the published point. The first clause is only a coarse,
 * index-friendly prefilter: it is wider than the real radius by a whole cell,
 * so it can never exclude something the second clause would have kept.
 */
function withinRadiusSql(gridDeg: number): string {
  const marginM = Math.ceil(gridDeg * 111_320 * 1.1);
  return `ST_DWithin(position, ${POINT_SQL}, $3 + ${marginM})
        AND ST_DWithin(${snappedSql(gridDeg)}, ${POINT_SQL}, $3)`;
}

export async function createReport(
  userId: string,
  input: NewReportInput,
): Promise<CommunityReport> {
  await purgeExpired();

  const active = await query<{ count: number }>(
    'SELECT count(*)::int AS count FROM community_reports WHERE user_id = $1 AND expires_at > now()',
    [userId],
  );
  if ((active.rows[0]?.count ?? 0) >= MAX_ACTIVE_REPORTS_PER_USER) {
    throw new HttpError(
      429,
      'RATE_LIMITED',
      `You already have ${MAX_ACTIVE_REPORTS_PER_USER} active reports. Withdraw one or wait for them to expire.`,
    );
  }

  const result = await query<ReportRow>(
    `INSERT INTO community_reports (user_id, category, description, position, expires_at)
     VALUES ($3, $4, $5, ${POINT_SQL}, now() + make_interval(hours => $6))
     RETURNING id, true AS mine, category, description,
               ST_Y(position::geometry) AS latitude, ST_X(position::geometry) AS longitude,
               created_at, expires_at`,
    [
      input.position.longitude,
      input.position.latitude,
      userId,
      input.category,
      input.description,
      input.ttlHours,
    ],
  );
  const row = result.rows[0];
  if (!row) {
    throw HttpError.internal('The report was not saved');
  }
  return toPublicReport(row, input.position);
}

/** Deletes the caller's own report. False when it is not theirs or not there. */
export async function withdrawReport(userId: string, reportId: string): Promise<boolean> {
  const result = await query('DELETE FROM community_reports WHERE id = $1 AND user_id = $2', [
    reportId,
    userId,
  ]);
  return (result.rowCount ?? 0) > 0;
}

export async function findReportsNear(
  centre: GeoPoint,
  radiusKm: number,
  options: {
    limit: number;
    viewerId?: string | null;
    /** Keyset pagination: only reports created strictly before this instant. */
    before?: string | null;
    sinceHours?: number | null;
  },
): Promise<CommunityReport[]> {
  const result = await query<ReportRow>(
    `SELECT id,
            COALESCE(user_id = $4::uuid, false) AS mine,
            category, description,
            ST_Y(position::geometry) AS latitude, ST_X(position::geometry) AS longitude,
            created_at, expires_at
       FROM community_reports
      WHERE status = 'visible'
        AND expires_at > now()
        AND ${withinRadiusSql(COMMUNITY_LIMITS.reportGridDeg)}
        AND ($5::timestamptz IS NULL OR created_at < $5::timestamptz)
        AND ($6::double precision IS NULL OR created_at > now() - $6::double precision * interval '1 hour')
      ORDER BY created_at DESC, id
      LIMIT $7`,
    [
      centre.longitude,
      centre.latitude,
      radiusKm * 1000,
      options.viewerId ?? null,
      options.before ?? null,
      options.sinceHours ?? null,
      options.limit,
    ],
  );
  return result.rows.map((row) => toPublicReport(row, centre));
}

/**
 * Active shared positions, counted per cell INSIDE the database: the query
 * returns only cell indices and counts, never a boat's own coordinates. Cells
 * with too few boats are dropped without a trace: saying "one or two here"
 * would be enough to follow them. Cells are fixed, and counted whole or not at
 * all, so overlapping searches cannot be subtracted to find a small one.
 */
export async function findActivityNear(
  centre: GeoPoint,
  radiusKm: number,
  /** Left out of the counts: nobody is their own "other fisherman". */
  viewerId: string | null = null,
): Promise<SharedActivityCell[]> {
  const result = await query<CellRow>(
    `SELECT floor(ST_Y(position::geometry) / $4) AS cell_lat,
            floor(ST_X(position::geometry) / $4) AS cell_lon,
            count(*)::int AS vessels,
            max(updated_at) AS latest
       FROM community_location_shares
      WHERE expires_at > now()
        AND updated_at > now() - $5::double precision * interval '1 minute'
        AND ($6::uuid IS NULL OR user_id <> $6::uuid)
        AND ${withinRadiusSql(COMMUNITY_LIMITS.activityGridDeg)}
      GROUP BY 1, 2
     HAVING count(*) >= $7
      ORDER BY vessels DESC
      LIMIT 200`,
    [
      centre.longitude,
      centre.latitude,
      radiusKm * 1000,
      COMMUNITY_LIMITS.activityGridDeg,
      COMMUNITY_LIMITS.shareStaleMinutes,
      viewerId,
      COMMUNITY_LIMITS.minBoatsPerCell,
    ],
  );
  return result.rows.map(toActivityCell);
}

export async function summariseArea(
  centre: GeoPoint,
  radiusKm: number,
  windowHours: number = COMMUNITY_LIMITS.summaryWindowHours,
  viewerId: string | null = null,
): Promise<{
  evidence: CommunityEvidence;
  reports: CommunityReport[];
  activity: SharedActivityCell[];
}> {
  const [reports, activity] = await Promise.all([
    findReportsNear(centre, radiusKm, { limit: 500, sinceHours: windowHours, viewerId }),
    findActivityNear(centre, radiusKm, viewerId),
  ]);
  return {
    // Evidence is what OTHERS shared; the viewer's own reports stay in the
    // list (marked `mine`) so they can see and withdraw them.
    evidence: buildEvidence({
      centre,
      radiusKm,
      windowHours,
      reports: reports.filter((report) => !report.mine),
      activity,
    }),
    reports,
    activity,
  };
}

/** The nearest usable advisories that have a point to measure around. */
export function comparablePfz(
  pfz: PfzAdvisory[] | undefined,
): Array<{ id: string; point: GeoPoint }> {
  const located: Array<{ id: string; point: GeoPoint; distanceKm: number }> = [];
  for (const advisory of pfz ?? []) {
    // Boats around a line from an old advisory say nothing about a zone today.
    const { checkedFor } = advisory;
    const trip = checkedFor
      ? { from: new Date(checkedFor.from), to: new Date(checkedFor.to) }
      : { from: new Date() };
    if (advisory.nearestPoint && pfzUsable(advisory, trip)) {
      located.push({
        id: advisory.id,
        point: advisory.nearestPoint,
        distanceKm: advisory.distanceKm ?? Number.POSITIVE_INFINITY,
      });
    }
  }
  return located
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, MAX_PFZ_COMPARED)
    .map(({ id, point }) => ({ id, point }));
}

const MAX_PFZ_COMPARED = 6;

/**
 * What is shared near each fishing zone, and how the zones compare: two queries for
 * all of them together. The same rules as everywhere here: whole published cells
 * only, reports by their published point, the asker left out of both.
 */
export async function activityAroundZones(
  zones: ReadonlyArray<{ id: string; point: GeoPoint }>,
  trip: { from: Date; now?: Date },
  viewerId: string | null = null,
): Promise<Map<string, ZoneActivity>> {
  if (zones.length === 0) return new Map();
  // One box around all the circles, wider by more than a cell, so that every cell kept
  // below was counted whole. The circles themselves are cut from published points, in
  // code: measuring to each zone in the database took four times as long.
  const { radiusKm } = ZONE_ACTIVITY;
  const marginLat = radiusKm / 110 + COMMUNITY_LIMITS.activityGridDeg * 2;
  const lats = zones.map(({ point }) => point.latitude);
  const lons = zones.map(({ point }) => point.longitude);
  const marginLon = marginLat / Math.cos((Math.max(...lats.map(Math.abs)) * Math.PI) / 180);
  const box = [
    Math.min(...lons) - marginLon,
    Math.min(...lats) - marginLat,
    Math.max(...lons) + marginLon,
    Math.max(...lats) + marginLat,
  ];
  const inBox = 'position && ST_MakeEnvelope($1, $2, $3, $4, 4326)::geography';
  const [boats, said] = await Promise.all([
    query<CellRow>(
      `SELECT floor(ST_Y(position::geometry) / $5) AS cell_lat,
              floor(ST_X(position::geometry) / $5) AS cell_lon,
              count(*)::int AS vessels,
              max(updated_at) AS latest
         FROM community_location_shares
        WHERE expires_at > now()
          AND updated_at > now() - $6::double precision * interval '1 minute'
          AND ($7::uuid IS NULL OR user_id <> $7::uuid)
          AND ${inBox}
        GROUP BY 1, 2
       HAVING count(*) >= $8`,
      [
        ...box,
        COMMUNITY_LIMITS.activityGridDeg,
        COMMUNITY_LIMITS.shareStaleMinutes,
        viewerId,
        COMMUNITY_LIMITS.minBoatsPerCell,
      ],
    ),
    // One person saying the same thing of the same place many times said it once.
    query<{ category: CommunityReportCategory; latitude: number; longitude: number }>(
      `SELECT category, latitude, longitude FROM (
       SELECT DISTINCT user_id, category,
              (floor(ST_Y(position::geometry) / $5) + 0.5) * $5 AS latitude,
              (floor(ST_X(position::geometry) / $5) + 0.5) * $5 AS longitude
         FROM community_reports
        WHERE status = 'visible'
          AND expires_at > now()
          AND created_at > now() - $6::double precision * interval '1 hour'
          AND ($7::uuid IS NULL OR user_id <> $7::uuid)
          AND ${inBox}) AS said
        LIMIT 2000`,
      [...box, COMMUNITY_LIMITS.reportGridDeg, COMMUNITY_LIMITS.summaryWindowHours, viewerId],
    ),
  ]);
  const cells = boats.rows.map(toActivityCell);
  const reports = said.rows.map(({ category, latitude, longitude }) => ({
    category,
    position: { latitude: Number(latitude), longitude: Number(longitude) },
  }));
  const near = <T extends { position: GeoPoint }>(entries: T[], point: GeoPoint): T[] =>
    entries.filter(({ position }) => greatCircleKm(position, point) <= radiusKm);
  return compareZoneActivity(
    zones.map(({ id, point }) => ({
      id,
      point,
      cells: near(cells, point),
      reports: near(reports, point),
    })),
    { from: trip.from, now: trip.now ?? new Date() },
  );
}

// --- Location sharing ---------------------------------------------------------

interface ShareRow {
  consented_at: Date | string;
  updated_at: Date | string;
  expires_at: Date | string;
  accuracy_m: number;
}

const NOT_SHARING: LocationShareStatus = {
  sharing: false,
  consentedAt: null,
  updatedAt: null,
  expiresAt: null,
  accuracyM: null,
};

function toStatus(row: ShareRow | undefined): LocationShareStatus {
  if (!row) {
    return NOT_SHARING;
  }
  return {
    sharing: true,
    consentedAt: iso(row.consented_at),
    updatedAt: iso(row.updated_at),
    expiresAt: iso(row.expires_at),
    accuracyM: Math.round(Number(row.accuracy_m)),
  };
}

const SHARE_RETURNING = 'RETURNING consented_at, updated_at, expires_at, accuracy_m';

export async function getShareStatus(userId: string): Promise<LocationShareStatus> {
  const result = await query<ShareRow>(
    `SELECT consented_at, updated_at, expires_at, accuracy_m
       FROM community_location_shares
      WHERE user_id = $1 AND expires_at > now()`,
    [userId],
  );
  return toStatus(result.rows[0]);
}

/** Opt-in. Re-enabling restarts the clock with a fresh consent time. */
export async function enableSharing(
  userId: string,
  input: ShareInput & { durationMinutes: number },
): Promise<LocationShareStatus> {
  await purgeExpired();
  const result = await query<ShareRow>(
    `INSERT INTO community_location_shares
       (user_id, position, accuracy_m, consented_at, updated_at, expires_at)
     VALUES ($3, ${POINT_SQL}, $4, now(), now(), now() + make_interval(mins => $5))
     ON CONFLICT (user_id) DO UPDATE
       SET position = EXCLUDED.position,
           accuracy_m = EXCLUDED.accuracy_m,
           consented_at = EXCLUDED.consented_at,
           updated_at = EXCLUDED.updated_at,
           expires_at = EXCLUDED.expires_at
     ${SHARE_RETURNING}`,
    [
      input.position.longitude,
      input.position.latitude,
      userId,
      input.accuracyM,
      input.durationMinutes,
    ],
  );
  return toStatus(result.rows[0]);
}

/**
 * Overwrites the one stored position. Refuses when sharing is off or has
 * lapsed: an update must never quietly re-enable sharing without consent.
 */
export async function updateSharedLocation(
  userId: string,
  input: ShareInput,
): Promise<LocationShareStatus> {
  const result = await query<ShareRow>(
    `UPDATE community_location_shares
        SET position = ${POINT_SQL}, accuracy_m = $4, updated_at = now()
      WHERE user_id = $3 AND expires_at > now()
      ${SHARE_RETURNING}`,
    [input.position.longitude, input.position.latitude, userId, input.accuracyM],
  );
  if (!result.rows[0]) {
    await query('DELETE FROM community_location_shares WHERE user_id = $1', [userId]);
    throw new HttpError(
      409,
      'VALIDATION_ERROR',
      'Location sharing is off or has ended. Turn it on again to share.',
    );
  }
  return toStatus(result.rows[0]);
}

/** Stops sharing immediately and keeps nothing behind. */
export async function disableSharing(userId: string): Promise<void> {
  await query('DELETE FROM community_location_shares WHERE user_id = $1', [userId]);
}
