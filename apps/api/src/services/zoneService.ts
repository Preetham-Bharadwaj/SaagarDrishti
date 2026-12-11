import type {
  GeofenceReport,
  GeoPoint,
  MaritimeZone,
  ZoneCheck,
  ZoneKind,
} from '@saagardrishti/shared';
import { ZONE_PROXIMITY_WARNING_KM } from '@saagardrishti/shared';

import { query } from '../db/pool';
import { roundTo } from '../utils/geo';

interface ZoneRow {
  id: string;
  name: string;
  kind: ZoneKind;
  authority: string | null;
  description: string | null;
  official: boolean;
  inside: boolean;
  boundary_km: number;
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

function warningFor(row: ZoneRow): string | null {
  const distance = roundTo(row.boundary_km, 1);

  if (row.kind === 'eez') {
    return row.inside
      ? distance <= ZONE_PROXIMITY_WARNING_KM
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
  const { rows } = await query<ZoneRow>(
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
            ST_Distance(ST_Boundary(z.geom::geometry)::geography, o.g) / 1000.0 AS boundary_km
       FROM maritime_zones z
       CROSS JOIN origin o
      WHERE ST_Covers(z.geom, o.g)
         OR ST_DWithin(z.geom, o.g, $3::double precision)
      ORDER BY boundary_km ASC
      LIMIT 25`,
    [location.longitude, location.latitude, radiusKm * 1000],
  );

  const checks: ZoneCheck[] = rows.map((row) => ({
    zone: toZone(row),
    inside: row.inside,
    distanceToBoundaryKm: roundTo(row.boundary_km, 2),
    warning: warningFor(row),
  }));

  const outsideEez = rows.some((row) => row.kind === 'eez' && !row.inside);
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

  const { rows } = await query<{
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
            ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom::geometry, $1::double precision)) AS geojson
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
  const { rows } = await query<{ count: string }>(
    'SELECT count(*)::text AS count FROM maritime_zones',
  );
  return Number(rows[0]?.count ?? 0);
}
