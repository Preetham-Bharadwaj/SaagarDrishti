/**
 * Honest ordering of Potential Fishing Zones for one trip.
 *
 * Things this file must never do (see CLAUDE.md honesty principle):
 *  - invent a fishing-"potential" grade. INCOIS advisories are not ranked
 *    High/Moderate; we order only by what we can truthfully say about a zone
 *    for THIS user: whether it is current, whether its sea was read, whether a
 *    warning or boundary speaks against it, and how far away it is.
 *  - say anything about how busy a zone is. A harbour-proximity "pressure"
 *    model used to sink the nearest zone and then call the winner "closest and
 *    likely quieter" — two claims nothing supported. Crowding is known only
 *    from real community reports (`compareCrowding`); without them it is
 *    unknown, and it never moves a zone up or down here.
 *
 * Every label this returns (`nearest`, `lowerWaves`, `recommended`) is a plain
 * comparison of figures the zone itself carries, so the text, the cards and the
 * map can all repeat it and agree. Shared by the API and the web app so that
 * "zone 1" means the same zone everywhere.
 */

import type { CoastalFeature, GeoPoint } from './geo';
import { DEFAULT_VESSEL_SPEED_KMH } from './constants';
import type { PfzAdvisory } from './marine';
import { PFZ_REACH_KM, pfzUsable, pfzWayKm } from './pfzValidity';

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Great-circle distance in km (same formula the API uses server-side). */
function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A point we can route to and label a zone at. */
export function representativePoint(advisory: PfzAdvisory): GeoPoint | null {
  if (advisory.nearestPoint) {
    return advisory.nearestPoint;
  }
  const vertices = advisory.lines.flat();
  if (vertices.length === 0) {
    return null;
  }
  let lat = 0;
  let lon = 0;
  for (const [vlon, vlat] of vertices) {
    lon += vlon;
    lat += vlat;
  }
  return { latitude: lat / vertices.length, longitude: lon / vertices.length };
}

/** 1 for a fresh advisory, decaying to ~0 over a week; 0 when undated. */
function freshness(advisoryDate: string | null, at: Date): number {
  if (!advisoryDate) {
    return 0;
  }
  const then = Date.parse(advisoryDate);
  if (Number.isNaN(then)) {
    return 0;
  }
  const ageDays = (at.getTime() - then) / 86_400_000;
  return Math.max(0, Math.min(1, 1 - ageDays / 7));
}

/** Poor conditions at the zone itself, when they were checked. */
function isRough(advisory: PfzAdvisory): boolean {
  const conditions = advisory.conditions;
  return (
    conditions !== undefined &&
    (conditions.level === 'high' ||
      conditions.level === 'severe' ||
      conditions.officialWarning !== null)
  );
}

/**
 * How much of the water at the zone was looked at. `full` is waves, wind and
 * the official warnings; `partial` is waves and wind with the warnings unread
 * (so the figures are real, but the zone is not cleared); `none` is anything
 * less. Not knowing is never the same as finding nothing wrong.
 */
export type ZoneReadLevel = 'full' | 'partial' | 'none';

export function zoneCheck({ conditions }: PfzAdvisory): ZoneReadLevel {
  if (!conditions || conditions.maxWaveHeightM === null || conditions.maxWindKmh === null) {
    return 'none';
  }
  return conditions.warningsChecked === true ? 'full' : 'partial';
}

/** Waves must differ by at least this much before one zone is called lower. */
const WAVE_MARGIN_M = 0.2;

export interface RankedPfz {
  advisory: PfzAdvisory;
  point: GeoPoint;
  /** In a straight line, as it is shown. */
  distanceKm: number | null;
  /** What it is ordered and compared by: around the land, when land is in the way. */
  wayKm: number | null;
  bearingDeg: number | null;
  /** How much of the sea at the zone was read. */
  check: ZoneReadLevel;
  /** 1-based position in SaagarDrishti's order. */
  rank: number;
  /** False when the advisory does not cover the trip: shown as an old one. */
  usable: boolean;
  /**
   * A place in this order, not a recommendation to go: that also needs the way
   * there and the official bulletin, and is `zoneStanding`'s to say.
   *
   * The one zone worth looking at first: current, within reach, fully
   * checked, with no warning, rough water or boundary against it, and the
   * nearest such zone. Often none is.
   */
  recommended: boolean;
  /** True only when no other current zone with a known distance is closer. */
  nearest: boolean;
  /**
   * True when waves and wind were read here and its forecast waves are lower,
   * by a clear margin, than every other zone whose waves were read.
   */
  lowerWaves: boolean;
  /** Plain-language one-liner explaining the place in the order (English). */
  why: string;
  /**
   * Which reason `why` states, so the UI can say it in the user's own
   * language. `why` stays as the English sentence, for the report export.
   */
  whyKind:
    | 'old'
    | 'far'
    | 'unchecked'
    | 'partial'
    | 'avoid'
    | 'rough'
    | 'nearest'
    | 'nearestChecked'
    | 'lowerWaves'
    | 'alternative';
}

/**
 * Where a zone falls before distance is looked at: anything that speaks
 * against a zone, or anything not known about it, puts it after every zone
 * without that problem. Lower is better.
 */
function tier(advisory: PfzAdvisory, usable: boolean, far: boolean): number {
  if (!usable) return 6;
  if (advisory.geofenceWarning) return 5;
  if (isRough(advisory)) return 4;
  if (far) return 3;
  const check = zoneCheck(advisory);
  return check === 'full' ? 0 : check === 'partial' ? 1 : 2;
}

/** Whole kilometres, and unknown after everything known. */
function byWay(a: RankedPfz, b: RankedPfz): number {
  const [left, right] = [a, b].map(({ wayKm }) =>
    Math.min(Number.MAX_SAFE_INTEGER, Math.round(wayKm ?? Infinity)),
  ) as [number, number];
  return left - right;
}

/**
 * Order advisories for THIS user. Honest inputs only: whether the advisory is
 * current, what was read at the zone, warnings and boundaries, then distance.
 * The advisory date breaks a tie between zones at the same distance.
 *
 * `harbours` is accepted for callers that still pass it; it no longer shapes
 * the order (see the file comment).
 */
export function rankPfz(
  advisories: PfzAdvisory[],
  userLocation: GeoPoint | null,
  harbours: CoastalFeature[] = [],
  now: Date = new Date(),
): RankedPfz[] {
  void harbours;
  const scored = advisories.flatMap((advisory) => {
    const point = representativePoint(advisory);
    if (!point) {
      return [];
    }
    const distanceKm =
      advisory.distanceKm ?? (userLocation ? haversineKm(userLocation, point) : null);
    const wayKm = pfzWayKm({ ...advisory, distanceKm });
    // An answer left open overnight is ranked against now, not against the day
    // it was asked; one about tomorrow is ranked against tomorrow.
    const from = Math.max(now.getTime(), Date.parse(advisory.checkedFor?.from ?? '') || 0);
    const to = Math.max(from, Date.parse(advisory.checkedFor?.to ?? '') || 0);
    const usable = pfzUsable(advisory, { from: new Date(from), to: new Date(to) });
    const far = (wayKm ?? 0) > PFZ_REACH_KM;
    const zone: RankedPfz = {
      advisory,
      point,
      distanceKm,
      wayKm,
      bearingDeg: advisory.bearingDeg,
      check: zoneCheck(advisory),
      rank: 0,
      usable,
      recommended: false,
      nearest: false,
      lowerWaves: false,
      why: '',
      whyKind: 'alternative',
    };
    return [
      {
        zone,
        tier: tier(advisory, usable, far),
        far,
        fresh: freshness(advisory.advisoryDate, now),
      },
    ];
  });

  scored.sort(
    (a, b) =>
      a.tier - b.tier ||
      // A few hundred metres is not a reason to reorder.
      byWay(a.zone, b.zone) ||
      b.fresh - a.fresh,
  );

  // Compared among current zones only: an old advisory is shown as old, and
  // being nearer than it says nothing about a trip today.
  const known = scored.flatMap(({ zone }) =>
    zone.wayKm === null || !zone.usable ? [] : [zone.wayKm],
  );
  const closest = known.length > 1 ? Math.min(...known) : null;
  const read = scored.filter(
    ({ zone }) => zone.usable && zone.check !== 'none' && zone.advisory.conditions,
  );
  const lowestWaves = (zone: RankedPfz): boolean => {
    const own = zone.advisory.conditions?.maxWaveHeightM;
    if (own == null || zone.check === 'none' || !zone.usable || read.length < 2) return false;
    return read.every(
      ({ zone: other }) =>
        other === zone ||
        (other.advisory.conditions?.maxWaveHeightM ?? -Infinity) - own >= WAVE_MARGIN_M,
    );
  };

  scored.forEach(({ zone, tier: zoneTier, far }, index) => {
    zone.rank = index + 1;
    zone.nearest =
      zone.usable &&
      closest !== null &&
      zone.wayKm !== null &&
      Number.isFinite(zone.wayKm) &&
      Math.round(zone.wayKm) === Math.round(closest);
    zone.lowerWaves = lowestWaves(zone);
    // Only the first zone can be recommended, and only when nothing at all
    // speaks against it: a zone that merely sorted first is not a pick.
    zone.recommended = index === 0 && zoneTier === 0;
    const distanceText =
      zone.distanceKm === null ? 'distance unknown' : `${zone.distanceKm.toFixed(0)} km away`;
    if (!zone.usable) {
      zone.whyKind = 'old';
      zone.why = `Not a current advisory${zone.advisory.advisoryDate ? ` (dated ${zone.advisory.advisoryDate})` : ' (no date given)'}.`;
    } else if (zone.advisory.geofenceWarning) {
      zone.whyKind = 'avoid';
      zone.why = `Avoid — ${zone.advisory.geofenceWarning}`;
    } else if (isRough(zone.advisory)) {
      zone.whyKind = 'rough';
      zone.why = `Poor conditions expected there (${distanceText}).`;
    } else if (far) {
      zone.whyKind = 'far';
      zone.why = `Out of reach for a day trip (${distanceText}).`;
    } else if (zone.check === 'none') {
      zone.whyKind = 'unchecked';
      zone.why = `The waves and wind there could not be read (${distanceText}).`;
    } else if (zone.check === 'partial') {
      zone.whyKind = 'partial';
      zone.why = `Waves and wind read, but official warnings there could not be checked (${distanceText}).`;
    } else if (zone.recommended) {
      zone.whyKind = zone.nearest || closest === null ? 'nearest' : 'nearestChecked';
      zone.why =
        zone.whyKind === 'nearest'
          ? `Nearest current zone (${distanceText}). Waves and wind there were read.`
          : `Nearest zone with nothing found against it at the zone itself (${distanceText}).`;
    } else if (zone.lowerWaves) {
      zone.whyKind = 'lowerWaves';
      zone.why = `Lower forecast waves than the other zones (${distanceText}).`;
    } else {
      zone.whyKind = 'alternative';
      zone.why = `Alternative zone (${distanceText}).`;
    }
  });

  return scored.map(({ zone }) => zone);
}

/**
 * Travel time for a zone at a boat speed, there and back, before any fishing.
 * The speed is the user's own when they gave one, otherwise the platform's
 * stated assumption, and `assumed` says which. Never a fuel or range verdict:
 * SaagarDrishti does not know the boat.
 */
export function tripHours(
  distanceKm: number | null,
  speedKmh?: number | null,
): { outHours: number; roundTripHours: number; speedKmh: number; assumed: boolean } | null {
  if (distanceKm === null || !Number.isFinite(distanceKm) || distanceKm <= 0) return null;
  const assumed = !speedKmh || speedKmh <= 0;
  const speed = assumed ? DEFAULT_VESSEL_SPEED_KMH : (speedKmh as number);
  const outHours = distanceKm / speed;
  return { outHours, roundTripHours: outHours * 2, speedKmh: speed, assumed };
}
