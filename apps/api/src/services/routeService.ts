import type { GeoPoint, Position, RouteLeg, RiskLevel, RoutePlan } from '@saagardrishti/shared';
import {
  DEFAULT_VESSEL_SPEED_KMH,
  MAX_ROUTE_DISTANCE_KM,
  SAFETY_DISCLAIMER,
  WAVE_THRESHOLDS_M,
} from '@saagardrishti/shared';

import { fetchMarineForecast } from '../datasources';
import { query } from '../db/pool';
import { bearingDeg, haversineKm, roundTo } from '../utils/geo';
import { logger } from '../utils/logger';

/**
 * Sea routing.
 *
 * A* over a regular lat/lon grid where cells intersecting land — or lying
 * inside a restricted area — are removed. Land comes from the Natural Earth
 * coastline loaded into PostGIS, so avoidance is real rather than assumed.
 *
 * What this is NOT: a navigation system. There is no bathymetry, no depth or
 * draft check, no traffic separation scheme, no tide or current set, and the
 * grid is kilometres wide. Every plan therefore carries explicit caveats, and
 * the UI is required to show them.
 */

/** Keeps the search tractable; a 400 km route at this cap is ~4.5 km per cell. */
const MAX_GRID_SIDE = 90;
/** Minimum clearance from land, in km. */
const LAND_CLEARANCE_KM = 2.5;
/** How many points along the path are sampled for marine conditions. */
const MARINE_SAMPLES = 3;

/**
 * "Calmest route" tuning. When the caller asks for calmer seas we sample a
 * coarse wave field over the route's bounding box and inflate the cost of
 * crossing rougher water, so A* steers around it. The multiplier stays >= 1 so
 * the straight-line heuristic remains admissible and A* stays optimal.
 */
const CALM_WEIGHT_PER_M = 0.6; // 1 m of significant wave height ≈ +60% step cost
const CALM_MAX_WEIGHT = 4; // clamp so one stormy cell is not an infinite wall
const CALM_ANCHOR_SIDE = 3; // 3×3 lattice of wave samples across the bbox

interface GridCell {
  row: number;
  col: number;
}

interface Grid {
  minLon: number;
  minLat: number;
  lonStep: number;
  latStep: number;
  rows: number;
  cols: number;
  /** blocked[row][col] */
  blocked: boolean[][];
}

function cellToPoint(grid: Grid, cell: GridCell): GeoPoint {
  return {
    longitude: grid.minLon + cell.col * grid.lonStep,
    latitude: grid.minLat + cell.row * grid.latStep,
  };
}

function pointToCell(grid: Grid, point: GeoPoint): GridCell {
  return {
    col: Math.max(
      0,
      Math.min(grid.cols - 1, Math.round((point.longitude - grid.minLon) / grid.lonStep)),
    ),
    row: Math.max(
      0,
      Math.min(grid.rows - 1, Math.round((point.latitude - grid.minLat) / grid.latStep)),
    ),
  };
}

/** Minimal binary heap; the grid is small enough that this beats a library. */
class MinHeap<T> {
  private readonly items: Array<{ key: number; value: T }> = [];

  get size(): number {
    return this.items.length;
  }

  push(key: number, value: T): void {
    this.items.push({ key, value });
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      const current = this.items[index];
      const above = this.items[parent];
      if (!current || !above || above.key <= current.key) {
        break;
      }
      this.items[index] = above;
      this.items[parent] = current;
      index = parent;
    }
  }

  pop(): T | undefined {
    const top = this.items[0];
    const last = this.items.pop();
    if (top === undefined) {
      return undefined;
    }
    if (this.items.length > 0 && last !== undefined) {
      this.items[0] = last;
      let index = 0;
      for (;;) {
        const left = 2 * index + 1;
        const right = left + 1;
        let smallest = index;
        const atSmallest = this.items[smallest];
        const atLeft = this.items[left];
        const atRight = this.items[right];
        if (atLeft && atSmallest && atLeft.key < atSmallest.key) {
          smallest = left;
        }
        const newSmallest = this.items[smallest];
        if (atRight && newSmallest && atRight.key < newSmallest.key) {
          smallest = right;
        }
        if (smallest === index) {
          break;
        }
        const a = this.items[index];
        const b = this.items[smallest];
        if (!a || !b) {
          break;
        }
        this.items[index] = b;
        this.items[smallest] = a;
        index = smallest;
      }
    }
    return top.value;
  }
}

/**
 * Builds the navigable grid by asking PostGIS, in one query, which grid points
 * are too close to land or inside a restricted area.
 */
async function buildGrid(origin: GeoPoint, destination: GeoPoint): Promise<Grid> {
  const padDeg = 0.6;
  const minLon = Math.min(origin.longitude, destination.longitude) - padDeg;
  const maxLon = Math.max(origin.longitude, destination.longitude) + padDeg;
  const minLat = Math.min(origin.latitude, destination.latitude) - padDeg;
  const maxLat = Math.max(origin.latitude, destination.latitude) + padDeg;

  const spanLon = Math.max(0.05, maxLon - minLon);
  const spanLat = Math.max(0.05, maxLat - minLat);
  const step = Math.max(spanLon, spanLat) / (MAX_GRID_SIDE - 1);

  const cols = Math.max(2, Math.min(MAX_GRID_SIDE, Math.ceil(spanLon / step) + 1));
  const rows = Math.max(2, Math.min(MAX_GRID_SIDE, Math.ceil(spanLat / step) + 1));

  const grid: Grid = {
    minLon,
    minLat,
    lonStep: spanLon / (cols - 1),
    latStep: spanLat / (rows - 1),
    rows,
    cols,
    blocked: Array.from({ length: rows }, () => Array.from({ length: cols }, () => false)),
  };

  try {
    const { rows: blockedRows } = await query<{ r: number; c: number }>(
      `WITH g AS (
         SELECT r, c,
                ST_SetSRID(
                  ST_MakePoint($1::double precision + c * $3::double precision,
                               $2::double precision + r * $4::double precision),
                  4326
                )::geography AS pt
           FROM generate_series(0, $5::int - 1) AS r,
                generate_series(0, $6::int - 1) AS c
       )
       SELECT g.r, g.c
         FROM g
        WHERE EXISTS (
                SELECT 1 FROM land_areas l
                 WHERE ST_DWithin(l.geom, g.pt, $7::double precision)
              )
           OR EXISTS (
                SELECT 1 FROM maritime_zones z
                 WHERE z.kind IN ('restricted_area', 'marine_protected_area')
                   AND ST_Covers(z.geom, g.pt)
              )`,
      [grid.minLon, grid.minLat, grid.lonStep, grid.latStep, rows, cols, LAND_CLEARANCE_KM * 1000],
    );

    for (const row of blockedRows) {
      const line = grid.blocked[row.r];
      if (line) {
        line[row.c] = true;
      }
    }
  } catch (error) {
    // Without land data the grid stays open; the caveats then say so.
    logger.warn({ err: error }, 'Could not load land mask; routing without land avoidance');
  }

  return grid;
}

function isBlocked(grid: Grid, cell: GridCell): boolean {
  return grid.blocked[cell.row]?.[cell.col] ?? true;
}

/** Frees the cell a boat is actually in, and its immediate neighbours. */
function unblockAround(grid: Grid, cell: GridCell): void {
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      const line = grid.blocked[cell.row + dr];
      if (line && cell.col + dc >= 0 && cell.col + dc < grid.cols) {
        line[cell.col + dc] = false;
      }
    }
  }
}

const NEIGHBOURS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];

/**
 * A* over the grid. `edgeWeight` multiplies the cost of a step by a factor >= 1
 * (default 1), which is how the calmer-route preference steers around rough
 * water without breaking heuristic admissibility.
 */
function astar(
  grid: Grid,
  start: GridCell,
  goal: GridCell,
  edgeWeight: (mid: GeoPoint) => number = () => 1,
): GridCell[] | null {
  const key = (cell: GridCell): number => cell.row * grid.cols + cell.col;
  const goalPoint = cellToPoint(grid, goal);

  const cameFrom = new Map<number, number>();
  const gScore = new Map<number, number>([[key(start), 0]]);
  const open = new MinHeap<GridCell>();
  open.push(0, start);
  const closed = new Set<number>();

  while (open.size > 0) {
    const current = open.pop();
    if (!current) {
      break;
    }
    const currentKey = key(current);
    if (closed.has(currentKey)) {
      continue;
    }
    closed.add(currentKey);

    if (current.row === goal.row && current.col === goal.col) {
      const path: GridCell[] = [current];
      let cursor = currentKey;
      while (cameFrom.has(cursor)) {
        const previous = cameFrom.get(cursor);
        if (previous === undefined) {
          break;
        }
        path.push({ row: Math.floor(previous / grid.cols), col: previous % grid.cols });
        cursor = previous;
      }
      return path.reverse();
    }

    const currentPoint = cellToPoint(grid, current);
    const baseScore = gScore.get(currentKey) ?? Number.POSITIVE_INFINITY;

    for (const [dr, dc] of NEIGHBOURS) {
      const next: GridCell = { row: current.row + dr, col: current.col + dc };
      if (next.row < 0 || next.row >= grid.rows || next.col < 0 || next.col >= grid.cols) {
        continue;
      }
      if (isBlocked(grid, next)) {
        continue;
      }
      const nextKey = key(next);
      if (closed.has(nextKey)) {
        continue;
      }

      const nextPoint = cellToPoint(grid, next);
      const mid: GeoPoint = {
        latitude: (currentPoint.latitude + nextPoint.latitude) / 2,
        longitude: (currentPoint.longitude + nextPoint.longitude) / 2,
      };
      const tentative = baseScore + haversineKm(currentPoint, nextPoint) * edgeWeight(mid);
      if (tentative < (gScore.get(nextKey) ?? Number.POSITIVE_INFINITY)) {
        gScore.set(nextKey, tentative);
        cameFrom.set(nextKey, currentKey);
        open.push(tentative + haversineKm(nextPoint, goalPoint), next);
      }
    }
  }

  return null;
}

/** Drops intermediate points that lie on the same bearing, so legs are readable. */
function simplifyPath(points: GeoPoint[]): GeoPoint[] {
  if (points.length <= 2) {
    return points;
  }
  const result: GeoPoint[] = [points[0] as GeoPoint];

  for (let i = 1; i < points.length - 1; i += 1) {
    const previous = result.at(-1) as GeoPoint;
    const current = points[i] as GeoPoint;
    const next = points[i + 1] as GeoPoint;
    const turn = Math.abs(bearingDeg(previous, current) - bearingDeg(current, next));
    const normalised = turn > 180 ? 360 - turn : turn;
    if (normalised > 12) {
      result.push(current);
    }
  }

  result.push(points.at(-1) as GeoPoint);
  return result;
}

function waveRisk(waveHeightM: number | null): RiskLevel {
  if (waveHeightM === null) {
    return 'unknown';
  }
  if (waveHeightM >= WAVE_THRESHOLDS_M.rough) {
    return 'severe';
  }
  if (waveHeightM >= WAVE_THRESHOLDS_M.moderate) {
    return 'high';
  }
  if (waveHeightM >= WAVE_THRESHOLDS_M.slight) {
    return 'moderate';
  }
  return 'low';
}

interface WaveAnchor {
  point: GeoPoint;
  waveM: number;
}

/** Converts a wave height (m) into a step-cost multiplier clamped to [1, MAX]. */
function calmWeight(waveM: number): number {
  return Math.min(CALM_MAX_WEIGHT, 1 + Math.max(0, waveM) * CALM_WEIGHT_PER_M);
}

/**
 * Samples significant wave height on a coarse lattice over the grid's bbox.
 * Returns only the points marine data was actually available for; an empty
 * result means the calmer-route preference cannot be honoured.
 */
async function sampleWaveField(grid: Grid): Promise<WaveAnchor[]> {
  const maxLat = grid.minLat + grid.latStep * (grid.rows - 1);
  const maxLon = grid.minLon + grid.lonStep * (grid.cols - 1);
  const points: GeoPoint[] = [];
  for (let i = 0; i < CALM_ANCHOR_SIDE; i += 1) {
    for (let j = 0; j < CALM_ANCHOR_SIDE; j += 1) {
      points.push({
        latitude: grid.minLat + ((maxLat - grid.minLat) * i) / (CALM_ANCHOR_SIDE - 1),
        longitude: grid.minLon + ((maxLon - grid.minLon) * j) / (CALM_ANCHOR_SIDE - 1),
      });
    }
  }

  const sampled = await Promise.all(
    points.map(async (point): Promise<WaveAnchor | null> => {
      const outcome = await fetchMarineForecast(point, 2);
      const waveM = outcome.ok ? outcome.value.summary.maxWaveHeightM : null;
      return waveM === null ? null : { point, waveM };
    }),
  );

  return sampled.filter((anchor): anchor is WaveAnchor => anchor !== null);
}

/** Inverse-distance-weighted wave height at a point → step-cost multiplier. */
function waveWeightAt(anchors: WaveAnchor[], point: GeoPoint): number {
  if (anchors.length === 0) {
    return 1;
  }
  let numerator = 0;
  let denominator = 0;
  for (const anchor of anchors) {
    const distance = haversineKm(point, anchor.point);
    if (distance < 0.5) {
      return calmWeight(anchor.waveM);
    }
    const weight = 1 / (distance * distance);
    numerator += weight * anchor.waveM;
    denominator += weight;
  }
  return calmWeight(denominator > 0 ? numerator / denominator : 0);
}

export interface PlanRouteInput {
  origin: GeoPoint;
  destination: GeoPoint;
  destinationName?: string | null;
  speedKmh?: number;
  /** When true, bias the path toward calmer water (may make it longer). */
  preferCalm?: boolean;
}

export type PlanRouteResult = { ok: true; plan: RoutePlan } | { ok: false; reason: string };

export async function planRoute(input: PlanRouteInput): Promise<PlanRouteResult> {
  const {
    origin,
    destination,
    destinationName = null,
    speedKmh = DEFAULT_VESSEL_SPEED_KMH,
    preferCalm = false,
  } = input;

  const directDistance = haversineKm(origin, destination);
  if (directDistance > MAX_ROUTE_DISTANCE_KM) {
    return {
      ok: false,
      reason: `That is about ${directDistance.toFixed(0)} km away, beyond the ${MAX_ROUTE_DISTANCE_KM} km this planner covers.`,
    };
  }
  if (directDistance < 0.5) {
    return { ok: false, reason: 'The origin and destination are effectively the same place.' };
  }

  const grid = await buildGrid(origin, destination);
  const startCell = pointToCell(grid, origin);
  const goalCell = pointToCell(grid, destination);

  // A harbour sits on the coast, so its cell is legitimately "land".
  unblockAround(grid, startCell);
  unblockAround(grid, goalCell);

  // Calmer-route preference: build a wave field and steer around rough water.
  let edgeWeight: ((mid: GeoPoint) => number) | undefined;
  let calmApplied = false;
  let calmUnavailable = false;
  if (preferCalm) {
    const anchors = await sampleWaveField(grid);
    if (anchors.length > 0) {
      edgeWeight = (mid) => waveWeightAt(anchors, mid);
      calmApplied = true;
    } else {
      calmUnavailable = true;
    }
  }

  const cells = astar(grid, startCell, goalCell, edgeWeight);
  if (!cells || cells.length === 0) {
    return {
      ok: false,
      reason: 'No sea route could be found between those points on the navigable grid.',
    };
  }

  const waypoints = simplifyPath([
    origin,
    ...cells.map((cell) => cellToPoint(grid, cell)),
    destination,
  ]);

  // Sample marine conditions at a few points instead of once per leg.
  const sampleIndices = Array.from({ length: Math.min(MARINE_SAMPLES, waypoints.length) }, (_, i) =>
    Math.floor(
      (i * (waypoints.length - 1)) / Math.max(1, Math.min(MARINE_SAMPLES, waypoints.length) - 1),
    ),
  );

  const samples = await Promise.all(
    [...new Set(sampleIndices)].map(async (index) => {
      const point = waypoints[index] as GeoPoint;
      const outcome = await fetchMarineForecast(point, 2);
      return {
        point,
        maxWaveHeightM: outcome.ok ? outcome.value.summary.maxWaveHeightM : null,
      };
    }),
  );

  const legs: RouteLeg[] = [];
  let totalDistanceKm = 0;

  for (let i = 0; i < waypoints.length - 1; i += 1) {
    const from = waypoints[i] as GeoPoint;
    const to = waypoints[i + 1] as GeoPoint;
    const distanceKm = haversineKm(from, to);
    totalDistanceKm += distanceKm;

    const midpoint: GeoPoint = {
      latitude: (from.latitude + to.latitude) / 2,
      longitude: (from.longitude + to.longitude) / 2,
    };
    const nearestSample = samples
      .map((sample) => ({ sample, distance: haversineKm(midpoint, sample.point) }))
      .sort((a, b) => a.distance - b.distance)[0]?.sample;

    const maxWaveHeightM = nearestSample?.maxWaveHeightM ?? null;

    legs.push({
      from,
      to,
      distanceKm: roundTo(distanceKm, 2),
      bearingDeg: Math.round(bearingDeg(from, to)),
      maxWaveHeightM,
      risk: waveRisk(maxWaveHeightM),
    });
  }

  const legRisks = legs.map((leg) => leg.risk).filter((risk) => risk !== 'unknown');
  const order: RiskLevel[] = ['low', 'moderate', 'high', 'severe'];
  const risk: RiskLevel =
    legRisks.length === 0
      ? 'unknown'
      : (order[Math.max(...legRisks.map((value) => order.indexOf(value)))] ?? 'unknown');

  const blockedCount = grid.blocked.flat().filter(Boolean).length;
  const avoided: string[] = [];
  if (blockedCount > 0) {
    avoided.push(`land and restricted areas (${blockedCount} grid cells excluded)`);
  }

  const caveats = [
    SAFETY_DISCLAIMER,
    `Planned on a ${grid.rows}×${grid.cols} grid, roughly ${(grid.latStep * 111).toFixed(1)} km per cell.`,
    'No bathymetry, draft, tide, current or traffic-separation data is used.',
  ];
  if (blockedCount === 0) {
    caveats.push(
      'Land data was unavailable, so this route has NOT been checked against the coastline.',
    );
  }
  if (risk === 'unknown') {
    caveats.push('Marine conditions along the route could not be retrieved.');
  }
  if (calmApplied) {
    caveats.push(
      'Calmer-route preference applied: the path is biased away from the rougher water sampled along the way, which can make it longer than the shortest route.',
    );
  }
  if (calmUnavailable) {
    caveats.push(
      'Calmer-route preference could not be applied — no marine data was available — so this is the shortest route.',
    );
  }

  return {
    ok: true,
    plan: {
      origin,
      destination,
      destinationName,
      legs,
      path: waypoints.map((point): Position => [point.longitude, point.latitude]),
      totalDistanceKm: roundTo(totalDistanceKm, 2),
      estimatedHours: speedKmh > 0 ? roundTo(totalDistanceKm / speedKmh, 2) : null,
      assumedSpeedKmh: speedKmh,
      risk,
      avoided,
      caveats,
    },
  };
}
