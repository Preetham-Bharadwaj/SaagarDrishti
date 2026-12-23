import {
  bearsOnTrip,
  pfzUsable,
  ROUTE_RULES,
  type AlertFeedReport,
  type CoastalFeature,
  type GeoPoint,
  type MarineAlert,
  type PfzAdvisory,
  type RouteAssessment,
} from '@saagardrishti/shared';

import { loadAuthToken, type ForecastResult, type ZoneGeometry } from './api';

/**
 * One fishing trip kept on this phone, because the user asked for it, to be read
 * without internet. Never sent anywhere.
 *
 * It holds what was read and when, and no judgement of ours: "recommended" is about the
 * moment it was said, and is worked out again or not at all. What an issuer said about
 * how long something holds is kept as it was; saving it does not make it newer.
 *
 * localStorage is enough: one trip takes some tens of kilobytes. IndexedDB would add a
 * second place to clear on sign-out for nothing.
 */
export const TRIP_KEY = 'saagardrishti.trip';
/** The route planner's own keys, cleared with the trip when somebody signs out. */
export const ROUTE_KEY = 'saagardrishti.route';
export const HOME_KEY = 'saagardrishti.home';
const VERSION = 1;
const HOUR_MS = 3_600_000;
/** Forecast kept, from the hour of saving: as long as the trip itself is shown. */
const FORECAST_HOURS = 30;
/** Boundary lines are kept this far around the trip, in degrees (about 55 km). */
const AROUND_DEG = 0.5;
/** An outline with more points than this is kept only where it is near the trip. */
const WHOLE_OUTLINE_POINTS = 400;

/** What the route planner needs to show a route again. */
export interface HeldRoute {
  assessment: RouteAssessment;
  chosenId: string | null;
}

export interface SavedHour {
  time: string;
  waveM: number | null;
  windKmh: number | null;
  gustKmh: number | null;
}

export interface OfflineTrip<Held extends HeldRoute = HeldRoute> {
  v: typeof VERSION;
  /** Whose it is: an account, or this browser with nobody signed in. */
  owner: string;
  savedAt: string;
  held: Held;
  harbour: CoastalFeature | null;
  zone: PfzAdvisory | null;
  /** At the place headed for. Null when it could not be read. */
  forecast: { readAt: string; at: GeoPoint; hours: SavedHour[] } | null;
  warnings: {
    /** What the feed said about itself when this was saved. */
    status: AlertFeedReport['status'];
    checkedAt: string | null;
    list: MarineAlert[];
  };
  boundaries: ZoneGeometry[];
  sources: Array<{ name: string; url: string | null; readAt: string | null }>;
}

/** The account signed in on this phone, or the browser itself. Works with no network. */
export function tripOwner(): string {
  const token = loadAuthToken();
  if (!token) return 'guest';
  try {
    const body = (token.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/');
    const { sub } = JSON.parse(atob(body)) as { sub?: unknown };
    return typeof sub === 'string' && sub ? sub : 'unknown';
  } catch {
    // Somebody is signed in and we cannot tell who: never the same as nobody.
    return 'unknown';
  }
}

/** How long a trip is kept: the rule every saved route follows, from when it was checked. */
export const tripGoneAt = (trip: OfflineTrip): number =>
  Date.parse(trip.held.assessment.assessedAt) + ROUTE_RULES.savedMaxAgeMs;

type Line = number[][];
interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}

function boxAround(points: Line): Box {
  const lons = points.map(([lon]) => lon as number);
  const lats = points.map(([, lat]) => lat as number);
  return {
    west: Math.min(...lons) - AROUND_DEG,
    south: Math.min(...lats) - AROUND_DEG,
    east: Math.max(...lons) + AROUND_DEG,
    north: Math.max(...lats) + AROUND_DEG,
  };
}

/** The parts of a line near the trip, with its own points and nothing in between made up. */
function near(line: Line, box: Box): Line[] {
  const parts: Line[] = [];
  let part: Line = [];
  for (let index = 1; index < line.length; index += 1) {
    const [ax, ay] = line[index - 1] as [number, number];
    const [bx, by] = line[index] as [number, number];
    const crosses =
      Math.max(ax, bx) >= box.west &&
      Math.min(ax, bx) <= box.east &&
      Math.max(ay, by) >= box.south &&
      Math.min(ay, by) <= box.north;
    if (crosses) {
      if (part.length === 0) part.push([ax, ay]);
      part.push([bx, by]);
    } else if (part.length > 0) {
      parts.push(part);
      part = [];
    }
  }
  if (part.length > 0) parts.push(part);
  return parts;
}

/** Boundary data around the trip. A long outline becomes the pieces of its edge near here. */
export function boundariesNear(zones: ZoneGeometry[], points: Line): ZoneGeometry[] {
  if (points.length === 0) return [];
  const box = boxAround(points);
  return zones.flatMap((zone) => {
    const paths = zone.paths.flatMap((path) => near(path, box));
    const size = zone.rings.reduce((sum, ring) => sum + ring.length, 0);
    const edges = zone.rings.flatMap((ring) => near(ring, box));
    if (paths.length === 0 && edges.length === 0) return [];
    return size <= WHOLE_OUTLINE_POINTS
      ? [{ ...zone, paths }]
      : [{ ...zone, rings: [], paths: [...paths, ...edges] }];
  });
}

/** What fishermen share stays with them: counts and reports are never kept. */
function withoutCommunity(zone: PfzAdvisory): PfzAdvisory {
  const { activity, conditions, shownAs, ...rest } = zone;
  void activity;
  // Read for one answer and worded in English: the saved forecast says it with its time.
  void conditions;
  void shownAs;
  return rest;
}

function hoursOf({ marine, weather }: ForecastResult, now: number): SavedHour[] {
  const byTime = new Map<string, SavedHour>();
  const at = (time: string): SavedHour => {
    const hour = byTime.get(time) ?? { time, waveM: null, windKmh: null, gustKmh: null };
    byTime.set(time, hour);
    return hour;
  };
  for (const hour of marine?.hours ?? []) at(hour.time).waveM = hour.waveHeightM;
  for (const hour of weather?.hours ?? []) {
    at(hour.time).windKmh = hour.windSpeedKmh;
    at(hour.time).gustKmh = hour.windGustKmh;
  }
  return [...byTime.values()]
    .filter(({ time }) => {
      const ms = Date.parse(time);
      return ms > now - HOUR_MS && ms <= now + FORECAST_HOURS * HOUR_MS;
    })
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
}

export function packTrip<Held extends HeldRoute>(input: {
  held: Held;
  harbour: CoastalFeature | null;
  zone: PfzAdvisory | null;
  forecast: ForecastResult | null;
  alerts: MarineAlert[];
  feed: Pick<AlertFeedReport, 'status' | 'checkedAt'>;
  zones: ZoneGeometry[];
  now?: number;
}): OfflineTrip<Held> {
  const { held, harbour, zone, forecast, alerts, feed, zones, now = Date.now() } = input;
  const { assessment } = held;
  const chosen = assessment.options.find(({ id }) => id === held.chosenId);
  const option = chosen && {
    ...chosen,
    // A fisherman's report on the way is theirs, and says nothing of tomorrow.
    warnings: chosen.warnings.filter(({ hazardClass }) => hazardClass !== 'community'),
  };
  const path: Line = [...(option?.plan?.path ?? []), ...(zone?.lines.flat() ?? [])];
  const savedAt = new Date(now).toISOString();
  const checkedBy = assessment.sources.filter(({ role }) => role !== 'community');
  return {
    v: VERSION,
    owner: tripOwner(),
    savedAt,
    held: {
      ...held,
      assessment: {
        ...assessment,
        options: option ? [option] : [],
        sources: checkedBy,
      },
    },
    harbour,
    zone: zone && withoutCommunity(zone),
    forecast:
      forecast && option
        ? {
            readAt:
              forecast.sources
                .flatMap(({ retrievedAt }) => (retrievedAt ? [retrievedAt] : []))
                .sort()[0] ?? savedAt,
            at: option.destination.point,
            hours: hoursOf(forecast, now),
          }
        : null,
    warnings: {
      status: feed.status,
      checkedAt: feed.checkedAt,
      // Shapes are for the map of the day; the words are what is read at sea.
      list: alerts.filter(bearsOnTrip).map(({ polygons, ...alert }) => {
        void polygons;
        return { ...alert, polygon: null };
      }),
    },
    boundaries: boundariesNear(zones, path),
    sources: [
      ...(zone
        ? [{ name: 'INCOIS', url: 'https://incois.gov.in', readAt: zone.advisoryDate }]
        : []),
      ...[...(forecast?.sources ?? []), ...checkedBy].map(({ name, url, retrievedAt }) => ({
        name,
        url,
        readAt: retrievedAt,
      })),
    ].filter(({ name }, index, all) => all.findIndex((other) => other.name === name) === index),
  };
}

/** False when the phone would not keep it: it is full, or the browser keeps nothing. */
export function storeTrip(trip: OfflineTrip): boolean {
  for (const version of [trip, { ...trip, boundaries: [] }]) {
    try {
      window.localStorage.setItem(TRIP_KEY, JSON.stringify(version));
      return true;
    } catch {
      // Too big for what is left: once more without the boundary lines.
    }
  }
  return false;
}

/** The trip kept for whoever is using this phone now. One past its time is deleted. */
export function readTrip<Held extends HeldRoute>(now = Date.now()): OfflineTrip<Held> | null {
  try {
    const trip = JSON.parse(
      window.localStorage.getItem(TRIP_KEY) ?? 'null',
    ) as OfflineTrip<Held> | null;
    if (!trip) return null;
    const whole =
      trip.v === VERSION &&
      Array.isArray(trip.held?.assessment?.options) &&
      Array.isArray(trip.warnings?.list) &&
      Array.isArray(trip.boundaries);
    if (!whole || !(now < tripGoneAt(trip))) {
      window.localStorage.removeItem(TRIP_KEY);
      return null;
    }
    // Somebody else's stays theirs: not shown, and not deleted either.
    return trip.owner === tripOwner() ? trip : null;
  } catch {
    return null;
  }
}

export function removeTrip(): void {
  try {
    window.localStorage.removeItem(TRIP_KEY);
  } catch {
    // Nothing can have been kept where nothing can be read.
  }
}

/** Signing out takes the trips of that account off the phone. */
export function forgetTrips(): void {
  if (readTrip()) removeTrip();
  for (const key of [ROUTE_KEY, HOME_KEY]) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      return;
    }
  }
}

/** Whether INCOIS's zone may still be gone by. When it was downloaded does not matter. */
export const zoneStillCurrent = (zone: PfzAdvisory, now = new Date()): boolean =>
  pfzUsable(zone, { from: now });

/** The hours of the saved forecast that are still ahead. */
export const hoursAhead = (trip: OfflineTrip, now = Date.now()): SavedHour[] =>
  (trip.forecast?.hours ?? []).filter(({ time }) => Date.parse(time) > now - HOUR_MS);

/** No longer in force, by the issuer's own end. One that gives none stays. */
export const warningEnded = (alert: Pick<MarineAlert, 'expiresAt'>, now = Date.now()): boolean =>
  Date.parse(alert.expiresAt ?? '') < now;
