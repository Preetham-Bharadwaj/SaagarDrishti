/**
 * Honest ranking of Potential Fishing Zones, plus a clearly-labelled
 * **modelled** crowding estimate.
 *
 * Two things this file must never do (see CLAUDE.md honesty principle):
 *  - invent a fishing-"potential" grade. INCOIS advisories are not ranked
 *    High/Moderate; we rank only by what we can truthfully compute about how
 *    reachable a zone is for THIS user.
 *  - present the pressure estimate as a real vessel count. It is a proxy model
 *    (Zone Pressure Index) derived from harbour proximity, and the UI labels it
 *    as an estimate.
 *
 * The output shape is deliberately source-agnostic: if a real presence feed is
 * added later, only `pressureScore` needs to change, not the UI contract.
 *
 * Shared by the API and the web app so that "zone 1" means the same zone in the
 * answer text, on the cards and on the map.
 */

import type { CoastalFeature, GeoPoint } from './geo';
import type { PfzAdvisory } from './marine';
import { PFZ_REACH_KM, pfzUsable } from './pfzValidity';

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

export type PressureLevel = 'low' | 'medium' | 'high';

export interface ZonePressure {
  level: PressureLevel;
  /** Raw proxy score (weighted nearby harbours). Not a boat count. */
  score: number;
  /** Short human label, e.g. "Busy — estimated". */
  label: string;
}

/** Harbours within this range are assumed to feed boats into a zone. */
const PRESSURE_RADIUS_KM = 140;
/** Landing centres launch fewer / smaller boats than harbours and ports. */
const KIND_WEIGHT: Record<string, number> = {
  major_port: 1,
  fishing_harbour: 1,
  landing_centre: 0.5,
};

/**
 * Zone Pressure Index — a MODEL, not a measurement.
 *
 * Proxy: the more (and closer) fishing harbours feed a zone, the more boats are
 * likely to work it. Returns a 0..~N score bucketed into low/medium/high.
 */
export function pressureFor(point: GeoPoint, harbours: CoastalFeature[]): ZonePressure {
  let score = 0;
  for (const harbour of harbours) {
    const [lon, lat] = harbour.geometry.coordinates;
    const distance = haversineKm(point, { latitude: lat, longitude: lon });
    if (distance > PRESSURE_RADIUS_KM) {
      continue;
    }
    const proximity = 1 - distance / PRESSURE_RADIUS_KM; // 0..1, closer = higher
    score += proximity * (KIND_WEIGHT[harbour.properties.kind] ?? 0.75);
  }

  const level: PressureLevel = score >= 2.4 ? 'high' : score >= 1.1 ? 'medium' : 'low';
  // English, for a non-localised caller and for the exported report. The UI
  // renders `level` through its own translation table instead.
  const label =
    level === 'high'
      ? 'Likely busy — estimated'
      : level === 'medium'
        ? 'Moderate traffic — estimated'
        : 'Quieter — estimated';
  return { level, score: Math.round(score * 100) / 100, label };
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

/** Closer zones score higher; falls off to 0 at a day boat's reach. */
function proximityScore(distanceKm: number | null): number {
  if (distanceKm === null) {
    return 0.3;
  }
  return Math.max(0, 1 - distanceKm / PFZ_REACH_KM);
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
 * Whether the water at the zone was looked at: waves, wind and official
 * warnings. Not knowing is not the same as finding nothing wrong.
 */
function isChecked({ conditions }: PfzAdvisory): boolean {
  return (
    conditions !== undefined &&
    conditions.maxWaveHeightM !== null &&
    conditions.maxWindKmh !== null &&
    conditions.warningsChecked === true
  );
}

export interface RankedPfz {
  advisory: PfzAdvisory;
  point: GeoPoint;
  distanceKm: number | null;
  bearingDeg: number | null;
  pressure: ZonePressure;
  /** Honest "reachable for you" score: proximity + freshness. 0..1. */
  accessScore: number;
  /** accessScore with a crowd penalty, used to pick the balanced recommendation. */
  overallScore: number;
  /** 1-based position after sorting by overallScore. */
  rank: number;
  /** False when the advisory does not cover the trip: shown as an old one. */
  usable: boolean;
  /** The single balanced pick: good access AND not the most crowded. */
  recommended: boolean;
  /** Plain-language one-liner explaining the rank. */
  why: string;
  /**
   * Which reason `why` states, so the UI can say it in the user's own
   * language. `why` stays as the English sentence, for the report export.
   */
  whyKind:
    | 'old'
    | 'far'
    | 'unchecked'
    | 'avoid'
    | 'rough'
    | 'closestQuiet'
    | 'bestBalance'
    | 'quieterAlt'
    | 'alternative';
}

/**
 * Rank advisories for THIS user. Honest inputs only: distance, freshness, and
 * the modelled pressure (as a tie-shaping penalty, never as fabricated catch).
 */
export function rankPfz(
  advisories: PfzAdvisory[],
  userLocation: GeoPoint | null,
  harbours: CoastalFeature[],
  now: Date = new Date(),
): RankedPfz[] {
  const scored = advisories.flatMap((advisory): RankedPfz[] => {
    const point = representativePoint(advisory);
    if (!point) {
      return [];
    }
    const distanceKm =
      advisory.distanceKm ?? (userLocation ? haversineKm(userLocation, point) : null);
    const pressure = pressureFor(point, harbours);
    const accessScore =
      0.75 * proximityScore(distanceKm) + 0.25 * freshness(advisory.advisoryDate, now);
    const pressurePenalty = Math.min(1, pressure.score / 3) * 0.4;
    // A zone geofenced as restricted/near a boundary is never the recommended
    // pick, however close or quiet it looks — sinks it below every zone that
    // carries no such warning, without hiding it (the user may still want to
    // see and tap it).
    // Rough water forecast AT the zone, or an official warning over it, sinks it
    // the same way: proximity must not outrank danger.
    const rough = isRough(advisory);
    const avoidPenalty =
      (advisory.geofenceWarning ? 10 : 0) + (rough ? 5 : 0) + (isChecked(advisory) ? 0 : 1);
    // An answer left open overnight is ranked against now, not against the day
    // it was asked; one about tomorrow is ranked against tomorrow.
    const from = Math.max(now.getTime(), Date.parse(advisory.checkedFor?.from ?? '') || 0);
    const to = Math.max(from, Date.parse(advisory.checkedFor?.to ?? '') || 0);
    const usable = pfzUsable(advisory, { from: new Date(from), to: new Date(to) });
    const overallScore = accessScore - pressurePenalty - avoidPenalty - (usable ? 0 : 20);

    return [
      {
        advisory,
        point,
        distanceKm,
        bearingDeg: advisory.bearingDeg,
        pressure,
        accessScore,
        overallScore,
        rank: 0,
        usable,
        recommended: false,
        why: '',
        whyKind: 'alternative',
      },
    ];
  });

  scored.sort((a, b) => b.overallScore - a.overallScore);

  scored.forEach((zone, index) => {
    zone.rank = index + 1;
    // Never recommend a zone carrying a real geofence warning, no matter
    // where it lands after the score penalty above.
    const far = (zone.distanceKm ?? 0) > PFZ_REACH_KM;
    zone.recommended =
      index === 0 &&
      zone.usable &&
      !far &&
      !zone.advisory.geofenceWarning &&
      !isRough(zone.advisory) &&
      isChecked(zone.advisory);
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
    } else if (!isChecked(zone.advisory)) {
      zone.whyKind = 'unchecked';
      zone.why = `The sea and warnings there have not been checked (${distanceText}).`;
    } else if (zone.recommended) {
      zone.whyKind = zone.pressure.level === 'low' ? 'closestQuiet' : 'bestBalance';
      zone.why =
        zone.pressure.level === 'low'
          ? `Closest to reach (${distanceText}) and likely quieter.`
          : `Best balance of reach (${distanceText}) and conditions.`;
    } else {
      zone.whyKind = zone.pressure.level === 'low' ? 'quieterAlt' : 'alternative';
      zone.why =
        zone.pressure.level === 'low'
          ? `Quieter alternative — spread the effort (${distanceText}).`
          : `Alternative zone (${distanceText}).`;
    }
  });

  return scored;
}
