import type { ForecastSaid } from './forecastRecord';
import type { GeoPoint } from './geo';

/** Where the phone last was, while the fisherman shows it. Not where he is now. */
export interface FamilyPlace {
  point: GeoPoint;
  accuracyM: number;
  at: string;
  /** The harbour beside it, if any. */
  near: string | null;
  /** At the shore after a trip out, or about when he was due back. Never "safe". */
  ashore: boolean;
}

/** A trip shared with the family by link. */
export interface FamilyTrip {
  name: string | null;
  harbour: string;
  zone: GeoPoint | null;
  sharedAt: string;
  backBy: string;
  /** When the fisherman said he was back. Null is "not said", never "not back". */
  homeAt: string | null;
  place: FamilyPlace | null;
  /** To his own phone only: back, and not asked yet whether the forecast was right. */
  ask: ForecastSaid | null;
  /** The server's clock when this was read: a phone's own may be wrong. */
  now: string;
}

export interface FamilyTripKeys {
  /** Goes into the shared link; can only read. */
  viewKey: string;
  /** Stays on the fisherman's phone; can say "back safe". */
  ownerKey: string;
}

export const FAMILY_RULES = {
  /** A little after the hour is not yet late. */
  lateAfterMs: 30 * 60_000,
  longestMs: 7 * 24 * 3_600_000,
  shortestMs: 10 * 60_000,
  /** A fix coarser than this says nothing about shore or sea. */
  accurateM: 1_000,
  /** Older than this, the place is said to be old. */
  placeOldMs: 15 * 60_000,
  nameMax: 40,
  harbourMax: 80,
} as const;

/**
 * `out`: before the time. `due`: just past it. `late`: past it, and no word.
 * `ashore`: no word, but the phone was last seen back at the shore.
 */
export type FamilyState = 'home' | 'ashore' | 'out' | 'due' | 'late';

export function familyState(
  trip: Pick<FamilyTrip, 'backBy' | 'homeAt'> & { place?: FamilyPlace | null },
  nowMs: number,
): FamilyState {
  if (trip.homeAt) return 'home';
  if (trip.place?.ashore) return 'ashore';
  const past = nowMs - Date.parse(trip.backBy);
  return past <= 0 ? 'out' : past <= FAMILY_RULES.lateAfterMs ? 'due' : 'late';
}
