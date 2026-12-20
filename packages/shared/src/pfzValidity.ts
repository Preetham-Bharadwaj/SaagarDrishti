/**
 * Whether a fishing-zone advisory covers the time somebody wants to fish.
 *
 * INCOIS's map layer gives each line a date and nothing about how long it
 * holds (checked 2026-12-17). So the provider's own validity is used when an
 * advisory carries one, and otherwise the advisory is `unknown`: it may be
 * offered, with its date and the words "validity not stated". No end date is
 * ever made up for it.
 *
 * `historical` is SaagarDrishti's own cut-off, not INCOIS's: an advisory dated
 * more than `PFZ_MAX_AGE_DAYS` before the trip is shown as an old one and
 * never recommended. Fishing fronts move, and INCOIS issues daily.
 */
import type { PfzAdvisory } from './marine';

export const PFZ_MAX_AGE_DAYS = 2;

/** Beyond this a zone is out of a day boat's reach and is never recommended. */
export const PFZ_REACH_KM = 200;

/**
 * How far off a zone is for a boat: around the land when land is in the way,
 * and infinitely far when there is no way around it.
 */
export function pfzWayKm({
  distanceKm,
  seaDistanceKm,
}: Pick<PfzAdvisory, 'distanceKm' | 'seaDistanceKm'>): number | null {
  return seaDistanceKm === null ? Infinity : (seaDistanceKm ?? distanceKm);
}

/** Nearest first, the way a boat would go. */
export const byPfzWay = (a: PfzAdvisory, b: PfzAdvisory): number => {
  const [left, right] = [a, b].map((zone) =>
    Math.min(Number.MAX_SAFE_INTEGER, pfzWayKm(zone) ?? Infinity),
  ) as [number, number];
  return left - right;
};

/** Near enough for a trip there. A zone with no known distance is not ruled out. */
export const pfzInReach = (zone: Pick<PfzAdvisory, 'distanceKm' | 'seaDistanceKm'>): boolean =>
  (pfzWayKm(zone) ?? 0) <= PFZ_REACH_KM;

export const PFZ_VALIDITY = ['valid', 'not_yet_valid', 'expired', 'historical', 'unknown'] as const;
export type PfzValidity = (typeof PFZ_VALIDITY)[number];

/** What could be learned from INCOIS, as distinct from what it said. */
export const PFZ_STATES = [
  /** Read now, and at least one nearby advisory is stated to be valid. */
  'current',
  /** Read now and dated recently, but INCOIS gives no validity period. */
  'validity_unknown',
  /** INCOIS could not be reached; these come from the stored copy. */
  'cached',
  /** Part of the feed could not be read, so zones may be missing. */
  'partial',
  /** There are advisories, but none covers the time asked about. */
  'historical',
  /** Read, and nothing within reach. */
  'none_nearby',
  /** Read, and INCOIS lists no zones at all. */
  'none',
  /** Not read. Says nothing about whether zones exist. */
  'unavailable',
] as const;
export type PfzState = (typeof PFZ_STATES)[number];

export interface PfzAvailability {
  state: PfzState;
  /** Advisories that cover the time asked about and are within reach. */
  usable: number;
  /** Entries INCOIS listed that could not be read. */
  unreadable: number;
  /** Date of the newest advisory read, as published. */
  newestDate: string | null;
  /** When INCOIS last answered. */
  retrievedAt: string | null;
}

const DAY_MS = 86_400_000;
const IST_MS = 5.5 * 3_600_000;

/** Calendar day in India, as a day number. */
const istDay = (ms: number): number => Math.floor((ms + IST_MS) / DAY_MS);

/** Whole days from the advisory's date to `at`; null when it has no usable date. */
export function pfzAgeDays(advisoryDate: string | null, at: Date): number | null {
  const dated = Date.parse(advisoryDate ?? '');
  return Number.isNaN(dated) ? null : istDay(at.getTime()) - Math.floor(dated / DAY_MS);
}

export interface FishingTime {
  from: Date;
  to?: Date;
}

export function pfzValidity(
  advisory: Pick<PfzAdvisory, 'advisoryDate' | 'validFrom' | 'validTo'>,
  trip: FishingTime,
): PfzValidity {
  const starts = Date.parse(advisory.validFrom ?? '');
  const ends = Date.parse(advisory.validTo ?? '');
  if (trip.from.getTime() > ends) return 'expired';
  if ((trip.to ?? trip.from).getTime() < starts) return 'not_yet_valid';
  if (!Number.isNaN(ends)) return 'valid';

  const age = pfzAgeDays(advisory.advisoryDate, trip.from);
  return age !== null && age > PFZ_MAX_AGE_DAYS ? 'historical' : 'unknown';
}

/** An undated advisory without a stated validity cannot be shown to be current. */
export function pfzUsable(
  advisory: Pick<PfzAdvisory, 'advisoryDate' | 'validFrom' | 'validTo'>,
  trip: FishingTime,
): boolean {
  const validity = pfzValidity(advisory, trip);
  return validity === 'valid' || (validity === 'unknown' && advisory.advisoryDate !== null);
}

export function pfzAvailability(
  read: {
    advisories: readonly PfzAdvisory[];
    /** False when INCOIS gave nothing and there is no stored copy. */
    available: boolean;
    /** True when the stored copy stands in for an INCOIS that did not answer. */
    stored: boolean;
    unreadable: number;
    retrievedAt: string | null;
  },
  trip: FishingTime,
): PfzAvailability {
  const { advisories, available, stored, unreadable, retrievedAt } = read;
  const covering = advisories.filter((advisory) => pfzUsable(advisory, trip));
  const usable = covering.filter(pfzInReach);
  const state: PfzState =
    // An empty stored copy says what was listed then, not what is listed now.
    !available || (advisories.length === 0 && (unreadable > 0 || stored))
      ? 'unavailable'
      : advisories.length === 0
        ? 'none'
        : covering.length === 0
          ? 'historical'
          : stored
            ? 'cached'
            : unreadable > 0
              ? 'partial'
              : usable.length === 0
                ? 'none_nearby'
                : usable.some((advisory) => pfzValidity(advisory, trip) === 'valid')
                  ? 'current'
                  : 'validity_unknown';
  const newestDate =
    advisories
      .map((advisory) => advisory.advisoryDate)
      .filter((date): date is string => date !== null)
      .sort()
      .at(-1) ?? null;
  return { state, usable: usable.length, unreadable, newestDate, retrievedAt };
}
