import type {
  GeofenceReport,
  GeoPoint,
  MaritimeZone,
  Position,
  ZoneCheck,
  ZoneKind,
  ZoneProvenance,
} from '@saagardrishti/shared';
import { ZONE_PROXIMITY_WARNING_KM } from '@saagardrishti/shared';

import { referenceQuery } from '../db/referenceQuery';
import { roundTo } from '../utils/geo';

export interface ZoneRow {
  id: string;
  name: string;
  kind: ZoneKind;
  authority: string | null;
  description: string | null;
  official: boolean;
  inside: boolean;
  boundary_km: number;
  /** Whether the position itself is on land. The same in every row. */
  on_land?: boolean;
}

function toZone(row: ZoneRow): MaritimeZone {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    // Derived polygons carry no authority, and the UI must be able to say so.
    authority: row.official ? row.authority : 'Derived approximation — not an official boundary',
    description: row.description,
  };
}

export function warningFor(row: ZoneRow, inTerritorialWaters = false): string | null {
  const distance = roundTo(row.boundary_km, 1);

  // These waters start at the beach, so from a quay their near edge is the
  // landward one: a harbour was told it was "1 km outside" Indian waters.
  if (row.on_land && (row.kind === 'territorial_waters' || row.kind === 'eez')) {
    return null;
  }

  // A line we drew ourselves supports no statement about where a country's
  // waters end, or about having crossed into another's.
  if (!row.official && (row.kind === 'eez' || row.kind === 'international_boundary')) {
    const near = distance <= ZONE_PROXIMITY_WARNING_KM;
    const harbourSide = row.kind === 'eez' && row.inside && inTerritorialWaters;
    return (near && !harbourSide) || (row.kind === 'eez' && !row.inside)
      ? `An approximate line for the limit of Indian waters is about ${distance} km away. It is not the legal boundary, and this app cannot tell which side of the real one you are on. Check with the Coast Guard or your harbour.`
      : null;
  }

  if (row.kind === 'eez') {
    // The EEZ polygon's landward edge hugs the coast, so boundary_km is small for
    // every harbour. Inside the 12 nm territorial sea the 200 nm outer limit is
    // far away; without this check each boat in port was told it was about to
    // leave Indian jurisdiction. Lateral limits are international_boundary rows.
    return row.inside
      ? distance <= ZONE_PROXIMITY_WARNING_KM && !inTerritorialWaters
        ? `You are about ${distance} km inside the outer limit of the ${row.name}. Beyond it you leave Indian jurisdiction.`
        : null
      : `This position appears to be outside the ${row.name}.`;
  }

  if (row.kind === 'international_boundary') {
    return row.inside || distance <= ZONE_PROXIMITY_WARNING_KM
      ? `You are about ${distance} km from the ${row.name}. Crossing it risks detention by the neighbouring state.`
      : null;
  }

  if (row.kind === 'restricted_area' || row.kind === 'marine_protected_area') {
    return row.inside
      ? `This position is inside ${row.name}, where fishing may be restricted or prohibited.`
      : distance <= ZONE_PROXIMITY_WARNING_KM
        ? `${row.name} begins about ${distance} km away.`
        : null;
  }

  if (row.kind === 'territorial_waters' && !row.inside && distance <= ZONE_PROXIMITY_WARNING_KM) {
    return `You are about ${distance} km outside ${row.name}.`;
  }

  return null;
}

/**
 * Geofence check for one position.
 *
 * Considers zones that either contain the point or lie within the search
 * radius of it, so a boat is warned before it crosses rather than after.
 */
export async function checkGeofence(location: GeoPoint, radiusKm = 60): Promise<GeofenceReport> {
  const { rows } = await referenceQuery<ZoneRow>(
    `WITH origin AS (
       SELECT ST_SetSRID(ST_MakePoint($1::double precision, $2::double precision), 4326)::geography AS g
     )
     SELECT z.id,
            z.name,
            z.kind,
            z.authority,
            z.description,
            z.official,
            ST_Covers(z.geom, o.g) AS inside,
            EXISTS (SELECT 1 FROM land_areas l WHERE ST_Covers(l.geom, o.g)) AS on_land,
            ST_Distance(ST_Boundary(z.geom::geometry)::geography, o.g) / 1000.0 AS boundary_km
       FROM maritime_zones z
       CROSS JOIN origin o
      WHERE ST_Covers(z.geom, o.g)
         OR ST_DWithin(z.geom, o.g, $3::double precision)
      ORDER BY boundary_km ASC
      LIMIT 25`,
    [location.longitude, location.latitude, radiusKm * 1000],
  );

  const inTerritorialWaters = rows.some((row) => row.kind === 'territorial_waters' && row.inside);

  const checks: ZoneCheck[] = rows.map((row) => ({
    zone: toZone(row),
    inside: row.inside,
    distanceToBoundaryKm: roundTo(row.boundary_km, 2),
    warning: warningFor(row, inTerritorialWaters),
  }));

  const outsideEez = rows.some((row) => row.kind === 'eez' && !row.inside && !row.on_land);
  const insideRestricted = rows.some(
    (row) => row.inside && (row.kind === 'restricted_area' || row.kind === 'marine_protected_area'),
  );
  const nearBoundary = checks.some(
    (check) =>
      check.warning !== null &&
      (check.zone.kind === 'international_boundary' || check.zone.kind === 'eez'),
  );

  return {
    location,
    checks,
    requiresAttention: outsideEez || insideRestricted || nearBoundary,
  };
}

/** How the approximate shapes in `seedGeo.ts` were made, said plainly. */
const derivedFrom = (kind: ZoneKind): string =>
  kind === 'marine_protected_area'
    ? 'SaagarDrishti: a circle around the published centre'
    : 'SaagarDrishti: derived from the Natural Earth coastline';

/** Whether the data holds any real international boundary to be near to. */
export async function hasInternationalBoundary(): Promise<boolean> {
  const { rows } = await referenceQuery<{ loaded: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM maritime_zones WHERE kind = 'international_boundary' AND official
     ) AS loaded`,
  );
  return rows[0]?.loaded === true;
}

/** One zone as the safety watch sees it, measured by PostGIS on the spheroid. */
export interface ZoneMeasurement {
  id: string;
  name: string;
  kind: ZoneKind;
  inside: boolean;
  distanceKm: number;
  nearestPoint: GeoPoint | null;
  provenance: ZoneProvenance;
}

export interface ZoneSurvey {
  onLand: boolean;
  zones: ZoneMeasurement[];
  /** Whether any real international boundary is loaded, anywhere. */
  internationalBoundaryLoaded: boolean;
}

/**
 * Every zone around a position, with the distance to its edge and where that
 * edge is. `checkGeofence` above words its findings for an answer; the safety
 * watch has to compare one check with the next, so it needs the measurements.
 */
export async function surveyZones(location: GeoPoint, radiusKm = 60): Promise<ZoneSurvey> {
  const { rows } = await referenceQuery<{
    id: string;
    name: string;
    kind: ZoneKind;
    official: boolean;
    authority: string | null;
    source: string | null;
    source_version: string | null;
    source_updated_at: string | null;
    restrictions: string | null;
    usage_note: string | null;
    inside: boolean;
    boundary_km: number;
    near_lon: number | null;
    near_lat: number | null;
  }>(
    `WITH origin AS (
       SELECT ST_SetSRID(ST_MakePoint($1::double precision, $2::double precision), 4326) AS p
     ), nearby AS (
       SELECT z.*, ST_Boundary(z.geom::geometry) AS edge, o.p
         FROM maritime_zones z
         CROSS JOIN origin o
        WHERE ST_DWithin(z.geom, o.p::geography, $3::double precision)
     )
     SELECT id, name, kind, official, authority, source, source_version,
            source_updated_at::text AS source_updated_at, restrictions, usage_note,
            ST_Covers(geom, p::geography) AS inside,
            ST_Distance(edge::geography, p::geography) / 1000.0 AS boundary_km,
            -- Planar, so only good enough for a bearing and a marker. The
            -- distance above is the one that counts.
            ST_X(ST_ClosestPoint(edge, p)) AS near_lon,
            ST_Y(ST_ClosestPoint(edge, p)) AS near_lat
       FROM nearby
      ORDER BY boundary_km ASC
      LIMIT 25`,
    [location.longitude, location.latitude, radiusKm * 1000],
  );
  const { rows: facts } = await referenceQuery<{ on_land: boolean; boundary_loaded: boolean }>(
    `SELECT EXISTS (
              SELECT 1 FROM land_areas
               WHERE ST_Covers(geom, ST_SetSRID(ST_MakePoint($1::double precision, $2::double precision), 4326)::geography)
            ) AS on_land,
            EXISTS (
              SELECT 1 FROM maritime_zones WHERE kind = 'international_boundary' AND official
            ) AS boundary_loaded`,
    [location.longitude, location.latitude],
  );

  return {
    onLand: facts[0]?.on_land === true,
    internationalBoundaryLoaded: facts[0]?.boundary_loaded === true,
    zones: rows.map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      inside: row.inside,
      distanceKm: row.boundary_km,
      nearestPoint:
        row.near_lon === null || row.near_lat === null
          ? null
          : { longitude: row.near_lon, latitude: row.near_lat },
      provenance: {
        official: row.official,
        authority: row.official ? row.authority : null,
        source: row.source ?? (row.official ? null : derivedFrom(row.kind)),
        version: row.source_version,
        updatedAt: row.source_updated_at,
        restrictions: row.restrictions,
        usageNote: row.usage_note,
      },
    })),
  };
}

/**
 * Restricted and protected areas a path runs through.
 *
 * The router already keeps off its own blocked grid cells, but those are
 * kilometres wide and its ends are deliberately unblocked. This asks PostGIS
 * about the finished line itself, independently of how it was planned.
 */
export async function restrictedAreasCrossed(
  path: Position[],
  /** Only areas a verified source closes; a derived outline proves nothing. */
  options: { prohibitedOnly?: boolean } = {},
): Promise<string[]> {
  if (path.length < 2) {
    return [];
  }
  const { rows } = await referenceQuery<{ name: string }>(
    `SELECT DISTINCT z.name
       FROM maritime_zones z
      WHERE z.kind IN ('restricted_area', 'marine_protected_area')
        AND (NOT $2::boolean OR (z.official AND z.kind = 'restricted_area'))
        AND ST_Intersects(
              z.geom,
              ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)::geography
            )
      ORDER BY z.name`,
    [JSON.stringify({ type: 'LineString', coordinates: path }), options.prohibitedOnly === true],
  );
  return rows.map((row) => row.name);
}

export interface ZoneGeometry {
  id: string;
  name: string;
  kind: string;
  official: boolean;
  rings: number[][][];
}

/** Zone outlines for the map, simplified so the payload stays small. */
export async function listZoneGeometries(
  kinds?: ZoneKind[],
  simplifyDegrees = 0.02,
): Promise<ZoneGeometry[]> {
  const params: unknown[] = [simplifyDegrees];
  let filter = '';
  if (kinds && kinds.length > 0) {
    params.push(kinds);
    filter = `WHERE kind = ANY($${params.length}::text[])`;
  }

  const { rows } = await referenceQuery<{
    id: string;
    name: string;
    kind: string;
    official: boolean;
    geojson: string;
  }>(
    `SELECT id,
            name,
            kind,
            official,
            ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom::geometry, $1::double precision), 5) AS geojson
       FROM maritime_zones
       ${filter}
      ORDER BY kind, name`,
    params,
  );

  return rows.flatMap((row) => {
    try {
      const parsed = JSON.parse(row.geojson) as { type: string; coordinates: unknown };
      // Normalise Polygon and MultiPolygon to a flat list of rings.
      const rings: number[][][] =
        parsed.type === 'Polygon'
          ? (parsed.coordinates as number[][][])
          : parsed.type === 'MultiPolygon'
            ? (parsed.coordinates as number[][][][]).flat()
            : [];
      return rings.length === 0
        ? []
        : [{ id: row.id, name: row.name, kind: row.kind, official: row.official, rings }];
    } catch {
      return [];
    }
  });
}

export async function countZones(): Promise<number> {
  const { rows } = await referenceQuery<{ count: string }>(
    'SELECT count(*)::text AS count FROM maritime_zones',
  );
  return Number(rows[0]?.count ?? 0);
}
