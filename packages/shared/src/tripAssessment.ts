import type { RankedPfz, ZoneReadLevel } from './pfzRanking';
import type { PfzAvailability } from './pfzValidity';
import type { RiskLevel } from './risk';
import type { RouteAssessment, RouteStatus } from './routing';

/**
 * What can honestly be said about one trip, decided in one place and read by
 * the chat, the cards, the map, the route panel and the details alike.
 *
 * Five questions that used to be mixed up are kept apart here: whether INCOIS
 * lists anything (`advisory`), where a zone stands among the others (`zone`),
 * what the sea is like (`sea`), whether the way there could be checked
 * (`route`), and, from all of them, whether the trip may be put forward
 * (`verdict`). Being the nearest zone that passed its own checks is a place in
 * a list, not a recommendation to go.
 *
 * Pure and deterministic. No model is asked, and something that was not read
 * never counts in a trip's favour.
 */

/**
 * `not_checked`: nobody has looked yet. `checking`: being looked at now.
 * `line_only`: the line was checked for land and closed areas, the sea along it was not.
 * `outdated`: checked, and something has changed since. `saved`: read back from the
 * phone. Three different things, and a distance by sea may stand beside each of them.
 */
export type TripRoute =
  RouteStatus | 'not_checked' | 'checking' | 'line_only' | 'outdated' | 'saved';

export interface TripZone {
  id: string;
  rank: number;
  nearest: boolean;
  check: ZoneReadLevel;
  /** First in our order with nothing against it: the one to look at first. */
  candidate: boolean;
  /** A warning, rough water or a boundary speaks against it. */
  against: boolean;
}

export interface TripFacts {
  advisory: PfzAvailability['state'] | 'not_asked';
  zone: TripZone | null;
  sea: RiskLevel;
  /** False when part of the forecast behind `sea` was not read. */
  seaComplete: boolean;
  /** The official warnings feed was read in full. */
  feedRead: boolean;
  /** An IMD sea bulletin was read. */
  bulletinRead: boolean;
  /** An issuer tells fishermen not to go to sea. */
  stayAshore: boolean;
  /**
   * The answer called the sea calm (or its waves and wind low) with only the coast's
   * bulletin, and perhaps the gusts, unread. It is no go-ahead: it only words the label.
   */
  calmAskHarbour?: boolean;
  route: TripRoute;
  /** The phone has no connection: what was checked once cannot be checked now. */
  offline?: boolean;
}

/**
 * - `recommended`: everything was checked and nothing speaks against it.
 * - `possible`: everything was checked, and it needs care or is not the first.
 * - `not_verified`: something the decision rests on is not known.
 * - `not_advised`: a warning, rough water or the route rules it out.
 * - `no_zone`: there is no current fishing zone to talk about.
 */
export type TripVerdict = 'recommended' | 'possible' | 'not_verified' | 'not_advised' | 'no_zone';

/** What is missing, most important first. */
export type TripGap =
  | 'offline'
  | 'warnings'
  | 'bulletin'
  | 'forecast'
  | 'zone'
  | 'route'
  | 'route_unchecked'
  | 'route_sea'
  | 'route_outdated'
  | 'route_saved';

/** What each standing of the way there leaves open. */
const ROUTE_GAP: Partial<Record<TripRoute, TripGap>> = {
  insufficient_evidence: 'route',
  not_checked: 'route_unchecked',
  checking: 'route_unchecked',
  line_only: 'route_sea',
  outdated: 'route_outdated',
  saved: 'route_saved',
};
const isRouteGap = (gap: TripGap): boolean => gap.startsWith('route');

export interface TripAssessment extends TripFacts {
  verdict: TripVerdict;
  gaps: TripGap[];
  /** The time it was made for. */
  window: { fromIso: string; toIso: string; label: string } | null;
}

const ROUGH: readonly RiskLevel[] = ['high', 'severe'];

export function assessTrip(
  facts: TripFacts,
  window: TripAssessment['window'] = null,
): TripAssessment {
  const { zone, route } = facts;
  const gaps: TripGap[] = [];
  if (facts.offline) gaps.push('offline');
  if (!facts.feedRead) gaps.push('warnings');
  if (!facts.bulletinRead) gaps.push('bulletin');
  if (facts.sea === 'unknown' || !facts.seaComplete) gaps.push('forecast');
  if (zone && zone.check !== 'full') gaps.push('zone');
  const routeGap = ROUTE_GAP[route];
  if (routeGap) gaps.push(routeGap);

  const verdict: TripVerdict =
    facts.stayAshore || ROUGH.includes(facts.sea)
      ? 'not_advised'
      : !zone
        ? 'no_zone'
        : zone.against || route === 'excluded'
          ? 'not_advised'
          : gaps.length > 0
            ? 'not_verified'
            : zone.candidate && facts.sea === 'low' && route === 'candidate_for_comparison'
              ? 'recommended'
              : 'possible';
  return { ...facts, verdict, gaps, window };
}

/** Gaps that a calm-day answer leaves open and says itself. */
const SAID_ON_A_CALM_DAY: readonly TripGap[] = ['bulletin', 'forecast', 'route_unchecked'];

/** Whether "ask your harbour first" is still the word for this trip as it stands now. */
export const asksHarbour = (trip: TripAssessment): boolean =>
  trip.calmAskHarbour === true &&
  trip.verdict === 'not_verified' &&
  trip.gaps.every((gap) => SAID_ON_A_CALM_DAY.includes(gap));

/** The same trip once its route has been looked at, or looked at again. */
export const withRoute = (trip: TripAssessment, route: TripRoute): TripAssessment =>
  assessTrip({ ...trip, route }, trip.window);

/** The same trip with no connection: no go-ahead stands any longer, every "no" does. */
export const withoutConnection = (trip: TripAssessment): TripAssessment =>
  assessTrip({ ...trip, offline: true }, trip.window);

export function tripZoneOf(zone: RankedPfz): TripZone {
  const { conditions, geofenceWarning } = zone.advisory;
  return {
    id: zone.advisory.id,
    rank: zone.rank,
    nearest: zone.nearest,
    check: zone.check,
    candidate: zone.recommended,
    against:
      !zone.usable ||
      geofenceWarning !== null ||
      Boolean(conditions?.officialWarning) ||
      (conditions !== undefined && ROUGH.includes(conditions.level)),
  };
}

/** The same trip to another zone. Nothing is known yet about the way there. */
export const withZone = (
  trip: TripAssessment,
  zone: RankedPfz,
  route: TripRoute = 'not_checked',
): TripAssessment => assessTrip({ ...trip, zone: tripZoneOf(zone), route }, trip.window);

/** How the way to one zone stands in an assessment, whichever path was chosen. */
export function routeStanding(assessment: RouteAssessment | null, zoneId: string): TripRoute {
  const options = (assessment?.options ?? []).filter(
    ({ destination }) => destination.type === 'fishing_zone' && destination.id === zoneId,
  );
  const chosen = options.find(({ id }) => id === assessment?.selectedId) ?? options[0];
  return chosen?.status ?? 'not_checked';
}

/**
 * What a zone may be called, next to "Nearest" and the like. Only a trip that
 * was checked through and through is ever "Recommended".
 */
export type ZoneStanding =
  | 'recommended'
  | 'route_not_verified'
  | 'warnings_not_verified'
  | 'route_checking'
  | 'not_suggested'
  | null;

export function zoneStanding(trip: TripAssessment | null, zoneId: string): ZoneStanding {
  if (!trip?.zone || trip.zone.id !== zoneId) return null;
  if (trip.verdict === 'recommended') return 'recommended';
  if (trip.route === 'excluded') return 'not_suggested';
  if (trip.route === 'checking') return 'route_checking';
  if (trip.gaps.some(isRouteGap)) return 'route_not_verified';
  return trip.gaps.includes('warnings') || trip.gaps.includes('bulletin')
    ? 'warnings_not_verified'
    : null;
}

const HOUR_MS = 3_600_000;
/** Fishermen mostly leave before dawn, and nobody has said when. */
const USUAL_START_HOUR_IST = 5;
const IST_MS = 5.5 * HOUR_MS;

const ahead = (window: { fromIso: string; toIso: string } | null, now: Date) => {
  const from = Date.parse(window?.fromIso ?? '');
  const to = Date.parse(window?.toIso ?? '');
  if (Number.isNaN(from) || from <= now.getTime()) return null;
  const midnight = (from + IST_MS) % (24 * HOUR_MS) === 0;
  return { from, wholeDay: midnight && to - from >= 12 * HOUR_MS };
};

/**
 * The hour a picture of the sea is read for when a later day was asked about:
 * noon for a whole day, else the start of the window. Null means now.
 */
export function tripHour(
  window: { fromIso: string; toIso: string } | null,
  now = new Date(),
): string | null {
  const later = ahead(window, now);
  return later && new Date(later.from + (later.wholeDay ? 12 * HOUR_MS : 0)).toISOString();
}

/**
 * When a trip in this window is taken to start, so that the way there is read
 * for the day that was asked about. Null for a window already under way: that
 * trip starts now. For a whole day the hour is a guess, and `assumed` says so.
 */
export function tripDeparture(
  window: { fromIso: string; toIso: string } | null,
  now = new Date(),
): { at: string; assumed: boolean } | null {
  const later = ahead(window, now);
  if (!later) return null;
  const start = later.from + (later.wholeDay ? USUAL_START_HOUR_IST * HOUR_MS : 0);
  return { at: new Date(start).toISOString(), assumed: later.wholeDay };
}
