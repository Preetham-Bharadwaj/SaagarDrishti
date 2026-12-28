import type { GeoPoint } from './geo';

/** A trip shared with the family by link. Never the boat's own position. */
export interface FamilyTrip {
  name: string | null;
  harbour: string;
  zone: GeoPoint | null;
  sharedAt: string;
  backBy: string;
  /** When the fisherman said he was back. Null is "not said", never "not back". */
  homeAt: string | null;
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
  nameMax: 40,
  harbourMax: 80,
} as const;

/** `out`: before the time. `due`: just past it. `late`: past it, and no word. */
export type FamilyState = 'home' | 'out' | 'due' | 'late';

export function familyState(
  trip: Pick<FamilyTrip, 'backBy' | 'homeAt'>,
  nowMs: number,
): FamilyState {
  if (trip.homeAt) return 'home';
  const past = nowMs - Date.parse(trip.backBy);
  return past <= 0 ? 'out' : past <= FAMILY_RULES.lateAfterMs ? 'due' : 'late';
}
