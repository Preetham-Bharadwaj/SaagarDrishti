import { pfzUsable, type GeoPoint, type PfzAdvisory } from '@saagardrishti/shared';

import { landPastHarbour, offOurMap, placeFacts, tracePath } from './routeNetwork';
import { logger } from '../utils/logger';

/**
 * Whether a boat could sail to a fishing zone at all, asked before zones are
 * put in order. Close in a straight line proves nothing: the other side of a
 * peninsula or an island is close too.
 *
 * Almost every zone near a harbour is open water all the way, and one query
 * says so for all of them. Only for a zone behind land is a way around looked
 * for. It is not a route: it decides which zones are in question, and the
 * route is still assessed by itself.
 */

/** Crossing less than this is a coarse coastline, not land to go around. */
const LAND_KM = 1;
/** Zones looked at, nearest first. */
const LOOKED_AT = 6;

export async function withSeaDistance(
  origin: GeoPoint | null,
  advisories: PfzAdvisory[],
  trip: { from: Date; to?: Date },
  reachKm: number,
  /** How many zones will be shown: past so many open ones, no other can matter. */
  wanted = LOOKED_AT,
): Promise<PfzAdvisory[]> {
  if (!origin) return advisories;
  const near = advisories
    .filter(
      (zone) =>
        zone.nearestPoint && (zone.distanceKm ?? Infinity) <= reachKm && pfzUsable(zone, trip),
    )
    .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0))
    .slice(0, LOOKED_AT);
  if (near.length === 0) return advisories;
  try {
    const land = await landPastHarbour(
      origin,
      near.map((zone) => zone.nearestPoint as GeoPoint),
    );
    // The way around is never shorter than the straight line, so a zone behind
    // land cannot come before open ones that are nearer even so.
    let open = 0;
    const behind = near.filter((_, index) => {
      const blocked = (land[index] ?? 0) > LAND_KM;
      if (!blocked) open += 1;
      return blocked && open < wanted;
    });
    // A port far up a river is on land to us, whichever way the zone lies.
    if (behind.length === 0 || offOurMap(await placeFacts(origin))) return advisories;
    const ways = new Map(
      await Promise.all(
        behind.map(async (zone) => {
          const way = await tracePath({
            origin,
            destination: zone.nearestPoint as GeoPoint,
            insideZones: [],
          });
          // Through a closed area is for the route assessment to refuse, by name.
          if (!way.ok && way.code === 'ex_restricted') return [zone.id, undefined] as const;
          return [zone.id, way.ok ? way.path.distanceKm : null] as const;
        }),
      ),
    );
    return advisories.map((zone) => {
      const seaDistanceKm = ways.get(zone.id);
      return seaDistanceKm === undefined ? zone : { ...zone, seaDistanceKm };
    });
  } catch (error) {
    // Not knowing is no reason to hide a zone: the route to it is still checked.
    logger.warn({ err: error }, 'Could not tell which fishing zones lie behind land');
    return advisories;
  }
}
