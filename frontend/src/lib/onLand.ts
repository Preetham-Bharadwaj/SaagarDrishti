import type { GeoPoint } from '@saagardrishti/shared';

type Ring = Array<[number, number]>;

/**
 * The outline is a coarse one, so a boat in a harbour or a river mouth can lie on its land.
 * Only a point this far from every shore is said to be on land. It keeps a phone in
 * Bengaluru from being read out to rescuers, and hides no boat.
 */
const SURELY_INLAND_KM = 10;
/** Rescue words do not wait longer for the file than this. */
const WAIT_MS = 2_000;
const KM_PER_DEGREE = 111.2;

export function plainlyInland({ latitude, longitude }: GeoPoint, land: readonly Ring[][]): boolean {
  const squeeze = Math.cos((latitude * Math.PI) / 180);
  let inside = false;
  let nearest = Infinity;
  for (const ring of land.flat()) {
    for (let i = 0; i < ring.length; i += 1) {
      const [x1, y1] = ring[i]!;
      const [x2, y2] = ring[(i + 1) % ring.length]!;
      if (y1 > latitude !== y2 > latitude) {
        if (longitude < x1 + ((latitude - y1) / (y2 - y1)) * (x2 - x1)) inside = !inside;
      }
      // Flat over so short a way: the point is taken as the origin, in kilometres.
      const ax = (x1 - longitude) * squeeze;
      const ay = y1 - latitude;
      const dx = (x2 - x1) * squeeze;
      const dy = y2 - y1;
      const along =
        dx || dy ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx ** 2 + dy ** 2))) : 0;
      nearest = Math.min(nearest, Math.hypot(ax + along * dx, ay + along * dy) * KM_PER_DEGREE);
    }
  }
  return inside && nearest > SURELY_INLAND_KM;
}

/**
 * Asked only where the server, which knows better, cannot be. The file lies on the phone
 * with the rest of the app. Without it nothing is known, which is not "on land".
 */
export async function phoneIsInland(point: GeoPoint): Promise<boolean> {
  try {
    const response = await fetch('/offline/coast.json', { signal: AbortSignal.timeout(WAIT_MS) });
    const { land } = (await response.json()) as { land: Ring[][] };
    return plainlyInland(point, land);
  } catch {
    return false;
  }
}
