import type {
  CoverageGap,
  DataClass,
  GeoDataset,
  GeofenceReport,
  GeoPoint,
  LineStatus,
  Position,
  ZoneCheck,
  ZoneKind,
  ZoneProvenance,
  ZoneRule,
} from '@saagardrishti/shared';
import {
  AREA_KINDS,
  coverageGap,
  DATA_CLASSES,
  isAreaKind,
  ZONE_PROXIMITY_WARNING_KM,
} from '@saagardrishti/shared';

import { boundaryTables, TODAY } from '../db/boundaryTables';
import { query } from '../db/pool';
import { referenceQuery } from '../db/referenceQuery';
import { isSettlement } from './locationRegistry';
import type { TrackLeg } from './track';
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
  /** Set for a line, which has no inside. */
  data_class?: DataClass;
}

export function warningFor(row: ZoneRow, inTerritorialWaters = false): string | null {
  const distance = roundTo(row.boundary_km, 1);

  // These waters start at the beach, so from a quay their near edge is the
  // landward one: a harbour was told it was "1 km outside" Indian waters.
  if (row.on_land && (row.kind === 'territorial_waters' || row.kind === 'eez')) {
    return null;
  }

  if (row.data_class !== undefined) {
    if (row.kind !== 'international_boundary' || distance > ZONE_PROXIMITY_WARNING_KM) return null;
    return `The mapped line between ${row.name} is about ${distance} km away. ${
      row.data_class === 'official_documentary'
        ? 'It follows the published agreement'
        : 'It comes from a research dataset'
    } and is not for navigation; this app cannot tell which side of it you are on.`;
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

  if (isAreaKind(row.kind)) {
    // An outline nobody official drew (a circle round a park's centre, a
    // volunteer's map) supports "may be", never "is inside".
    if (!row.official) {
      return row.inside || distance <= ZONE_PROXIMITY_WARNING_KM
        ? `${row.name} may be near this position. Its outline here is approximate, not its legal limit; fishing may be restricted there.`
        : null;
    }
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
 * Geofence check for one position, worded for an answer. The measurements are
 * the safety watch's own, so the two can never disagree.
 */
export async function checkGeofence(
  location: GeoPoint,
  radiusKm = 60,
  options: SurveyOptions = {},
): Promise<GeofenceReport> {
  const survey = await surveyZones(location, radiusKm, options);
  // Gangolli lies in the water of our coastline, 1 km "outside" the EEZ's beach edge.
  const onLand = survey.onLand || isSettlement(location);
  const inTerritorialWaters = survey.zones.some(
    (zone) => zone.kind === 'territorial_waters' && zone.inside,
  );

  const checks: ZoneCheck[] = survey.zones.map((zone) => {
    const { official, authority } = zone.provenance;
    return {
      zone: {
        id: zone.id,
        name: zone.name,
        kind: zone.kind,
        // Derived polygons carry no authority, and the UI must be able to say so.
        authority: official
          ? authority
          : zone.dataClass === 'derived_approximation'
            ? 'Derived approximation — not an official boundary'
            : zone.provenance.source,
        description: zone.description ?? null,
        neighbour: zone.neighbour ?? null,
        ...(zone.dataClass ? { dataClass: zone.dataClass } : {}),
        ...(zone.fishing ? { fishing: closedOnly(zone.fishing, zone.noFishing) } : {}),
        ...(zone.transit ? { transit: closedOnly(zone.transit, zone.noEntry) } : {}),
      },
      inside: zone.inside,
      distanceToBoundaryKm: roundTo(zone.distanceKm, 2),
      warning: warningFor(
        {
          id: zone.id,
          name: zone.name,
          kind: zone.kind,
          authority,
          description: null,
          official,
          inside: zone.inside,
          boundary_km: zone.distanceKm,
          on_land: onLand,
          ...(zone.line ? { data_class: zone.dataClass } : {}),
        },
        inTerritorialWaters,
      ),
    };
  });

  return {
    location,
    checks,
    requiresAttention: checks.some(({ zone, inside, warning }) =>
      zone.kind === 'eez' || zone.kind === 'international_boundary'
        ? warning !== null
        : inside && isAreaKind(zone.kind),
    ),
    internationalBoundaryLoaded: survey.internationalBoundaryLoaded,
    boundary: {
      basis: onLand ? 'land' : 'place',
      lines: survey.zones.flatMap((zone) =>
        zone.line
          ? [
              {
                id: zone.id,
                name: zone.name,
                kind: zone.kind,
                neighbour: zone.neighbour ?? null,
                distanceKm: roundTo(zone.distanceKm, 1),
                nearestPoint: zone.nearestPoint,
                dataClass: zone.dataClass ?? 'derived_approximation',
                legalStatus: zone.legalStatus ?? 'computed',
                source: zone.provenance.source,
                sourceUrl: zone.sourceUrl ?? null,
                effectiveOn: zone.effectiveOn ?? null,
                note: zone.provenance.usageNote,
                conflict: zone.conflict === true,
              },
            ]
          : [],
      ),
      reachKm: radiusKm,
      lineReachKm: options.lineRadiusKm ?? radiusKm,
      gap: survey.gap ?? null,
      uncertain: false,
      movement: 'unknown',
      possibleCrossing: false,
    },
  };
}

/** "Prohibited" is said only where a verified source closes it, and does so now. */
const closedOnly = (rule: ZoneRule, closed: boolean | undefined): ZoneRule =>
  closed ? 'prohibited' : rule === 'prohibited' ? 'restricted' : rule;

/** How the approximate shapes in `seedGeo.ts` were made, said plainly. */
const derivedFrom = (kind: ZoneKind): string =>
  kind === 'marine_protected_area'
    ? 'SaagarDrishti: a circle around the published centre'
    : 'SaagarDrishti: derived from the Natural Earth coastline';

/** Whether the data holds any real international boundary to be near to. */
export async function hasInternationalBoundary(): Promise<boolean> {
  const { zones, lines } = await boundaryTables();
  const { rows } = await referenceQuery<{ loaded: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM ${zones} z WHERE z.kind = 'international_boundary' AND z.official)
         -- A line this app worked out is no boundary of anybody's: it never counts.
         OR EXISTS (SELECT 1 FROM ${lines} l WHERE l.kind = 'international_boundary'
                      AND l.data_class IS DISTINCT FROM 'derived_approximation') AS loaded`,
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
  /** A line: it has two sides and no inside. */
  line?: boolean;
  description?: string | null;
  dataClass?: DataClass;
  /** ISO code of the country on the other side. */
  neighbour?: string | null;
  legalStatus?: LineStatus;
  sourceUrl?: string | null;
  effectiveOn?: string | null;
  fishing?: ZoneRule;
  transit?: ZoneRule;
  /** A verified source closes it, and does so today. */
  noEntry?: boolean;
  noFishing?: boolean;
  /** The source's own last day is past. */
  outOfDate?: boolean;
  /** Two sources put it in clearly different places. */
  conflict?: boolean;
}

export interface ZoneSurvey {
  onLand: boolean;
  zones: ZoneMeasurement[];
  /** Whether any real international boundary is loaded, anywhere. */
  internationalBoundaryLoaded: boolean;
  /** A neighbour's boundary that is missing here, or does not exist. */
  gap?: CoverageGap | null;
}

/** Two drawings of one line further apart than this do not agree. */
const AGREE_KM = 1;
const CLASS_RANK: readonly DataClass[] = DATA_CLASSES;

/**
 * One line per neighbour. The better source speaks, unless another puts the
 * line clearly nearer: then that one does, and the disagreement is said.
 */
export function chooseLines(found: readonly ZoneMeasurement[]): ZoneMeasurement[] {
  const byBoundary = new Map<string, ZoneMeasurement[]>();
  for (const line of found) {
    byBoundary.set(line.id, [...(byBoundary.get(line.id) ?? []), line]);
  }
  return [...byBoundary.values()].map((same) => {
    const rank = (line: ZoneMeasurement): number =>
      CLASS_RANK.indexOf(line.dataClass ?? 'derived_approximation');
    // Nearest first already: the first of each source is its distance.
    const best = same.reduce((a, b) => (rank(b) < rank(a) ? b : a));
    const others = same.filter((line) => line.dataClass !== best.dataClass);
    const nearestOther = others[0];
    const conflict =
      nearestOther !== undefined && Math.abs(nearestOther.distanceKm - best.distanceKm) > AGREE_KM;
    const speaking = conflict && nearestOther.distanceKm < best.distanceKm ? nearestOther : best;
    return { ...speaking, conflict };
  });
}

export interface SurveyOptions {
  /** How far off a boundary line is still looked for; a question reaches further. */
  lineRadiusKm?: number;
  /** The day asked about, YYYY-MM-DD on the Indian calendar: a closure has its season. */
  day?: string;
}

/**
 * Every zone around a position, with the distance to its edge and where that
 * edge is. `checkGeofence` above words its findings for an answer; the safety
 * watch has to compare one check with the next, so it needs the measurements.
 */
export async function surveyZones(
  location: GeoPoint,
  radiusKm = 60,
  options: SurveyOptions = {},
): Promise<ZoneSurvey> {
  const tables = await boundaryTables();
  const near = [location.longitude, location.latitude, radiusKm * 1000];
  const day = `coalesce($4::date, ${TODAY})`;
  const ORIGIN = `SELECT ST_SetSRID(ST_MakePoint($1::double precision, $2::double precision), 4326) AS p`;
  const [{ rows: areas }, { rows: lines }, { rows: facts }] = await Promise.all([
    referenceQuery<AreaRow>(
      `WITH origin AS (${ORIGIN}), nearby AS (
         SELECT z.*, ST_Boundary(z.geom::geometry) AS edge, o.p
           FROM ${tables.zones} z
           CROSS JOIN origin o
          WHERE ST_DWithin(z.geom, o.p::geography, $3::double precision)
            AND ${tables.inForce('z', day, day)}
       )
       SELECT id, name, kind, official, authority, description, source, source_version,
              source_updated_at::text AS source_updated_at, restrictions, usage_note, source_url,
              data_class, fishing_rule, transit_rule, no_entry, no_fishing, out_of_date,
              ST_Covers(geom, p::geography) AS inside,
              ST_Distance(edge::geography, p::geography) / 1000.0 AS boundary_km,
              -- Planar, so only good enough for a bearing and a marker. The
              -- distance above is the one that counts.
              ST_X(ST_ClosestPoint(edge, p)) AS near_lon,
              ST_Y(ST_ClosestPoint(edge, p)) AS near_lat
         FROM nearby
        ORDER BY boundary_km ASC
        LIMIT 25`,
      [...near, options.day ?? null],
    ),
    referenceQuery<LineRow>(
      `WITH origin AS (${ORIGIN})
       SELECT l.name, l.kind, l.neighbour, l.legal_status, l.source_document, l.source_url,
              l.effective_on::text AS effective_on, l.note, l.dataset, l.source_version,
              l.data_class, l.out_of_date,
              ST_Distance(l.geom, o.p::geography) / 1000.0 AS boundary_km,
              ST_X(ST_ClosestPoint(l.geom::geometry, o.p)) AS near_lon,
              ST_Y(ST_ClosestPoint(l.geom::geometry, o.p)) AS near_lat
         FROM ${tables.lines} l
         CROSS JOIN origin o
        WHERE ST_DWithin(l.geom, o.p::geography, $3::double precision)
        ORDER BY boundary_km ASC
        LIMIT 25`,
      [...near.slice(0, 2), (options.lineRadiusKm ?? radiusKm) * 1000],
    ),
    referenceQuery<{ on_land: boolean; boundary_loaded: boolean; neighbours: string[] | null }>(
      `SELECT EXISTS (
                SELECT 1 FROM land_areas
                 WHERE ST_Covers(geom, ST_SetSRID(ST_MakePoint($1::double precision, $2::double precision), 4326)::geography)
              ) AS on_land,
              EXISTS (
                SELECT 1 FROM maritime_zones WHERE kind = 'international_boundary' AND official
              ) AS boundary_loaded,
              (SELECT array_agg(DISTINCT l.neighbour) FROM ${tables.lines} l
                WHERE l.neighbour IS NOT NULL) AS neighbours`,
      near.slice(0, 2),
    ),
  ]);

  const neighbours = facts[0]?.neighbours ?? [];
  const chosen = chooseLines(lines.map(lineOf));
  const borderNear = chosen.some(
    ({ kind, distanceKm }) =>
      kind === 'international_boundary' && distanceKm <= ZONE_PROXIMITY_WARNING_KM,
  );
  // Towards a neighbour the edge of our own shape is half way between two
  // coasts: a guess, and no use once the agreed line is there to measure to.
  const guessed = neighbours.length > 0 && coverageGap(location, []) !== null;
  return {
    onLand: facts[0]?.on_land === true,
    internationalBoundaryLoaded: facts[0]?.boundary_loaded === true || neighbours.length > 0,
    gap: coverageGap(location, neighbours),
    zones: [
      ...areas
        .filter(
          (row) => row.kind !== 'eez' || row.official || !guessed || (!row.inside && !borderNear),
        )
        .map(areaOf),
      ...chosen,
    ].sort((a, b) => a.distanceKm - b.distanceKm),
  };
}

interface MeasuredRow {
  name: string;
  kind: ZoneKind;
  data_class: DataClass;
  source_version: string | null;
  source_url: string | null;
  out_of_date: boolean;
  boundary_km: number;
  near_lon: number | null;
  near_lat: number | null;
}
interface AreaRow extends MeasuredRow {
  id: string;
  official: boolean;
  authority: string | null;
  description: string | null;
  source: string | null;
  source_updated_at: string | null;
  restrictions: string | null;
  usage_note: string | null;
  fishing_rule: ZoneRule;
  transit_rule: ZoneRule;
  no_entry: boolean;
  no_fishing: boolean;
  inside: boolean;
}
interface LineRow extends MeasuredRow {
  neighbour: string | null;
  legal_status: LineStatus;
  source_document: string | null;
  effective_on: string | null;
  note: string | null;
  dataset: string;
}

const lineId = (neighbour: string | null, kind: string): string =>
  `line-${neighbour ?? 'sea'}-${kind}`;

const measured = (
  row: MeasuredRow,
): Pick<
  ZoneMeasurement,
  'name' | 'kind' | 'distanceKm' | 'nearestPoint' | 'dataClass' | 'sourceUrl' | 'outOfDate'
> => ({
  name: row.name,
  kind: row.kind,
  distanceKm: row.boundary_km,
  nearestPoint:
    row.near_lon === null || row.near_lat === null
      ? null
      : { longitude: row.near_lon, latitude: row.near_lat },
  dataClass: row.data_class,
  sourceUrl: row.source_url,
  outOfDate: row.out_of_date,
});

const areaOf = (row: AreaRow): ZoneMeasurement => ({
  ...measured(row),
  id: row.id,
  inside: row.inside,
  description: row.description,
  fishing: row.no_fishing ? 'prohibited' : row.fishing_rule,
  transit: row.no_entry ? 'prohibited' : row.transit_rule,
  noEntry: row.no_entry && !row.out_of_date,
  noFishing: row.no_fishing && !row.out_of_date,
  provenance: {
    official: row.official,
    authority: row.official ? row.authority : null,
    source: row.source ?? (row.official ? null : derivedFrom(row.kind)),
    version: row.source_version,
    updatedAt: row.source_updated_at,
    restrictions: row.restrictions,
    usageNote: row.usage_note,
  },
});

const lineOf = (row: LineRow): ZoneMeasurement => ({
  ...measured(row),
  // The same from one import to the next, so that a warning stays one warning.
  id: lineId(row.neighbour, row.kind),
  line: true,
  inside: false,
  neighbour: row.neighbour,
  legalStatus: row.legal_status,
  effectiveOn: row.effective_on,
  provenance: {
    // No line here is published for use at sea, whoever signed it.
    official: row.data_class === 'authoritative_operational',
    authority: null,
    source: row.source_document ?? row.dataset,
    version: row.source_version,
    updatedAt: null,
    restrictions: null,
    usageNote: row.note,
  },
});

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
  options: { prohibitedOnly?: boolean; days?: { first: string; last: string } } = {},
): Promise<string[]> {
  if (path.length < 2) {
    return [];
  }
  const { zones, inForce } = await boundaryTables();
  const { rows } = await referenceQuery<{ name: string }>(
    `SELECT DISTINCT z.name
       FROM ${zones} z
      WHERE z.kind = ANY($3::text[])
        -- Where passing is allowed, passing through is nothing to remark on.
        AND z.transit_rule <> 'permitted'
        AND (NOT $2::boolean OR z.no_route)
        AND ${inForce('z', `coalesce($4::date, ${TODAY})`, `coalesce($5::date, ${TODAY})`)}
        AND ST_Intersects(
              z.geom,
              ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)::geography
            )
      ORDER BY z.name`,
    [
      JSON.stringify({ type: 'LineString', coordinates: path }),
      options.prohibitedOnly === true,
      AREA_KINDS,
      options.days?.first ?? null,
      options.days?.last ?? null,
    ],
  );
  return rows.map((row) => row.name);
}

/**
 * How the last few positions lie against the lines around them: for each
 * stretch between two fixes how often it cuts a line, and how far off the fix
 * is. One query for the whole track. Never cached: it is where a boat has been.
 */
export async function measureTrack(
  fixes: ReadonlyArray<{ point: GeoPoint }>,
  radiusKm = 60,
): Promise<TrackLeg[]> {
  if (fixes.length < 2) return [];
  const { lines } = await boundaryTables();
  const { rows } = await query<{
    neighbour: string | null;
    kind: string;
    data_class: string;
    fix: number;
    cuts: number;
    distance_km: number;
  }>(
    `WITH fixes AS (
       SELECT (i - 1)::int AS fix, ST_SetSRID(ST_MakePoint(x, y), 4326) AS p,
              lag(ST_SetSRID(ST_MakePoint(x, y), 4326)) OVER (ORDER BY i) AS before
         FROM unnest($1::double precision[], $2::double precision[]) WITH ORDINALITY AS t(x, y, i)
     ), near AS (
       SELECT l.neighbour, l.kind, l.data_class, l.geom FROM ${lines} l
        WHERE ST_DWithin(l.geom, (SELECT p::geography FROM fixes ORDER BY fix DESC LIMIT 1),
                         $3::double precision)
     )
     SELECT n.neighbour, n.kind, n.data_class, f.fix,
            sum(CASE WHEN f.before IS NULL THEN 0
                     ELSE ST_NumGeometries(ST_Intersection(n.geom::geometry, ST_MakeLine(f.before, f.p)))
                END)::int AS cuts,
            min(ST_Distance(n.geom, f.p::geography)) / 1000.0 AS distance_km
       FROM near n CROSS JOIN fixes f
      GROUP BY n.neighbour, n.kind, n.data_class, f.fix
      ORDER BY f.fix`,
    [
      fixes.map(({ point }) => point.longitude),
      fixes.map(({ point }) => point.latitude),
      radiusKm * 1000,
    ],
  );
  return rows.map((row) => ({
    lineId: lineId(row.neighbour, row.kind),
    dataClass: row.data_class,
    fix: row.fix,
    cuts: row.cuts,
    distanceKm: row.distance_km,
  }));
}

export interface ZoneGeometry {
  id: string;
  name: string;
  kind: string;
  official: boolean;
  /** Outlines of an area; empty for a line. */
  rings: number[][][];
  /** The line itself. A line is never closed or filled. */
  paths: number[][][];
  dataClass: DataClass;
  neighbour: string | null;
  legalStatus: LineStatus | null;
  fishing: ZoneRule | null;
  transit: ZoneRule | null;
  authority: string | null;
  source: string | null;
  sourceUrl: string | null;
  version: string | null;
  validFrom: string | null;
  validTo: string | null;
  seasonFrom: string | null;
  seasonTo: string | null;
  restrictions: string | null;
  note: string | null;
}

/** West, south, east, north. */
export type Box = readonly [number, number, number, number];

/** Whether a shape may touch the box whose corners start at parameter `from`. */
const inBox = (geom: string, from: number): string => {
  const corner = (n: number): string => `$${from + n}::double precision`;
  return `(${corner(0)} IS NULL OR ${geom}::geometry && ST_MakeEnvelope(${[0, 1, 2, 3].map(corner).join(', ')}, 4326))`;
};

/**
 * Zone outlines and boundary lines for the map. Outlines are simplified so the
 * payload stays small; a boundary line is sent as it was published, because
 * every corner of it was agreed.
 */
export async function listZoneGeometries(
  kinds?: ZoneKind[],
  simplifyDegrees = 0.02,
  box?: Box,
): Promise<ZoneGeometry[]> {
  const tables = await boundaryTables();
  const wanted = kinds && kinds.length > 0 ? kinds : null;
  const corners = box ?? [null, null, null, null];

  const [{ rows: areas }, { rows: lines }] = await Promise.all([
    referenceQuery<
      Omit<ZoneGeometry, 'rings' | 'paths' | 'neighbour' | 'legalStatus'> & { geojson: string }
    >(
      `SELECT z.id, z.name, z.kind, z.official, z.data_class AS "dataClass",
              CASE WHEN z.no_fishing THEN 'prohibited' ELSE z.fishing_rule END AS fishing,
              CASE WHEN z.no_entry THEN 'prohibited' ELSE z.transit_rule END AS transit,
              z.authority, z.source, z.source_url AS "sourceUrl", z.source_version AS version,
              z.valid_from::text AS "validFrom", z.valid_to::text AS "validTo",
              z.season_from AS "seasonFrom", z.season_to AS "seasonTo", z.restrictions,
              z.usage_note AS note,
              ST_AsGeoJSON(ST_SimplifyPreserveTopology(z.geom::geometry, $1::double precision), 5) AS geojson
         FROM ${tables.zones} z
        WHERE ($2::text[] IS NULL OR z.kind = ANY($2::text[]))
          AND (z.valid_to IS NULL OR z.valid_to >= ${TODAY})
          -- Half way between two coasts is nobody's boundary: once the agreed
          -- lines are here it is not drawn beside them.
          AND NOT (z.kind = 'eez' AND NOT z.official
                   AND EXISTS (SELECT 1 FROM ${tables.lines} l WHERE l.kind = 'international_boundary'))
          AND ${inBox('z.geom', 3)}
        ORDER BY z.kind, z.name`,
      [simplifyDegrees, wanted, ...corners],
    ),
    referenceQuery<Omit<ZoneGeometry, 'rings' | 'paths' | 'id'> & { geojson: string; key: string }>(
      // The better source of one boundary is drawn, not two lines side by side.
      `SELECT l.segment_key AS key, l.name, l.kind,
              l.data_class = 'authoritative_operational' AS official,
              l.data_class AS "dataClass", l.neighbour, l.legal_status AS "legalStatus",
              NULL AS fishing, NULL AS transit, NULL AS authority,
              coalesce(l.source_document, l.dataset) AS source, l.source_url AS "sourceUrl",
              l.source_version AS version, l.effective_on::text AS "validFrom", NULL AS "validTo",
              NULL AS "seasonFrom", NULL AS "seasonTo", NULL AS restrictions, l.note,
              ST_AsGeoJSON(l.geom, 5) AS geojson
         FROM ${tables.lines} l
        WHERE ($1::text[] IS NULL OR l.kind = ANY($1::text[]))
          AND NOT (l.data_class = 'research_grade' AND l.neighbour IS NOT NULL
                   AND EXISTS (SELECT 1 FROM ${tables.lines} b
                                WHERE b.neighbour = l.neighbour AND b.kind = l.kind
                                  AND b.data_class <> 'research_grade'))
          AND ${inBox('l.geom', 2)}
        ORDER BY l.kind, l.name, l.segment_key`,
      [wanted, ...corners],
    ),
  ]);

  return [
    ...areas.flatMap(({ geojson, ...row }) => {
      const rings = partsOf(geojson, 'Polygon');
      return rings.length === 0
        ? []
        : [{ ...row, neighbour: null, legalStatus: null, rings, paths: [] }];
    }),
    ...lines.flatMap(({ geojson, key, ...row }) => {
      const paths = partsOf(geojson, 'LineString');
      return paths.length === 0 ? [] : [{ ...row, id: `line-${key}`, rings: [], paths }];
    }),
  ];
}

/** The rings or the lines of a shape as one flat list; none of a shape of another sort. */
function partsOf(geojson: string, type: 'Polygon' | 'LineString'): number[][][] {
  try {
    const shape = JSON.parse(geojson) as { type: string; coordinates: unknown };
    if (shape.type === 'LineString' && type === 'LineString') {
      return [shape.coordinates as number[][]];
    }
    // The outline of a polygon and the parts of a line are nested alike.
    if (shape.type === (type === 'Polygon' ? 'Polygon' : 'MultiLineString')) {
      return shape.coordinates as number[][][];
    }
    return shape.type === 'MultiPolygon' && type === 'Polygon'
      ? (shape.coordinates as number[][][][]).flat()
      : [];
  } catch {
    return [];
  }
}

/** The register, as anybody may read it: what is loaded, whose it is, what it may decide. */
export async function listDatasets(): Promise<GeoDataset[]> {
  const { migrated } = await boundaryTables();
  if (!migrated) return [];
  const { rows } = await referenceQuery<GeoDataset>(
    `SELECT d.id, d.name, d.issuer, d.authority, d.source_url AS "sourceUrl",
            d.source_version AS version, d.published_on::text AS "publishedOn",
            d.retrieved_on::text AS "retrievedOn", d.effective_on::text AS "effectiveOn",
            d.expires_on::text AS "expiresOn", d.source_crs AS "sourceCrs", d.transformation,
            d.horizontal_accuracy_m AS "accuracyM", d.coverage, d.licence, d.attribution,
            d.permitted_use AS "permittedUse", d.restrictions, d.verification,
            d.legal_status AS "legalStatus", d.source_document AS "sourceDocument", d.checksum,
            d.active_revision AS revision, d.last_validated_at AS "validatedAt",
            json_build_object('visualise', d.can_visualise, 'proximity', d.can_warn_proximity,
                              'enforce', d.can_enforce, 'route', d.can_decide_route,
                              'pfz', d.can_decide_pfz, 'legal', d.can_classify_legal) AS capabilities,
            (SELECT count(*)::int FROM maritime_zones z WHERE z.dataset_id = d.id) AS areas,
            (SELECT count(*)::int FROM maritime_lines l WHERE l.dataset_id = d.id) AS lines
       FROM geo_datasets d
      ORDER BY d.id`,
  );
  return rows;
}

export async function countZones(): Promise<number> {
  const { rows } = await referenceQuery<{ count: string }>(
    'SELECT count(*)::text AS count FROM maritime_zones',
  );
  return Number(rows[0]?.count ?? 0);
}
