import { AREA_KINDS, coverageGap, type GeoPoint } from '@saagardrishti/shared';

import {
  blockNear,
  cellPoint,
  findPath,
  makeGrid,
  nearestOpenCells,
  straighten,
  type Cell,
  type Grid,
  type Link,
} from './routeGraph';
import { boundaryTables, TODAY } from '../db/boundaryTables';
import { referenceQuery } from '../db/referenceQuery';
import { sandbox } from '../db/sandbox';
import { haversineKm, roundTo } from '../utils/geo';

/**
 * The geography under a route: which water is open, and whether a finished
 * line really stays on it. The grid proposes a path; PostGIS then checks every
 * segment of it against the coastline and the prohibited areas themselves. A
 * path that fails that check is never returned.
 *
 * The coastline is Natural Earth 1:50m, which can be several kilometres out
 * near the shore. That is why harbours may sit "on land" in it, and why the
 * last stretch to one is reported as unchecked.
 */

/** Clearance the search keeps from that coarse coastline. Not a navigational one. */
const LAND_CLEARANCE_KM = 2.5;
const LAND_BOX_MARGIN_DEG = 0.05;
/** How far an end of the trip may be from open water, and how many ways there are tried. */
const LINK_REACH_KM = 20;
const LINK_COUNT = 24;
/** Land a link may cross next to a harbour, where the coarse coastline is wrong. */
const LINK_LAND_MAX_KM = 12;
/** Makes a link prefer the water side of a harbour by a wide margin. */
const LINK_LAND_COST = 10;
/** Less than this is rounding, not land. */
const LAND_TOLERANCE_KM = 0.05;
/** Going through an area that may be restricted is avoided, not forbidden. */
const AREA_WEIGHT = 5;
/** So short that a grid of kilometres has nothing to add. */
const DIRECT_KM = 10;
const ATTEMPTS = 3;
const MASK_TTL_MS = 10 * 60_000;
const MASKS_KEPT = 40;

export interface RouteZone {
  id: string;
  name: string;
  kind: string;
  official: boolean;
  /** Entry is prohibited by a verified source. A derived outline never is. */
  prohibited: boolean;
}

/** First and last day of the trip, YYYY-MM-DD in India. Today when absent. */
export interface TripDays {
  first: string;
  last: string;
}

/** Areas a path has to do with: where passing is allowed there is nothing to say. */
const RULED = (z: string, kinds: string): string =>
  `${z}.kind = ANY(${kinds}::text[]) AND ${z}.transit_rule <> 'permitted'`;
const DAYS = (first: string, last: string): [string, string] => [
  `coalesce(${first}::date, ${TODAY})`,
  `coalesce(${last}::date, ${TODAY})`,
];

/** The coastline could not be read, so nothing can be planned at all. */
export class CoastlineUnavailable extends Error {}

const POINT = (x: string, y: string): string =>
  `ST_SetSRID(ST_MakePoint(${x}::double precision, ${y}::double precision), 4326)`;

// --- The mask ---------------------------------------------------------------------

interface Mask {
  land: boolean[][];
  /** Cells that lie in a listed zone, as indexes into `zones`. */
  inZone: Array<{ row: number; col: number; zones: string[] }>;
  outside: Cell[];
  /** Cells a boundary with a neighbour runs through. */
  border: Cell[];
  /** Cells within the asked clearance of an area closed to boats. */
  nearClosed: Array<{ row: number; col: number; zones: string[] }>;
  zones: Map<string, RouteZone>;
}

const masks = new Map<string, { at: number; value: Promise<Mask> }>();

/** Test seam. */
export function clearRouteMasks(): void {
  masks.clear();
}

/** Grid points within `metres` of an area a verified source closes to boats. */
async function cellsNearClosed(
  grid: Grid,
  metres: number,
  days: TripDays | undefined,
): Promise<Mask['nearClosed']> {
  if (metres <= 0) return [];
  const tables = await boundaryTables();
  const { rows } = await referenceQuery<{ r: number; c: number; zones: string[] }>(
    `WITH g AS (
       SELECT r, c, ${POINT('$1::double precision + c * $3::double precision', '$2::double precision + r * $4::double precision')} AS pt
         FROM generate_series(0, $5::int - 1) AS r, generate_series(0, $6::int - 1) AS c
     )
     SELECT g.r, g.c, array_agg(z.id::text) AS zones
       FROM g
       JOIN ${tables.zones} z
         ON z.no_route AND NOT z.out_of_date
        AND z.kind = ANY($8::text[])
        AND ${tables.inForce('z', ...DAYS('$9', '$10'))}
        AND ST_DWithin(z.geom, g.pt::geography, $7::double precision)
      GROUP BY g.r, g.c`,
    [
      grid.minLon,
      grid.minLat,
      grid.lonStep,
      grid.latStep,
      grid.rows,
      grid.cols,
      metres,
      AREA_KINDS,
      days?.first ?? null,
      days?.last ?? null,
    ],
  );
  return rows.map(({ r, c, zones }) => ({ row: Number(r), col: Number(c), zones }));
}

async function loadMask(grid: Grid, days: TripDays | undefined, clearanceM: number): Promise<Mask> {
  const tables = await boundaryTables();
  const span = [days?.first ?? null, days?.last ?? null];
  const [{ rows: cells }, { rows: zones }, { rows: borders }, nearClosed] = await Promise.all([
    referenceQuery<{
      r: number;
      from: number;
      to: number;
      land: boolean;
      zones: string[];
      outside: boolean;
      border: boolean;
    }>(
      `WITH g AS (
         SELECT r, c, ${POINT('$1::double precision + c * $3::double precision', '$2::double precision + r * $4::double precision')} AS pt
           FROM generate_series(0, $5::int - 1) AS r, generate_series(0, $6::int - 1) AS c
       ), box AS (
         SELECT ST_SetSRID(ST_Expand(ST_Extent(pt)::geometry, $8::double precision), 4326) AS b FROM g
       ), land AS MATERIALIZED (
         -- The coastline is one polygon of thousands of points. Measured whole,
         -- 8,100 grid points took over 15 seconds; cut to the box and into
         -- small pieces first, the same answer takes under one.
         SELECT ST_Subdivide(ST_Intersection(l.geom::geometry, box.b), 32) AS piece
           FROM land_areas l, box
          WHERE l.geom::geometry && box.b
       ), waters AS MATERIALIZED (
         SELECT ST_Subdivide(ST_Intersection(z.geom::geometry, box.b), 32) AS piece
           FROM maritime_zones z, box
          WHERE z.kind = 'eez' AND z.geom::geometry && box.b
       ), borders AS MATERIALIZED (
         SELECT ST_Intersection(l.geom::geometry, box.b) AS piece
           FROM ${tables.lines} l, box
          WHERE l.kind = 'international_boundary' AND l.geom::geometry && box.b
       ), marked AS (
         SELECT g.r, g.c,
                EXISTS (
                  SELECT 1 FROM land
                   WHERE ST_DWithin(land.piece, g.pt, $7::double precision)
                ) AS land,
                ARRAY(
                  SELECT z.id::text FROM ${tables.zones} z
                   WHERE ${RULED('z', '$9')}
                     AND ${tables.inForce('z', ...DAYS('$10', '$11'))}
                     AND ST_Covers(z.geom::geometry, g.pt)
                ) AS zones,
                EXISTS (SELECT 1 FROM borders WHERE ST_DWithin(borders.piece, g.pt, $12::double precision)) AS border,
                NOT EXISTS (SELECT 1 FROM waters WHERE ST_Intersects(waters.piece, g.pt)) AS outside
           FROM g
       )
       -- Sent as stretches of alike cells: thousands of single ones are over a
       -- hundred kilobytes, ten seconds of a slow line.
       SELECT r, min(c) AS "from", max(c) AS "to", land, outside, border, zones
         FROM (SELECT *, c - row_number() OVER (PARTITION BY r, land, outside, border, zones ORDER BY c) AS run
                 FROM marked WHERE land OR outside OR border OR cardinality(zones) > 0) AS alike
        GROUP BY r, land, outside, border, zones, run`,
      [
        grid.minLon,
        grid.minLat,
        grid.lonStep,
        grid.latStep,
        grid.rows,
        grid.cols,
        // In degrees, at the latitude where a degree is shortest: never less
        // than the clearance, and a tenth of the cost of measuring on the globe.
        LAND_CLEARANCE_KM /
          (111.2 * Math.cos((Math.abs(grid.minLat + grid.latStep * grid.rows) * Math.PI) / 180)),
        LAND_BOX_MARGIN_DEG,
        AREA_KINDS,
        ...span,
        // Wide enough that a path cannot slip through between two cells.
        Math.max(grid.lonStep, grid.latStep) * 0.75,
      ],
    ),
    referenceQuery<RouteZone>(
      `SELECT z.id::text AS id, z.name, z.kind, z.official, z.no_route AS prohibited
         FROM ${tables.zones} z WHERE z.kind = ANY($1::text[])`,
      [AREA_KINDS],
    ),
    referenceQuery<{ neighbour: string }>(
      `SELECT DISTINCT l.neighbour FROM ${tables.lines} l WHERE l.neighbour IS NOT NULL`,
    ),
    cellsNearClosed(grid, clearanceM, days),
  ]);
  const neighbours = borders.map(({ neighbour }) => neighbour);
  // Beside a neighbour whose line is loaded, the line decides and not the edge
  // of our own approximate shape, which is drawn half way between the coasts.
  const lineDecides = (cell: Cell): boolean => {
    const at = cellPoint(grid, cell);
    return coverageGap(at, []) !== null && coverageGap(at, neighbours) === null;
  };
  const mask: Mask = {
    land: grid.blocked.map((line) => line.map(() => false)),
    inZone: [],
    outside: [],
    border: [],
    nearClosed,
    zones: new Map(zones.map((zone) => [zone.id, zone])),
  };
  for (const { r, from, to, land, zones: ids, outside, border } of cells) {
    const line = mask.land[r];
    for (let c = Number(from); c <= Number(to); c += 1) {
      if (land && line) line[c] = true;
      else if (outside && !lineDecides({ row: r, col: c })) mask.outside.push({ row: r, col: c });
      if (border) mask.border.push({ row: r, col: c });
      if (ids.length > 0) mask.inZone.push({ row: r, col: c, zones: ids });
    }
  }
  return mask;
}

function maskFor(grid: Grid, days: TripDays | undefined, clearanceM = 0): Promise<Mask> {
  if (sandbox()) return loadMask(grid, days, clearanceM);
  const key = [
    ...[grid.minLon, grid.minLat, grid.lonStep, grid.latStep, grid.rows, grid.cols].map((value) =>
      value.toFixed(5),
    ),
    days?.first,
    days?.last,
    clearanceM,
  ].join(':');
  const held = masks.get(key);
  if (held && Date.now() - held.at < MASK_TTL_MS) return held.value;
  const value = loadMask(grid, days, clearanceM);
  masks.delete(key);
  masks.set(key, { at: Date.now(), value });
  value.catch(() => masks.delete(key));
  const oldest = masks.keys().next().value;
  if (masks.size > MASKS_KEPT && oldest !== undefined) masks.delete(oldest);
  return value;
}

// --- Asking about points and lines ----------------------------------------------------

export interface PlaceFacts {
  onLand: boolean;
  coastKm: number;
  /** Listed areas this point lies in. */
  zones: string[];
}

/**
 * Where an end of a trip is. Also the test that the coastline is loaded at
 * all: with an empty table every point looks like open sea.
 */
export async function placeFacts(point: GeoPoint): Promise<PlaceFacts> {
  try {
    const { zones } = await boundaryTables();
    const { rows } = await referenceQuery<{ on_land: boolean; coast_km: number; zones: string[] }>(
      `SELECT bool_or(ST_Covers(l.geom, ${POINT('$1', '$2')}::geography)) AS on_land,
              min(ST_Distance(ST_Boundary(l.geom::geometry)::geography, ${POINT('$1', '$2')}::geography)) / 1000.0 AS coast_km,
              ARRAY(SELECT z.id::text FROM ${zones} z
                     WHERE z.kind = ANY($3::text[])
                       AND ST_Covers(z.geom, ${POINT('$1', '$2')}::geography)) AS zones
         FROM land_areas l
       HAVING count(*) > 0`,
      [point.longitude, point.latitude, AREA_KINDS],
    );
    const row = rows[0];
    if (!row) throw new CoastlineUnavailable('No coastline is loaded');
    return { onLand: row.on_land, coastKm: row.coast_km, zones: row.zones };
  } catch (error) {
    if (error instanceof CoastlineUnavailable) throw error;
    throw new CoastlineUnavailable('The coastline could not be read', { cause: error });
  }
}

/** Kilometres of land under each straight line. */
async function landUnder(lines: ReadonlyArray<readonly [GeoPoint, GeoPoint]>): Promise<number[]> {
  if (lines.length === 0) return [];
  const { rows } = await referenceQuery<{ i: number; km: number }>(
    `WITH seg AS (
       SELECT i, ST_MakeLine(${POINT('x1', 'y1')}, ${POINT('x2', 'y2')}) AS line
         FROM unnest($1::double precision[], $2::double precision[], $3::double precision[], $4::double precision[])
              WITH ORDINALITY AS t(x1, y1, x2, y2, i)
     ), box AS (
       SELECT ST_SetSRID(ST_Expand(ST_Extent(line)::geometry, 0.01), 4326) AS b FROM seg
     ), land AS MATERIALIZED (
       SELECT ST_Subdivide(ST_Intersection(l.geom::geometry, box.b), 64) AS piece
         FROM land_areas l, box WHERE l.geom::geometry && box.b
     )
     SELECT seg.i::int AS i,
            coalesce(sum(ST_Length(ST_Intersection(seg.line, land.piece)::geography)), 0) / 1000.0 AS km
       FROM seg LEFT JOIN land ON ST_Intersects(seg.line, land.piece)
      GROUP BY seg.i ORDER BY seg.i`,
    [
      lines.map(([a]) => a.longitude),
      lines.map(([a]) => a.latitude),
      lines.map(([, b]) => b.longitude),
      lines.map(([, b]) => b.latitude),
    ],
  );
  return rows.map((row) => row.km);
}

/**
 * Kilometres of land under each straight line out, past the first stretch from
 * the harbour, where this coastline is too coarse to mean anything.
 */
export function landPastHarbour(origin: GeoPoint, ends: readonly GeoPoint[]): Promise<number[]> {
  return landUnder(
    ends.map((end) => {
      const share = Math.min(1, LINK_LAND_MAX_KM / Math.max(0.001, haversineKm(origin, end)));
      const from = {
        latitude: origin.latitude + (end.latitude - origin.latitude) * share,
        longitude: origin.longitude + (end.longitude - origin.longitude) * share,
      };
      return [from, end] as const;
    }),
  );
}

/** A harbour further than this from the water on our coastline has no way out on it. */
export const offOurMap = ({ onLand, coastKm }: PlaceFacts): boolean =>
  onLand && coastKm > LINK_LAND_MAX_KM;

interface Under {
  zones: RouteZone[];
  /** Countries whose mapped boundary the path goes over. */
  borders: string[];
}

/** The listed areas and the boundaries a finished path passes through. */
async function under(path: readonly GeoPoint[], days: TripDays | undefined): Promise<Under> {
  const tables = await boundaryTables();
  const line = JSON.stringify({
    type: 'LineString',
    coordinates: path.map((point) => [point.longitude, point.latitude]),
  });
  const [{ rows: zones }, { rows: borders }] = await Promise.all([
    referenceQuery<RouteZone>(
      `SELECT z.id::text AS id, z.name, z.kind, z.official,
              z.no_route OR z.kind = 'international_boundary' AS prohibited
         FROM ${tables.zones} z
        WHERE ST_Intersects(z.geom::geometry, ST_SetSRID(ST_GeomFromGeoJSON($1), 4326))
          AND ${tables.inForce('z', ...DAYS('$3', '$4'))}
          AND ((${RULED('z', '$2')})
               OR (z.kind = 'international_boundary' AND z.official))`,
      [line, AREA_KINDS, days?.first ?? null, days?.last ?? null],
    ),
    referenceQuery<{ neighbour: string }>(
      `SELECT DISTINCT l.neighbour FROM ${tables.lines} l
        WHERE l.kind = 'international_boundary' AND l.neighbour IS NOT NULL
          AND ST_Intersects(l.geom::geometry, ST_SetSRID(ST_GeomFromGeoJSON($1), 4326))
        ORDER BY l.neighbour`,
      [line],
    ),
  ]);
  return { zones, borders: borders.map(({ neighbour }) => neighbour) };
}

// --- One path ------------------------------------------------------------------------

export interface TracedPath {
  points: GeoPoint[];
  distanceKm: number;
  /** Listed areas it passes through and which do not prohibit it. */
  areas: string[];
  /** Those of them whose outline here is approximate: the path may only seem to. */
  approximateAreas: string[];
  /** Areas near it that the search went around. */
  avoided: string[];
  outsideWaters: boolean;
  /** Countries whose mapped boundary it goes over: no way that does not was found. */
  borders?: string[];
  /** Stretch at each end that was not checked against the coastline, in km. */
  startUncheckedKm: number;
  endUncheckedKm: number;
  /** Set when a clearance was asked for: how close it came to a closed area. */
  closest?: AreaDistance | null;
}

/** How near a line comes to an area closed to boats, measured on the globe. */
export interface AreaDistance {
  id: string;
  name: string;
  metres: number;
}

export type TraceResult =
  | { ok: true; path: TracedPath }
  | { ok: false; code: 'ex_no_path' | 'ex_land' | 'ex_restricted'; name?: string };

export interface TraceInput {
  origin: GeoPoint;
  destination: GeoPoint;
  /** Areas the boat is already in. It has to be able to leave them. */
  insideZones: readonly string[];
  /** Cost of crossing each place, at least 1. Used for a calmer path. */
  weight?: (at: GeoPoint) => number;
  /** Which days' rules count. */
  days?: TripDays;
  /**
   * Metres to keep from an area a verified source closes to boats. Only the
   * geofencing demonstration sets it: no official margin is known to us, so
   * real routes keep none beyond the area itself. An approximate or derived
   * outline is never closed (`no_route`), so this never applies to one.
   */
  clearanceM?: number;
}

const lengthKm = (points: readonly GeoPoint[]): number =>
  points
    .slice(1)
    .reduce((total, point, index) => total + haversineKm(points[index] as GeoPoint, point), 0);

/** The ways between an end of the trip and the open cells around it. */
async function linksTo(grid: Grid, end: GeoPoint): Promise<Array<Link & { landKm: number }>> {
  const cells = nearestOpenCells(grid, end, LINK_COUNT, LINK_REACH_KM);
  const points = cells.map((cell) => cellPoint(grid, cell));
  const land = await landUnder(points.map((point) => [end, point] as const));
  const least = Math.min(...land);
  return cells.flatMap((cell, index) => {
    const landKm = land[index] ?? Infinity;
    // Only the driest ways out: never across a headland to the other side.
    if (landKm > Math.min(LINK_LAND_MAX_KM, least + 0.5)) return [];
    const costKm = haversineKm(end, points[index] as GeoPoint) + landKm * LINK_LAND_COST;
    return [{ cell, costKm, landKm }];
  });
}

/**
 * A checked path, kept on this side of every mapped boundary where there is
 * one that is. Where there is none, for a boat already on the other side or a
 * place that lies there, the path is still worked out and says what it
 * crosses: whether it may be suggested is for the assessment to decide.
 */
export async function tracePath(input: TraceInput): Promise<TraceResult> {
  const inside = await search(input, true);
  const result = inside.ok || inside.code !== 'ex_no_path' ? inside : await search(input, false);
  if (result.ok && (input.clearanceM ?? 0) > 0) {
    result.path.closest = await closestClosedArea(result.path.points, input.days);
  }
  return result;
}

/**
 * Each segment of a line that comes within `metres` of an area a verified
 * source closes to boats, with the distance. Geodesic, in metres: a segment is
 * taken as the shortest way between its ends, which over a few kilometres is
 * the straight line drawn to within a metre.
 */
async function nearClosedAreas(
  path: readonly GeoPoint[],
  metres: number,
  days: TripDays | undefined,
): Promise<Array<AreaDistance & { segment: number }>> {
  if (path.length < 2 || metres <= 0) return [];
  const tables = await boundaryTables();
  const ends = path.slice(1).map((to, index) => [path[index] as GeoPoint, to] as const);
  const { rows } = await referenceQuery<AreaDistance & { segment: number }>(
    `WITH seg AS (
       SELECT i, ST_MakeLine(${POINT('x1', 'y1')}, ${POINT('x2', 'y2')})::geography AS line
         FROM unnest($1::double precision[], $2::double precision[], $3::double precision[], $4::double precision[])
              WITH ORDINALITY AS t(x1, y1, x2, y2, i)
     )
     SELECT seg.i::int - 1 AS segment, z.id::text AS id, z.name,
            ST_Distance(z.geom, seg.line) AS metres
       FROM seg
       JOIN ${tables.zones} z
         ON z.no_route AND NOT z.out_of_date
        AND z.kind = ANY($6::text[])
        AND ${tables.inForce('z', ...DAYS('$7', '$8'))}
        AND ST_DWithin(z.geom, seg.line, $5::double precision)
      ORDER BY metres`,
    [
      ends.map(([a]) => a.longitude),
      ends.map(([a]) => a.latitude),
      ends.map(([, b]) => b.longitude),
      ends.map(([, b]) => b.latitude),
      metres,
      AREA_KINDS,
      days?.first ?? null,
      days?.last ?? null,
    ],
  );
  return rows.map((row) => ({ ...row, metres: Number(row.metres) }));
}

/** The nearest an area closed to boats comes to a line, within 50 km; null when none does. */
export async function closestClosedArea(
  path: readonly GeoPoint[],
  days?: TripDays,
): Promise<AreaDistance | null> {
  const [nearest] = await nearClosedAreas(path, 50_000, days);
  return nearest ? { id: nearest.id, name: nearest.name, metres: nearest.metres } : null;
}

async function search(input: TraceInput, keepInside: boolean): Promise<TraceResult> {
  const { origin, destination, insideZones, days } = input;
  const exempt = new Set(insideZones);
  const clearanceM = Math.max(0, input.clearanceM ?? 0);
  // A boat already in an area has to be able to leave it, margin or not.
  const tooClose = async (path: readonly GeoPoint[]) =>
    (await nearClosedAreas(path, clearanceM, days)).filter(({ id }) => !exempt.has(id));
  const blockedBy = (zones: readonly RouteZone[]): RouteZone | undefined =>
    zones.find((zone) => zone.prohibited && !exempt.has(zone.id));
  const finish = (
    points: GeoPoint[],
    below: Under,
    rest: { outsideWaters?: boolean; start?: number; end?: number; avoided?: string[] } = {},
  ): TraceResult => ({
    ok: true,
    path: {
      points,
      distanceKm: roundTo(lengthKm(points), 2),
      areas: [...new Set(below.zones.map((zone) => zone.name))],
      approximateAreas: [
        ...new Set(below.zones.filter((zone) => !zone.official).map((zone) => zone.name)),
      ],
      avoided: (rest.avoided ?? []).filter(
        (name) => !below.zones.some((zone) => zone.name === name),
      ),
      borders: below.borders,
      outsideWaters: rest.outsideWaters ?? false,
      startUncheckedKm: roundTo(rest.start ?? 0, 1),
      endUncheckedKm: roundTo(rest.end ?? 0, 1),
    },
  });

  try {
    if (haversineKm(origin, destination) <= DIRECT_KM) {
      const line = [origin, destination];
      const [land = Infinity] = await landUnder([[origin, destination]]);
      const below = await under(line, days);
      const crosses = keepInside && below.borders.length > 0;
      if (
        land <= LAND_TOLERANCE_KM &&
        !blockedBy(below.zones) &&
        !crosses &&
        (await tooClose(line)).length === 0
      ) {
        return finish(line, below);
      }
    }

    const grid = makeGrid(origin, destination);
    const mask = await maskFor(grid, days, clearanceM);
    grid.blocked = mask.land.map((line) => [...line]);
    for (const { row, col, zones } of mask.nearClosed) {
      const line = grid.blocked[row];
      if (line && zones.some((id) => !exempt.has(id))) line[col] = true;
    }
    if (keepInside) {
      for (const { row, col } of mask.border) {
        const line = grid.blocked[row];
        if (line) line[col] = true;
      }
    }
    if (input.weight) {
      grid.weight = grid.weight.map((line, row) =>
        line.map((_, col) =>
          grid.blocked[row]?.[col] ? 1 : (input.weight?.(cellPoint(grid, { row, col })) ?? 1),
        ),
      );
    }
    const raise = ({ row, col }: Cell, by: number): void => {
      const line = grid.weight[row];
      if (line) line[col] = (line[col] ?? 1) * by;
    };
    const outside = new Set(mask.outside.map(({ row, col }) => row * grid.cols + col));
    for (const cell of mask.outside) raise(cell, AREA_WEIGHT);
    const seen = new Set<string>();
    for (const { row, col, zones } of mask.inZone) {
      const there = zones.flatMap((id) => mask.zones.get(id) ?? []);
      for (const zone of there) seen.add(zone.name);
      const line = grid.blocked[row];
      if (line && blockedBy(there)) line[col] = true;
      else if (there.some((zone) => !exempt.has(zone.id))) raise({ row, col }, AREA_WEIGHT);
    }

    const [starts, goals] = await Promise.all([linksTo(grid, origin), linksTo(grid, destination)]);
    if (starts.length === 0 || goals.length === 0) return { ok: false, code: 'ex_no_path' };
    const landAt = (links: typeof starts, cell: Cell | undefined): number =>
      links.find((link) => link.cell.row === cell?.row && link.cell.col === cell?.col)?.landKm ?? 0;

    let failure: TraceResult = { ok: false, code: 'ex_no_path' };
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const cells = findPath({ grid, starts, goals, target: destination });
      if (!cells) return failure;
      const startLand = landAt(starts, cells[0]);
      const endLand = landAt(goals, cells.at(-1));
      const dry = startLand <= LAND_TOLERANCE_KM && endLand <= LAND_TOLERANCE_KM;
      const points = (list: readonly Cell[]): GeoPoint[] => list.map((c) => cellPoint(grid, c));
      const direct = straighten(grid, cells);

      // Straight where the coastline allows it. Where a shortcut clips the
      // shore between two grid points, the search's own steps take its place.
      const legs = direct
        .slice(1)
        .map((to, index) =>
          cells.slice(cells.indexOf(direct[index] as Cell), cells.indexOf(to) + 1),
        );
      const landOnLegs = await landUnder(
        legs.map((leg) => {
          const ends = points([leg[0] as Cell, leg.at(-1) as Cell]);
          return [ends[0] as GeoPoint, ends[1] as GeoPoint] as const;
        }),
      );
      const middle = points([
        cells[0] as Cell,
        ...legs.flatMap((leg, index) =>
          (landOnLegs[index] ?? Infinity) > LAND_TOLERANCE_KM ? leg.slice(1) : [leg.at(-1) as Cell],
        ),
      ]);
      // Without the detour to the first and last grid point, when that is dry.
      const candidates = [...(dry && middle.length > 2 ? [middle.slice(1, -1)] : []), middle];
      let bad: Array<readonly [GeoPoint, GeoPoint]> = [];
      for (const inner of candidates) {
        const path = [origin, ...inner, destination];
        const segments = path.slice(1).map((to, i) => [path[i] as GeoPoint, to] as const);
        const land = await landUnder(segments);
        bad = segments.filter((_, i) => {
          const isLink = inner === middle && (i === 0 || i === segments.length - 1);
          return (land[i] ?? Infinity) > LAND_TOLERANCE_KM && !isLink;
        });
        if (bad.length > 0) {
          failure = { ok: false, code: 'ex_land' };
          continue;
        }
        const below = await under(path, days);
        const wall = blockedBy(below.zones);
        if (wall) {
          failure = { ok: false, code: 'ex_restricted', name: wall.name };
          bad = segments;
          continue;
        }
        const first = path[1] as GeoPoint;
        const last = path.at(-2) as GeoPoint;
        if (keepInside && below.borders.length > 0) {
          failure = { ok: false, code: 'ex_no_path' };
          bad = segments;
          continue;
        }
        // Checked on the finished line, after straightening, so that no
        // shortcut between grid points can cut inside the margin.
        const close = await tooClose(path);
        if (close.length > 0) {
          failure = { ok: false, code: 'ex_no_path', name: close[0]?.name };
          bad = close.flatMap(({ segment }) => {
            const leg = segments[segment];
            return leg ? [leg] : [];
          });
          continue;
        }
        return finish(path, below, {
          outsideWaters: cells.some(({ row, col }) => outside.has(row * grid.cols + col)),
          start: startLand > LAND_TOLERANCE_KM ? haversineKm(origin, first) : 0,
          end: endLand > LAND_TOLERANCE_KM ? haversineKm(last, destination) : 0,
          avoided: [...seen],
        });
      }
      if (failure.ok === false && failure.code === 'ex_restricted' && attempt > 0) return failure;
      for (const [a, b] of bad.slice(0, 20)) blockNear(grid, a, b);
    }
    return failure;
  } catch (error) {
    throw new CoastlineUnavailable('The coastline could not be read', { cause: error });
  }
}
