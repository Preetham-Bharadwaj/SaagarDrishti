import type { GeoPoint, Position } from '@saagardrishti/shared';

const EARTH_RADIUS_KM = 6371.0088;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;
const toDegrees = (radians: number): number => (radians * 180) / Math.PI;

/** Great-circle distance in kilometres. */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRadians(b.latitude - a.latitude);
  const dLon = toRadians(b.longitude - a.longitude);
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);

  const h = Math.sin(dLat / 2) ** 2 + Math.sin(dLon / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing from `a` to `b`, in degrees clockwise from true north. */
export function bearingDeg(a: GeoPoint, b: GeoPoint): number {
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);
  const dLon = toRadians(b.longitude - a.longitude);

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (toDegrees(Math.atan2(y, x)) + 360) % 360;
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
  const angular = distanceKm / EARTH_RADIUS_KM;
  const theta = toRadians(bearing);
  const lat1 = toRadians(from.latitude);
  const lon1 = toRadians(from.longitude);

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(theta),
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(angular) * Math.cos(lat1),
      Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
    );

  return {
    latitude: toDegrees(lat2),
    longitude: ((toDegrees(lon2) + 540) % 360) - 180,
  };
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
        const along = total === 0 ? 0 : Math.max(0, Math.min(total, haversineKm(point, start)));
        const projected =
          total === 0 ? start : destinationPoint(start, bearingDeg(start, end), along);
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
