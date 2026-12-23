import {
  routeStanding,
  tripDeparture,
  tripHour,
  withRoute,
  withZone,
  type AssistantMetadata,
  type GeoPoint,
  type PfzAdvisory,
  type RouteAssessment,
  type TripAssessment,
  type TripGap,
  type TripRoute,
} from '@saagardrishti/shared';

import type { UiKey } from './i18n';
import type { RankedPfz } from './pfzRanking';

/** Forecast days here are India's, whatever the phone is set to. */
export const TRIP_TIMEZONE = 'Asia/Kolkata';

/**
 * The trip being talked about: where from, for when, to which zone and by
 * which way. Everything that depends on the time reads it from here, so that
 * the map can never show today while the answer is about tomorrow.
 */
export interface TripContext {
  harbourId: string | null;
  place: GeoPoint | null;
  timezone: typeof TRIP_TIMEZONE;
  window: { fromIso: string; toIso: string } | null;
  /** The hour the pictures of the sea are for. Null is now. */
  hour: string | null;
  /** When the boat is taken to leave. Null is now. */
  departAt: string | null;
  zoneId: string | null;
  routeId: string | null;
  /** Counts the questions asked: a reply to an older one is dropped. */
  request: number;
}

/** The time an answer is for, and the hours read for it. */
export function tripTime(
  metadata: AssistantMetadata | null,
): Pick<TripContext, 'window' | 'hour' | 'departAt'> {
  const window = metadata?.trip?.window ?? metadata?.understanding?.timeWindow ?? null;
  return { window, hour: tripHour(window), departAt: tripDeparture(window)?.at ?? null };
}

const SLACK_MS = 90 * 60_000;

/** Whether what was read is for the hour that was asked about. */
export function forThatHour(wanted: string | null, got: string | null | undefined): boolean {
  if (!got) return false;
  const at = wanted === null ? Date.now() : Date.parse(wanted);
  return Math.abs(Date.parse(got) - at) <= SLACK_MS;
}

const tagOf = (locale: string): string => (locale === 'en' ? 'en-IN' : `${locale}-IN`);

/** "Sun, 20 Dec", with the hour when it matters. */
export function dayText(iso: string, locale: string, withHour = false): string {
  return new Intl.DateTimeFormat(tagOf(locale), {
    timeZone: TRIP_TIMEZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(withHour ? { hour: 'numeric', minute: '2-digit' } : {}),
  }).format(new Date(iso));
}

/**
 * The answer's judgement of the trip, brought up to date with the zone that is
 * chosen now and what is known about the way there. The same `assessTrip` the
 * answer was written from decides, so the chat, the cards and the map agree.
 */
export function currentTrip(input: {
  answered: TripAssessment | null;
  ranked: RankedPfz[];
  selectedId: string | null;
  assessment: RouteAssessment | null;
  checking: boolean;
  /** The route on screen is out of date or was read back from the phone. */
  outdated: boolean;
  /** Read back from the phone, so not checked since the app was opened. */
  saved?: boolean;
}): TripAssessment | null {
  const { answered, ranked, selectedId, assessment, checking, outdated, saved = false } = input;
  if (!answered) return null;
  const id = selectedId ?? answered.zone?.id ?? null;
  const zone = ranked.find(({ advisory }) => advisory.id === id);
  if (!zone) return answered;
  const same = answered.zone?.id === id;
  const standing = routeStanding(assessment, zone.advisory.id);
  // A way that was checked and is out of date is not one that nobody has looked at.
  const found: TripRoute =
    standing === 'not_checked' || standing === 'excluded' || !(outdated || saved)
      ? outdated && standing === 'excluded'
        ? 'not_checked'
        : standing
      : saved
        ? 'saved'
        : 'outdated';
  const route: TripRoute = checking
    ? 'checking'
    : found === 'not_checked' && same && !outdated && !saved
      ? answered.route
      : found;
  return same ? withRoute(answered, route) : withZone(answered, zone, route);
}

export const GAP_TEXT: Readonly<Record<TripGap, UiKey>> = {
  offline: 'gapOffline',
  warnings: 'gapWarnings',
  bulletin: 'gapBulletin',
  forecast: 'gapForecast',
  zone: 'gapZone',
  route: 'gapRoute',
  route_unchecked: 'gapRouteUnchecked',
  route_sea: 'gapRouteSea',
  route_outdated: 'gapRouteOutdated',
  route_saved: 'gapRouteSaved',
};

/**
 * Zones read for one place, as seen from another: the distances and the
 * nearest point were for the first, and would give the old harbour's "12 km".
 */
export const withoutDistances = (advisories: PfzAdvisory[]): PfzAdvisory[] =>
  advisories.map((advisory) => ({
    ...advisory,
    nearestPoint: null,
    distanceKm: null,
    bearingDeg: null,
  }));
