import type { GeoPoint, Position } from '@saagardrishti/shared';
import turfBearing from '@turf/bearing';
import turfDestination from '@turf/destination';
import turfDistance from '@turf/distance';
import { point as turfPoint } from '@turf/helpers';

/*
 * Application-level spherical maths goes through Turf.js. Anything that needs
 * the coastline, zones or restricted areas stays in PostGIS (see zoneService,
 * routeService): Turf works on what is already in memory, never on the map.
 */

const EARTH_RADIUS_KM = 6371.0088;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

// GeoPoint is { latitude, longitude }; Turf wants GeoJSON [longitude, latitude].
const toTurf = (point: GeoPoint) => turfPoint([point.longitude, point.latitude]);

/** Great-circle distance in kilometres. */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  return turfDistance(toTurf(a), toTurf(b), { units: 'kilometers' });
}

/** Initial bearing from `a` to `b`, in degrees clockwise from true north. */
export function bearingDeg(a: GeoPoint, b: GeoPoint): number {
  // Turf answers in -180..180; the rest of the platform uses 0..360.
  return (turfBearing(toTurf(a), toTurf(b)) + 360) % 360;
}

const COMPASS_POINTS = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
] as const;

/** Compass label a fisherman would actually use, e.g. "SSW". */
export function compassLabel(degrees: number): string {
  const index = Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16;
  return COMPASS_POINTS[index] ?? 'N';
}

/** Destination point given a start, bearing and distance. */
export function destinationPoint(from: GeoPoint, bearing: number, distanceKm: number): GeoPoint {
  const [longitude, latitude] = turfDestination(toTurf(from), distanceKm, bearing, {
    units: 'kilometers',
  }).geometry.coordinates as [number, number];
  return { latitude, longitude: ((longitude + 540) % 360) - 180 };
}

/**
 * The same line with the points left out that nobody could see: none of them lies
 * further than `metres` from what remains (Douglas-Peucker). The ends always stay.
 * For drawing only. Anything measured is measured on the line as it was published.
 */
export function thinLine(line: Position[], metres: number): Position[] {
  if (line.length < 3) return line;
  const at = ([longitude, latitude]: Position): GeoPoint => ({ latitude, longitude });
  const keep = new Set([0, line.length - 1]);
  const spans: Array<[number, number]> = [[0, line.length - 1]];
  for (let span = spans.pop(); span; span = spans.pop()) {
    const [from, to] = span;
    const [start, end] = [at(line[from]!), at(line[to]!)];
    let furthest = -1;
    let off = metres / 1000;
    for (let index = from + 1; index < to; index += 1) {
      const km = distanceToSegmentKm(at(line[index]!), start, end);
      if (km > off) [furthest, off] = [index, km];
    }
    if (furthest > 0) {
      keep.add(furthest);
      spans.push([from, furthest], [furthest, to]);
    }
  }
  return line.filter((_, index) => keep.has(index));
}

/** Shortest distance from a point to a line segment, in kilometres. */
export function distanceToSegmentKm(point: GeoPoint, start: GeoPoint, end: GeoPoint): number {
  // Planar approximation in a local tangent plane: accurate to well under 1%
  // over the segment lengths used here (tens of kilometres).
  const latRef = toRadians((start.latitude + end.latitude) / 2);
  const kx = EARTH_RADIUS_KM * Math.cos(latRef) * (Math.PI / 180);
  const ky = EARTH_RADIUS_KM * (Math.PI / 180);

  const px = (point.longitude - start.longitude) * kx;
  const py = (point.latitude - start.latitude) * ky;
  const ex = (end.longitude - start.longitude) * kx;
  const ey = (end.latitude - start.latitude) * ky;

  const lengthSq = ex * ex + ey * ey;
  if (lengthSq === 0) {
    return haversineKm(point, start);
  }

  const t = Math.max(0, Math.min(1, (px * ex + py * ey) / lengthSq));
  const dx = px - t * ex;
  const dy = py - t * ey;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Nearest point on a multi-line string, with its distance. */
export function nearestPointOnLines(
  point: GeoPoint,
  lines: Position[][],
): { point: GeoPoint; distanceKm: number } | null {
  let best: { point: GeoPoint; distanceKm: number } | null = null;

  for (const line of lines) {
    for (let i = 0; i < line.length - 1; i += 1) {
      const a = line[i];
      const b = line[i + 1];
      if (!a || !b) {
        continue;
      }
      const start: GeoPoint = { longitude: a[0], latitude: a[1] };
      const end: GeoPoint = { longitude: b[0], latitude: b[1] };
      const distanceKm = distanceToSegmentKm(point, start, end);

      if (!best || distanceKm < best.distanceKm) {
        // Project onto the segment to report where the line actually is.
        const total = haversineKm(start, end);
        // How far along the segment its closest point lies. Using the distance
        // to `start` instead put the point past where the line is nearest.
        const direction = bearingDeg(start, end);
        const offAxis = toRadians(bearingDeg(start, point) - direction);
        const along = Math.max(0, Math.min(total, haversineKm(start, point) * Math.cos(offAxis)));
        const projected = total === 0 ? start : destinationPoint(start, direction, along);
        best = { point: projected, distanceKm };
      }
    }
    // A degenerate single-vertex line still counts.
    if (line.length === 1) {
      const only = line[0];
      if (only) {
        const candidate: GeoPoint = { longitude: only[0], latitude: only[1] };
        const distanceKm = haversineKm(point, candidate);
        if (!best || distanceKm < best.distanceKm) {
          best = { point: candidate, distanceKm };
        }
      }
    }
  }

  return best;
}

export function isFiniteGeoPoint(value: unknown): value is GeoPoint {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { latitude, longitude } = value as Partial<GeoPoint>;
  return (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  );
}

export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
