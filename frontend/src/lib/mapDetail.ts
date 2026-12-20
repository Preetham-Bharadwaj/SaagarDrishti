import {
  seaOfPoint,
  type CycloneTrack,
  type GeoPoint,
  type Position,
  type RegionAnswer,
  type WindCell,
  type WindField,
} from '@saagardrishti/shared';

/**
 * How much the map says at each zoom, and where there is room to say it.
 *
 * Pure: pixels in, decisions out, so that "no two labels overlap" is a thing a
 * test can check. Everything here is about drawing. The shapes used for
 * distances, routes and safety checks are never touched.
 */

/** Whole country: groups. A state's coast: shapes and numbers. A harbour: names and distances. */
export type Detail = 'country' | 'region' | 'local';

export function detailFor(zoom: number): Detail {
  return zoom < 7 ? 'country' : zoom < 9 ? 'region' : 'local';
}

/** How close, in pixels, two marks may come before they are drawn as one. */
export const GROUP_RADIUS: Readonly<Record<Detail, number>> = {
  country: 64,
  region: 40,
  local: 34,
};

export interface Placed {
  id: string;
  x: number;
  y: number;
}

export interface Group<T extends Placed> {
  /** The first mark of the group, whose real place the group is drawn at. */
  lead: T;
  members: T[];
}

/**
 * Groups marks that would touch. The order is the priority: each mark joins
 * the nearest group already there, or starts its own, so the marks drawn are
 * always at least `radius` apart. A group stands at its lead's own place and
 * not at an average, which could fall on land.
 */
export function groupPlaced<T extends Placed>(items: readonly T[], radius: number): Group<T>[] {
  const groups: Group<T>[] = [];
  for (const item of items) {
    let nearest: Group<T> | null = null;
    let best = radius;
    for (const group of groups) {
      const away = Math.hypot(group.lead.x - item.x, group.lead.y - item.y);
      if (away < best) {
        best = away;
        nearest = group;
      }
    }
    if (nearest) nearest.members.push(item);
    else groups.push({ lead: item, members: [item] });
  }
  return groups;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (a: Box, b: Box): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * The labels there is room for, first come first served. `taken` are the marks
 * already on the map. A label that would touch anything is left out: it comes
 * back at a closer zoom, and nothing is ever printed over something else.
 */
export function labelsWithRoom(
  labels: ReadonlyArray<{ id: string; box: Box }>,
  taken: readonly Box[],
): Set<string> {
  const used = [...taken];
  const shown = new Set<string>();
  for (const { id, box } of labels) {
    if (used.some((other) => overlaps(box, other))) continue;
    used.push(box);
    shown.add(id);
  }
  return shown;
}

/** A square of `size` pixels around a point. */
export const boxAround = (x: number, y: number, size: number): Box => ({
  x: x - size / 2,
  y: y - size / 2,
  w: size,
  h: size,
});

/**
 * Moves a mark straight off the ones it would cover, just far enough to see
 * both. Pixels only: the place itself, and the line drawn there, stay put.
 */
export function clearOf(
  mark: { x: number; y: number },
  others: ReadonlyArray<{ x: number; y: number }>,
  apart: number,
): { x: number; y: number } {
  let { x, y } = mark;
  for (const other of others) {
    const away = Math.hypot(x - other.x, y - other.y);
    if (away >= apart) continue;
    const [dx, dy] =
      away < 1 ? [Math.SQRT1_2, -Math.SQRT1_2] : [(x - other.x) / away, (y - other.y) / away];
    x = other.x + dx * apart;
    y = other.y + dy * apart;
  }
  return { x, y };
}

/** Compass direction a line runs on the screen (Mercator), degrees. */
function screenBearing([lonA, latA]: Position, [lonB, latB]: Position): number {
  const y = (lat: number): number =>
    Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * (180 / Math.PI);
  return (Math.atan2(lonB - lonA, y(latB) - y(latA)) * 180) / Math.PI;
}

/**
 * Points part of the way along a path, with the direction it runs there, for
 * the arrows and the distance on a route. Reads the path; never changes it.
 */
export function pointsAlong(
  path: readonly Position[],
  fractions: readonly number[],
): Array<{ point: GeoPoint; bearingDeg: number }> {
  if (path.length < 2) return [];
  const lengths = path.slice(1).map((end, index) => {
    const start = path[index] as Position;
    const narrowing = Math.cos((((start[1] + end[1]) / 2) * Math.PI) / 180);
    return Math.hypot((end[0] - start[0]) * narrowing, end[1] - start[1]);
  });
  const total = lengths.reduce((sum, length) => sum + length, 0);
  if (total === 0) return [];
  return fractions.map((fraction) => {
    let left = fraction * total;
    let index = 0;
    while (index < lengths.length - 1 && left > (lengths[index] as number)) {
      left -= lengths[index] as number;
      index += 1;
    }
    const start = path[index] as Position;
    const end = path[index + 1] as Position;
    const part = lengths[index] ? Math.min(1, left / (lengths[index] as number)) : 0;
    return {
      point: {
        longitude: start[0] + (end[0] - start[0]) * part,
        latitude: start[1] + (end[1] - start[1]) * part,
      },
      bearingDeg: screenBearing(start, end),
    };
  });
}

/** Where the air moves to, km/h. */
export interface WindVector {
  east: number;
  north: number;
  speedKmh: number;
}

/** A weather service gives the direction wind comes from; this is where it goes. */
export function windVector({ speedKmh, directionDeg }: WindCell): WindVector {
  const to = ((directionDeg + 180) * Math.PI) / 180;
  return { east: Math.sin(to) * speedKmh, north: Math.cos(to) * speedKmh, speedKmh };
}

/**
 * The wind between four neighbouring forecast points. Null outside the grid,
 * and null as soon as one of the four was not read: a gap stays a gap.
 * `column` and `row` count grid steps from the south-west corner.
 */
export function windAt(field: WindField, column: number, row: number): WindVector | null {
  if (column < 0 || row < 0 || column > field.cols - 1 || row > field.rows - 1) return null;
  const c = Math.min(field.cols - 2, Math.floor(column));
  const r = Math.min(field.rows - 2, Math.floor(row));
  const right = column - c;
  const up = row - r;
  const corners: Array<[number, number]> = [
    [r * field.cols + c, (1 - right) * (1 - up)],
    [r * field.cols + c + 1, right * (1 - up)],
    [(r + 1) * field.cols + c, (1 - right) * up],
    [(r + 1) * field.cols + c + 1, right * up],
  ];
  let east = 0;
  let north = 0;
  for (const [index, weight] of corners) {
    const cell = field.cells[index];
    if (!cell) return null;
    const vector = windVector(cell);
    east += vector.east * weight;
    north += vector.north * weight;
  }
  return { east, north, speedKmh: Math.hypot(east, north) };
}

/**
 * What a whole-sea answer shows: the sea's frame, and any storm over it that
 * lies outside the frame. The user's own place is left out: a harbour on the
 * other coast would pull the map off the sea that was asked about.
 */
export function regionPoints(
  region: RegionAnswer,
  storms: ReadonlyArray<CycloneTrack>,
): Position[] {
  const { south, west, north, east } = region.frame;
  const centres = storms.flatMap(({ observed, forecast }) => {
    const latest = observed.at(-1) ?? forecast[0];
    return latest && region.seas.includes(seaOfPoint(latest.position))
      ? [[latest.position.longitude, latest.position.latitude] as Position]
      : [];
  });
  return [[west, south], [east, north], ...centres];
}

/** How many of the first zones a map of the results has to show. */
const ZONES_IN_VIEW = 3;

/**
 * What "the results" are on the map: the routes compared, or else the zone
 * looked at, or else the first few zones, always with the place they are
 * measured from. Zones out of a day's reach are left out, so that one line off
 * the other coast does not pull the map out to the whole country. With none
 * of those, the centre of each storm drawn.
 */
export function resultPoints(found: {
  routes: ReadonlyArray<readonly Position[]>;
  zones: ReadonlyArray<{
    id: string;
    lines: ReadonlyArray<readonly Position[]>;
    distanceKm: number | null;
    usable: boolean;
  }>;
  selectedId: string | null;
  origin: GeoPoint | null;
  reachKm: number;
  /** Where each storm drawn now is, by its latest report. Framed only when nothing else is. */
  storms?: ReadonlyArray<Position>;
}): Position[] {
  const selected = found.zones.find(({ id }) => id === found.selectedId);
  const near =
    selected || found.routes.length > 0
      ? []
      : found.zones
          .filter(({ usable, distanceKm }) => usable && (distanceKm ?? Infinity) <= found.reachKm)
          .slice(0, ZONES_IN_VIEW);
  const points = [
    ...found.routes.flat(),
    ...(selected?.lines.flat() ?? []),
    ...near.flatMap(({ lines }) => lines.flat()),
  ].filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat));
  // An answer that found no zone or route but a storm shows where the storm is.
  if (points.length === 0) {
    points.push(
      ...(found.storms ?? []).filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat)),
    );
  }
  return points.length > 0 && found.origin
    ? [...points, [found.origin.longitude, found.origin.latitude]]
    : points;
}
