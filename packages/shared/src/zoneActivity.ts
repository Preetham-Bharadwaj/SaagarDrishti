import type { CommunityReportCategory, SharedActivityCell } from './community';
import type { GeoPoint } from './geo';
import { greatCircleKm } from './safety';

/**
 * What fishermen who share their position tell about how busy one fishing zone is
 * beside another, decided once and read by the order, the chat, the cards, the
 * comparison and the map.
 *
 * What it rests on, and what it never does:
 *  - Only positions shared in the last half hour count, one per boat, and only in
 *    groups that may be published (`COMMUNITY_LIMITS.minBoatsPerCell`). A smaller
 *    group is told apart from nobody at all nowhere: not in a figure, not in a label
 *    and not in the order.
 *  - Every zone is looked at over the same circle around its nearest point, so a long
 *    line is not busier for being long.
 *  - Two zones are compared only when boats are published near both. One zone with
 *    boats beside one without says nothing: most boats do not use this app.
 *  - Boats near both zones cannot make one busier than the other.
 *  - Reports are not boats. A report of a crowd can only stop a zone from being
 *    called less busy.
 *
 * The figures below are this project's own choices for comparing, not official ones.
 */
export const ZONE_ACTIVITY = {
  /** Around the point of the line nearest to the boat. The same for every zone. */
  radiusKm: 10,
  /** Fewer apart than this is no difference. */
  minDifference: 3,
  /** And the busier one must have at least this many times as many. */
  minRatio: 1.5,
  /** Boats out now say nothing of a trip that starts later than this. */
  aheadHours: 3,
  /** Zones this much farther than the nearest of them count as similarly far. */
  similarWayKm: 5,
} as const;

/**
 * `insufficient`: too little is shared near this zone, or near the others, to compare.
 * `later`: the trip is for another time than the boats out now.
 * `unavailable`: what fishermen share could not be read.
 */
export type ActivityLevel =
  'lower' | 'similar' | 'higher' | 'insufficient' | 'later' | 'unavailable';

export interface ZoneActivity {
  level: ActivityLevel;
  /** Participating boats that may be published. Null when none may: never "no boats". */
  boats: number | null;
  /** When the newest of those positions was shared, to the quarter hour. */
  observedAt: string | null;
  radiusKm: number;
  /** Unverified reports near the zone in the last hours, by kind. Not boats. */
  reports: Partial<Record<CommunityReportCategory, number>>;
}

/** What is published near one zone, before zones are compared. */
export interface ZoneActivityInput {
  id: string;
  point: GeoPoint;
  /** Published cells whose middle is within the circle. */
  cells: SharedActivityCell[];
  reports: ReadonlyArray<{ category: CommunityReportCategory; position: GeoPoint }>;
}

const boatsIn = (cells: readonly SharedActivityCell[]): number =>
  cells.reduce((sum, cell) => sum + cell.participatingVessels, 0);

/** Whether clearly fewer boats are published near `a` than near `b`. */
function fewer(a: ZoneActivityInput, b: ZoneActivityInput): boolean {
  const [here, there] = [boatsIn(a.cells), boatsIn(b.cells)];
  if (here === 0 || there === 0) return false;
  const { radiusKm, minDifference, minRatio } = ZONE_ACTIVITY;
  // A cell is some kilometres wide: one just outside the other circle may hold boats
  // that are inside it, so it does not count as being away from it.
  const onlyThere = b.cells.filter(
    (cell) => greatCircleKm(cell.position, a.point) > radiusKm + cell.cellSizeKm,
  );
  const onlyHere = a.cells.filter((cell) => greatCircleKm(cell.position, b.point) > radiusKm);
  const crowdHere = a.reports.some(
    ({ category, position }) =>
      category === 'CROWDED_AREA' && greatCircleKm(position, b.point) > radiusKm,
  );
  return (
    !crowdHere &&
    boatsIn(onlyThere) - boatsIn(onlyHere) >= minDifference &&
    there >= here * minRatio
  );
}

/** The zones against each other. The order they are given in changes nothing. */
export function compareZoneActivity(
  zones: readonly ZoneActivityInput[],
  trip: { from: Date; now: Date },
): Map<string, ZoneActivity> {
  const later = trip.from.getTime() - trip.now.getTime() > ZONE_ACTIVITY.aheadHours * 3_600_000;
  const seen = zones.filter(({ cells }) => boatsIn(cells) > 0);
  return new Map(
    zones.map((zone) => {
      const others = seen.filter((other) => other !== zone);
      const compared = !later && seen.includes(zone) && others.length > 0;
      const less = compared && others.some((other) => fewer(zone, other));
      const more = compared && others.some((other) => fewer(other, zone));
      const level: ActivityLevel = later
        ? 'later'
        : !compared
          ? 'insufficient'
          : less === more
            ? 'similar'
            : less
              ? 'lower'
              : 'higher';
      const reports: ZoneActivity['reports'] = {};
      for (const { category } of zone.reports) reports[category] = (reports[category] ?? 0) + 1;
      const times = zone.cells.map(({ latestUpdateAt }) => latestUpdateAt).sort();
      return [
        zone.id,
        {
          level,
          // Today's boats beside tomorrow's trip would be read as tomorrow's.
          boats: later ? null : boatsIn(zone.cells) || null,
          observedAt: later ? null : (times.at(-1) ?? null),
          radiusKm: ZONE_ACTIVITY.radiusKm,
          reports,
        },
      ];
    }),
  );
}

export const unavailableActivity = (): ZoneActivity => ({
  level: 'unavailable',
  boats: null,
  observedAt: null,
  radiusKm: ZONE_ACTIVITY.radiusKm,
  reports: {},
});
