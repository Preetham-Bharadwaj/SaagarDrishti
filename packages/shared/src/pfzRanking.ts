/**
 * Honest ordering of Potential Fishing Zones for one trip.
 *
 * Things this file must never do (the honesty principle: no invented marine data):
 *  - invent a fishing-"potential" grade. INCOIS advisories are not ranked
 *    High/Moderate; we order only by what we can truthfully say about a zone
 *    for THIS user: whether it is current, whether its sea was read, whether a
 *    warning or boundary speaks against it, and how far away it is.
 *  - guess how busy a zone is. A harbour-proximity "pressure" model used to
 *    sink the nearest zone and then call the winner "closest and likely
 *    quieter" — two claims nothing supported. Boats are known only from
 *    positions fishermen share (`compareZoneActivity`); without them nothing
 *    moves. With them, they decide last: between zones that stand alike on
 *    safety, on the sea and on distance, never against any of those.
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
import { greatCircleKm } from './safety';
import { ZONE_ACTIVITY, type ActivityLevel } from './zoneActivity';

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
   * nearest such zone, or one about as near with fewer boats. Often none is.
   */
  recommended: boolean;
  /** True only when no other current zone with a known distance is closer. */
  nearest: boolean;
  /**
   * True when waves and wind were read here and its forecast waves are lower,
   * by a clear margin, than every other zone whose waves were read.
   */
  lowerWaves: boolean;
  /**
   * Clearly fewer boats are shared near it than near another listed zone. False for a
   * zone with a danger against it: being less busy is nothing in its favour.
   */
  fewerBoats: boolean;
  /** Whole km farther than the nearest current zone; null when not known, or none. */
  extraKm: number | null;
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
    | 'fewerBoats'
    | 'fewerBoatsWaves'
    | 'alternative';
}

/** What the fisherman asked the order to go by. Safety comes before each of them. */
export type ZonePreference = 'overall' | 'nearest' | 'fewer_boats' | 'lower_waves';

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

interface Scored {
  zone: RankedPfz;
  tier: number;
  far: boolean;
  fresh: number;
}

const SEA_ORDER = ['low', 'moderate', 'high', 'severe'];
const LEVEL_ORDER: Readonly<Partial<Record<ActivityLevel, number>>> = {
  lower: 0,
  similar: 1,
  higher: 2,
};

/** The sea at `zone` is read, and no worse than at `than`. */
function seaAsGood(zone: RankedPfz, than: RankedPfz): boolean {
  const [own, other] = [zone.advisory.conditions, than.advisory.conditions];
  if (own?.maxWaveHeightM == null || other?.maxWaveHeightM == null) return false;
  return (
    SEA_ORDER.indexOf(own.level) <= SEA_ORDER.indexOf(other.level) &&
    own.maxWaveHeightM - other.maxWaveHeightM < WAVE_MARGIN_M
  );
}

/**
 * Lets shared boat positions settle the order among zones that are otherwise alike:
 * the same standing on safety, about as near as the first of them, and a sea no worse.
 * Zones whose boats are not known keep their places. Zones are grouped from the
 * nearest outwards and sorted by a class, never two by two, so the order given in
 * cannot change the order that comes out.
 */
function settleByBoats(sorted: Scored[]): Scored[] {
  const out = [...sorted];
  for (let start = 0; start < sorted.length;) {
    const first = sorted[start] as Scored;
    const near = (entry: Scored): boolean =>
      entry.tier === first.tier &&
      entry.zone.wayKm !== null &&
      first.zone.wayKm !== null &&
      entry.zone.wayKm - first.zone.wayKm <= ZONE_ACTIVITY.similarWayKm;
    let end = start + 1;
    while (end < sorted.length && near(sorted[end] as Scored)) end += 1;
    const places: number[] = [];
    for (let at = start; at < end; at += 1) {
      const { zone, tier: standing } = sorted[at] as Scored;
      const known = LEVEL_ORDER[zone.advisory.activity?.level ?? 'insufficient'] !== undefined;
      if (standing <= 1 && known && seaAsGood(zone, first.zone)) places.push(at);
    }
    const level = (at: number): number =>
      LEVEL_ORDER[(sorted[at] as Scored).zone.advisory.activity?.level ?? 'similar'] ?? 1;
    [...places]
      .sort((a, b) => level(a) - level(b) || a - b)
      .forEach((from, index) => {
        out[places[index] as number] = sorted[from] as Scored;
      });
    start = end;
  }
  return out;
}

/** Brings the zones with what was asked for to the front of those that stand alike. */
function bringForward(sorted: Scored[], wanted: (zone: RankedPfz) => boolean): Scored[] {
  return [...new Set(sorted.map(({ tier: standing }) => standing))].flatMap((standing) => {
    const alike = sorted.filter((entry) => entry.tier === standing);
    const chosen = alike.filter(({ zone }) => standing < 4 && wanted(zone));
    return [...chosen, ...alike.filter((entry) => !chosen.includes(entry))];
  });
}

/**
 * Order advisories for THIS user. Honest inputs only, in this order:
 *  1. whether the advisory is current, what speaks against the zone, and how much of
 *     the sea there was read (`tier`);
 *  2. how far it is, by sea where land is in the way;
 *  3. between zones alike in both, where fewer boats are shared (`settleByBoats`).
 * The advisory date breaks a tie between zones at the same distance.
 *
 * `prefer` puts what was asked for in front of 2 and 3, never of 1. Zones that carry
 * the number they were shown under (`shownAs`) keep that order while they stand alike.
 *
 * `harbours` is accepted for callers that still pass it; it no longer shapes
 * the order (see the file comment).
 */
export function rankPfz(
  advisories: PfzAdvisory[],
  userLocation: GeoPoint | null,
  harbours: CoastalFeature[] = [],
  now: Date = new Date(),
  prefer: ZonePreference = 'overall',
): RankedPfz[] {
  void harbours;
  let scored: Scored[] = advisories.flatMap((advisory) => {
    const point = representativePoint(advisory);
    if (!point) {
      return [];
    }
    const distanceKm =
      advisory.distanceKm ?? (userLocation ? greatCircleKm(userLocation, point) : null);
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
      fewerBoats: false,
      extraKm: null,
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
      b.fresh - a.fresh ||
      (a.zone.wayKm ?? 0) - (b.zone.wayKm ?? 0) ||
      // The same order whatever order they came in.
      (a.zone.advisory.id < b.zone.advisory.id ? -1 : 1),
  );

  // Compared among current zones only: an old advisory is shown as old, and
  // being nearer than it says nothing about a trip today.
  const known = scored.flatMap(({ zone }) =>
    zone.wayKm === null || !zone.usable ? [] : [zone.wayKm],
  );
  const closest = known.length > 1 ? Math.min(...known) : null;
  const tierOf = new Map(scored.map((entry) => [entry.zone, entry.tier]));
  const read = scored.filter(
    ({ zone }) => zone.usable && zone.check !== 'none' && zone.advisory.conditions,
  );
  // First by number, wish or waves, but not the nearest that passed: it must not say so.
  const nearerClean = (zone: RankedPfz): boolean =>
    scored.some(
      (other) => other.tier === 0 && (other.zone.wayKm ?? Infinity) < (zone.wayKm ?? Infinity),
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

  for (const { zone, tier: zoneTier } of scored) {
    zone.lowerWaves = lowestWaves(zone);
    zone.fewerBoats = zoneTier < 4 && zone.advisory.activity?.level === 'lower';
  }
  if (scored.some(({ zone }) => zone.advisory.shownAs !== undefined)) {
    const place = ({ zone }: Scored): number => zone.advisory.shownAs ?? Number.MAX_SAFE_INTEGER;
    scored = [...scored].sort((a, b) => a.tier - b.tier || place(a) - place(b));
  } else if (prefer === 'overall') {
    scored = settleByBoats(scored);
  } else if (prefer === 'lower_waves') {
    scored = bringForward(scored, (zone) => zone.lowerWaves);
  } else if (prefer === 'fewer_boats') {
    const first = (zone: RankedPfz): RankedPfz =>
      scored.find((entry) => entry.tier === tierOf.get(zone))?.zone ?? zone;
    scored = bringForward(scored, (zone) => zone.fewerBoats && seaAsGood(zone, first(zone)));
  }

  scored.forEach(({ zone, tier: zoneTier, far }, index) => {
    zone.rank = index + 1;
    zone.nearest =
      zone.usable &&
      closest !== null &&
      zone.wayKm !== null &&
      Number.isFinite(zone.wayKm) &&
      Math.round(zone.wayKm) === Math.round(closest);
    const extra =
      zone.usable && closest !== null && zone.wayKm !== null
        ? Math.round(zone.wayKm) - Math.round(closest)
        : 0;
    zone.extraKm = extra > 0 ? extra : null;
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
    } else if (zone.fewerBoats && zone.extraKm !== null && index === 0) {
      zone.whyKind = zone.lowerWaves ? 'fewerBoatsWaves' : 'fewerBoats';
      zone.why = `${zone.extraKm} km farther than the nearest zone, with ${zone.lowerWaves ? 'lower waves and ' : ''}fewer boats reported (${distanceText}). Only boats using SaagarDrishti are counted.`;
    } else if (zone.recommended && !nearerClean(zone)) {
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
