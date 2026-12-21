import { greatCircleKm, SAFETY_RULES, type GeoPoint, type TrackFix } from '@saagardrishti/shared';

/**
 * The last few positions a phone sends with a safety check, made fit to judge
 * a crossing from. Used for one check and then gone: none of it is stored.
 */

/** Further back than this is another part of the trip. */
const TRACK_MAX_AGE_MS = 20 * 60_000;
/** Faster than any fishing boat. A GPS that says so has jumped. */
const MAX_SPEED_KMH = 90;
/** Two fixes this close in time are one. */
const SAME_FIX_MS = 2_000;

export interface Fix {
  point: GeoPoint;
  accuracyKm: number;
  atMs: number;
}

export interface Track {
  /** Oldest first; the last one is now. Fewer than two when nothing can be compared. */
  fixes: Fix[];
  /** The newest fix cannot have been reached from the one before it. */
  jumped: boolean;
}

/** Whether a boat could not have got from one to the other, errors allowed for. */
function impossible(from: Fix, to: Fix): boolean {
  const km = greatCircleKm(from.point, to.point) - from.accuracyKm - to.accuracyKm;
  return km > (MAX_SPEED_KMH * (to.atMs - from.atMs)) / 3_600_000;
}

export function readTrack(earlier: readonly TrackFix[], now: Fix | null): Track {
  if (!now) return { fixes: [], jumped: false };
  const before = earlier
    .map((fix): Fix => ({
      point: { latitude: fix.latitude, longitude: fix.longitude },
      accuracyKm: fix.accuracyM / 1000,
      atMs: Date.parse(fix.at),
    }))
    .filter(
      (fix) =>
        fix.atMs < now.atMs - SAME_FIX_MS &&
        fix.atMs >= now.atMs - TRACK_MAX_AGE_MS &&
        fix.accuracyKm * 1000 <= SAFETY_RULES.poorAccuracyM,
    )
    .sort((a, b) => a.atMs - b.atMs);
  // One wild fix among good ones is thrown out; the good ones stay.
  const steady = before.filter((fix, index) => {
    const last = before[index - 1];
    const next = before[index + 1] ?? now;
    return !(last && impossible(last, fix) && impossible(fix, next));
  });
  const last = steady.at(-1);
  if (last && impossible(last, now)) return { fixes: [], jumped: true };
  return { fixes: steady.length > 0 ? [...steady, now] : [], jumped: false };
}

/** One stretch of the track against one line, measured by PostGIS. */
export interface TrackLeg {
  lineId: string;
  dataClass: string;
  /** Index into `Track.fixes`. */
  fix: number;
  /** How often the stretch ending at this fix cuts the line. */
  cuts: number;
  /** From this fix to the line. */
  distanceKm: number;
}

/**
 * Whether the boat seems to have gone across a line since `sinceMs`.
 *
 * It takes a start clearly on one side and two fixes clearly on the other,
 * each further from the line than its own GPS error. One fix across is noise.
 * Even then it is only "may have": the line is not one to navigate by.
 */
export function crossedLine(
  fixes: readonly Fix[],
  legs: readonly TrackLeg[],
  sinceMs: number,
): boolean {
  let side = 0;
  const clear: number[] = [];
  let currentIsClear = false;
  fixes.forEach((fix, index) => {
    const leg = legs.find((candidate) => candidate.fix === index);
    if (!leg) return;
    // The stretch into the first fix counted belongs to the time before it.
    if (fix.atMs < sinceMs) return;
    const first = fixes.findIndex((candidate) => candidate.atMs >= sinceMs) === index;
    if (!first) side = (side + leg.cuts) % 2;
    const sure = leg.distanceKm > fix.accuracyKm;
    if (sure) clear.push(side);
    currentIsClear = sure;
  });
  return (
    currentIsClear &&
    clear.length >= 3 &&
    clear[0] === 0 &&
    clear.at(-1) === 1 &&
    clear.at(-2) === 1
  );
}
