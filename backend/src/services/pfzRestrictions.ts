import {
  AREA_KINDS,
  countryName,
  coverageGap,
  type DataClass,
  type GeoPoint,
  type PfzAdvisory,
  type PfzRestriction,
  type ZoneRule,
} from '@saagardrishti/shared';

import type { TripDays } from './routeNetwork';
import { env } from '../config/env';
import { boundaryTables, TODAY } from '../db/boundaryTables';
import { referenceQuery } from '../db/referenceQuery';
import { roundTo } from '../utils/geo';

/**
 * Whether boundaries and area rules speak against a fishing zone.
 *
 * INCOIS publishes a zone as a line, sometimes in several pieces, and the line
 * is what is checked: one point of it can lie clear of a park the rest runs
 * through. An advisory says where fish may be, never that fishing is allowed.
 */

interface AreaRow {
  i: number;
  name: string;
  data_class: DataClass;
  fishing: ZoneRule;
  no_entry: boolean;
  no_fishing: boolean;
  share: number;
}
interface LineRow {
  i: number;
  neighbour: string;
  data_class: DataClass;
  distance_km: number;
  /** How often the straight line from the boat to the zone cuts this boundary. */
  cuts: number;
}
interface OutsideRow {
  i: number;
  data_class: DataClass;
}

/** The advisories' own lines; its point alone only when INCOIS gave no line. */
const shapeOf = (advisory: PfzAdvisory): string | null => {
  const lines = advisory.lines.filter((line) => line.length >= 2);
  if (lines.length > 0) return JSON.stringify({ type: 'MultiLineString', coordinates: lines });
  const point = advisory.nearestPoint;
  return point && JSON.stringify({ type: 'Point', coordinates: [point.longitude, point.latitude] });
};

export async function pfzRestrictions(
  advisories: readonly PfzAdvisory[],
  origin: GeoPoint | null,
  days?: TripDays,
): Promise<Map<string, PfzRestriction>> {
  const found = new Map<string, PfzRestriction>();
  const shapes = advisories.flatMap((advisory) => {
    const shape = shapeOf(advisory);
    return shape ? [{ advisory, shape }] : [];
  });
  if (shapes.length === 0) return found;

  const tables = await boundaryTables();
  const list = shapes.map(({ shape }) => shape);
  const ZONES = `SELECT i::int AS i, ST_SetSRID(ST_GeomFromGeoJSON(s), 4326) AS g
                   FROM unnest($1::text[]) WITH ORDINALITY AS t(s, i)`;
  const near = env.safety.boundary.closeKm;
  const [{ rows: areas }, { rows: lines }, { rows: outside }] = await Promise.all([
    referenceQuery<AreaRow>(
      `WITH f AS (${ZONES})
       SELECT f.i, z.name, z.data_class, z.fishing_rule AS fishing,
              z.no_entry AND NOT z.out_of_date AS no_entry,
              z.no_fishing AND NOT z.out_of_date AS no_fishing,
              CASE WHEN ST_Length(f.g) = 0 THEN 1
                   ELSE ST_Length(ST_Intersection(f.g, z.geom::geometry)) / ST_Length(f.g) END AS share
         FROM f JOIN ${tables.zones} z ON ST_Intersects(z.geom::geometry, f.g)
        WHERE z.kind = ANY($2::text[])
          AND ${tables.inForce('z', `coalesce($3::date, ${TODAY})`, `coalesce($4::date, ${TODAY})`)}
        ORDER BY f.i, z.no_fishing DESC, z.no_entry DESC, z.name`,
      [list, AREA_KINDS, days?.first ?? null, days?.last ?? null],
    ),
    referenceQuery<LineRow>(
      `WITH f AS (${ZONES}), o AS (
         SELECT ST_SetSRID(ST_MakePoint($2::double precision, $3::double precision), 4326) AS p
       )
       SELECT f.i, l.neighbour, l.data_class,
              min(ST_Distance(l.geom, f.g::geography)) / 1000.0 AS distance_km,
              sum(CASE WHEN o.p IS NULL THEN 0
                       ELSE ST_NumGeometries(ST_Intersection(
                              l.geom::geometry, ST_MakeLine(o.p, ST_ClosestPoint(f.g, o.p))))
                  END)::int AS cuts
         FROM f CROSS JOIN o JOIN ${tables.lines} l
           ON l.kind = 'international_boundary' AND l.neighbour IS NOT NULL
          AND (ST_DWithin(l.geom, f.g::geography, $4::double precision)
               OR ST_Intersects(l.geom::geometry, ST_MakeLine(o.p, ST_ClosestPoint(f.g, o.p))))
        GROUP BY f.i, l.neighbour, l.data_class
        ORDER BY distance_km`,
      [list, origin?.longitude ?? null, origin?.latitude ?? null, near * 1000],
    ),
    referenceQuery<OutsideRow>(
      // Only a shape that has an outside: with none loaded nothing is outside it.
      `WITH f AS (${ZONES})
       SELECT f.i, min(z.data_class) AS data_class
         FROM f CROSS JOIN ${tables.zones} z
        WHERE z.kind = 'eez'
        GROUP BY f.i, f.g
       HAVING NOT bool_or(ST_Covers(z.geom::geometry, f.g))`,
      [list],
    ),
  ]);
  const { rows: known } = await referenceQuery<{ neighbour: string }>(
    `SELECT DISTINCT l.neighbour FROM ${tables.lines} l WHERE l.neighbour IS NOT NULL`,
  );
  const neighbours = known.map(({ neighbour }) => neighbour);

  shapes.forEach(({ advisory }, index) => {
    const i = index + 1;
    const restriction =
      areaConcern(areas.filter((row) => row.i === i)) ??
      lineConcern(lines.filter((row) => row.i === i)) ??
      edgeConcern(
        advisory,
        neighbours,
        outside.find((row) => row.i === i),
      );
    if (restriction) found.set(advisory.id, restriction);
  });
  return found;
}

/** For a zone nobody could check: unread is never "nothing against it". */
export const NOT_CHECKED: PfzRestriction = {
  effect: 'withheld',
  code: 'not_checked',
  name: '',
  neighbour: null,
  whole: false,
  distanceKm: 0,
  dataClass: 'missing_coverage',
};

const WHOLE = 0.99;

function areaConcern(rows: readonly AreaRow[]): PfzRestriction | null {
  // A verified ban first; then an area that does not say fishing is allowed.
  const row =
    rows.find((area) => area.no_fishing) ??
    rows.find((area) => area.no_entry) ??
    rows.find((area) => area.fishing !== 'permitted');
  if (!row) return null;
  const closed = row.no_fishing || row.no_entry;
  return {
    effect: closed ? 'excluded' : 'withheld',
    code: row.no_fishing
      ? 'fishing_prohibited'
      : row.no_entry
        ? 'entry_prohibited'
        : 'area_rules_unknown',
    name: row.name,
    neighbour: null,
    whole: row.share >= WHOLE,
    distanceKm: 0,
    dataClass: row.data_class,
  };
}

function lineConcern(rows: readonly LineRow[]): PfzRestriction | null {
  // An odd number of cuts is the other side. Two are a corner passed by.
  const beyond = rows.find((line) => line.cuts % 2 === 1);
  const row = beyond ?? rows.find((line) => line.distance_km <= env.safety.boundary.closeKm);
  if (!row) return null;
  return {
    effect: 'withheld',
    code: beyond ? 'beyond' : 'at_boundary',
    name: `boundary with ${countryName(row.neighbour, 'en')}`,
    neighbour: row.neighbour,
    whole: beyond !== undefined && row.distance_km > 0,
    distanceKm: roundTo(row.distance_km, 1),
    dataClass: row.data_class,
  };
}

/** Outside the approximate shape of Indian waters, where no line says better. */
function edgeConcern(
  { nearestPoint }: PfzAdvisory,
  neighbours: readonly string[],
  outside: OutsideRow | undefined,
): PfzRestriction | null {
  if (!outside || !nearestPoint) return null;
  const lineDecides =
    coverageGap(nearestPoint, []) !== null && coverageGap(nearestPoint, neighbours) === null;
  return lineDecides
    ? null
    : {
        effect: 'withheld',
        code: 'beyond',
        name: 'the approximate limit of Indian waters',
        neighbour: null,
        whole: false,
        distanceKm: 0,
        dataClass: outside.data_class,
      };
}

/** The concern in English, for the brief, the report and older readers. */
export function restrictionText(restriction: PfzRestriction): string {
  const { code, name, whole, distanceKm } = restriction;
  const part = whole ? 'It lies' : 'Part of it lies';
  switch (code) {
    case 'fishing_prohibited':
      return `${part} inside ${name}, where fishing is prohibited.`;
    case 'entry_prohibited':
      return `${part} inside ${name}, where entry is prohibited.`;
    case 'area_rules_unknown':
      return `${part} inside ${name}. Fishing may be restricted there; the rules are not in our data.`;
    case 'at_boundary':
      return `It is about ${distanceKm} km from the mapped ${name}, which is not a line to navigate by.`;
    case 'beyond':
      return restriction.neighbour
        ? `The mapped ${name} lies between it and the place the trip starts from.`
        : `Part of it lies outside ${name}. This is not the legal boundary.`;
    case 'not_checked':
      return 'It could not be checked against boundaries and restricted areas.';
  }
}
