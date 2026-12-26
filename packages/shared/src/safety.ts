import type { AlertSeverity } from './alerts';
import type { GeoPoint, Position } from './geo';
import type { BoundaryMovement, DataClass } from './geofence';
import type { ZoneKind } from './risk';

/**
 * Safety monitoring: the contract between the phone that watches its own GPS
 * and the API that checks that position against warnings, forecasts and
 * boundaries. Everything here is deterministic; no language model decides
 * whether an alert exists, how serious it is, or when it ends.
 *
 * The pure functions live in this package so the browser and the tests use
 * the same ones.
 */

// --- Rules ------------------------------------------------------------------

/**
 * DEMONSTRATION HEURISTICS, not marine safety limits and not legal buffers.
 * They decide when this platform speaks up. The authority on whether to sail
 * is IMD, INCOIS and the harbour.
 */
export const SAFETY_RULES = {
  /** A fix older than this is not "where the boat is now". */
  positionMaxAgeMs: 5 * 60_000,
  /** The phone re-measures a fix this old before using it. */
  positionRefreshMs: 60_000,
  /** Worse than this is said to the user; boundaries become uncertain. */
  poorAccuracyM: 1_000,
  /** Worse than this is a cell tower, not a GPS: no boundary check at all. */
  unusableAccuracyM: 10_000,
  /** Never check more often than this, however fast the boat moves. */
  minCheckGapMs: 15_000,
  /** Moving this far always earns a new check. */
  recheckMoveKm: 1,
  /** Longest wait between retries when the network keeps failing. */
  maxBackoffMs: 180_000,
  /** A check older than this no longer describes the situation. */
  checkStaleMs: 5 * 60_000,
  /** Swell height at which moderate / severe / extreme begins, metres. */
  swellThresholdsM: [1.5, 2.5, 4],
  /** Swell this far apart breaks harder at harbour mouths: one step worse. */
  longSwellPeriodS: 12,
  /** Visibility below which moderate / severe begins, metres. */
  visibilityThresholdsM: [4_000, 1_000],
  /** Distance to a cyclone's nearest track point: extreme / severe / moderate, km. */
  cycloneRingsKm: [300, 600, 1_000],
  /** User-reported hazards are considered within this distance, km. */
  communityRadiusKm: 10,
  /** A wave change smaller than this over the next hours is "steady", metres. */
  waveTrendM: 0.3,
} as const;

// --- Alerts -----------------------------------------------------------------

/** Who is speaking. Never merged: a forecast must not read as an official warning. */
export type SafetyHazardClass =
  | 'official_warning'
  /** GDACS (UN/EU): a monitoring feed, not the Indian authority. */
  | 'cyclone_feed'
  | 'forecast'
  | 'boundary'
  | 'community'
  | 'route';

export const SAFETY_ALERT_CODES = [
  'official_warning',
  'cyclone_near',
  'waves_high',
  'swell_high',
  'wind_high',
  'thunderstorm',
  'visibility_low',
  'zone_inside',
  'zone_near',
  'zone_approaching',
  'zone_uncertain',
  'zone_outside',
  'zone_leaving',
  /** Seen to go over a mapped line. Always "may have". */
  'boundary_crossing',
  /** No boundary was ever agreed in this water. */
  'boundary_unresolved',
  'entry_prohibited',
  'fishing_prohibited',
  'community_hazard',
  'route_restricted',
] as const;
export type SafetyAlertCode = (typeof SAFETY_ALERT_CODES)[number];

export const SAFETY_ACTION_CODES = [
  'follow_issuer',
  'check_bulletin',
  'turn_away',
  'confirm_position',
  'confirm_rules',
  'keep_lookout',
  'replan_route',
] as const;
export type SafetyActionCode = (typeof SAFETY_ACTION_CODES)[number];

/**
 * `expired` ran past its own validity; `resolved` was checked again and no
 * longer applies. `acknowledged` is still an active hazard: it only means the
 * user has seen it.
 */
export type SafetyAlertStatus =
  'new' | 'active' | 'updated' | 'acknowledged' | 'expired' | 'resolved';

export interface SafetyEvidence {
  label: string;
  value: string;
  sourceId: string;
  retrievedAt: string | null;
}

export interface SafetyAlert {
  /** Stable for one hazard, so a repeat check updates rather than repeats it. */
  id: string;
  code: SafetyAlertCode;
  hazardClass: SafetyHazardClass;
  severity: AlertSeverity;
  /** English. Other languages are rendered from `code` and `params`. */
  title: string;
  description: string;
  /** Values for the templates in `safetyAlertText.ts`. Times are ISO. */
  params: Record<string, string | number>;
  location: {
    label: string | null;
    point: GeoPoint | null;
    /** `region_text`: the issuer named areas but gave no shape, so none is drawn. */
    coverage: 'point' | 'area' | 'region_text' | 'unknown';
  };
  distanceKm: number | null;
  source: { id: string; name: string; url: string | null; official: boolean };
  publishedAt: string | null;
  validFrom: string | null;
  validTo: string | null;
  lastCheckedAt: string;
  /** False when its source could not be read in the last check. */
  verified: boolean;
  evidence: SafetyEvidence[];
  action: SafetyActionCode;
  status: SafetyAlertStatus;
  /** Goes up each time the user should be told again, and only then. */
  revision: number;
  firstSeenAt: string;
  acknowledgedAt: string | null;
}

// --- A check ----------------------------------------------------------------

export interface SafetyCheckRequest {
  /** From an earlier check. Omitted on the first one. */
  monitorId?: string;
  position: GeoPoint;
  /** `manual` is a harbour the user picked: never treated as the boat's position. */
  source: 'gps' | 'manual';
  accuracyM?: number;
  /** ISO time of the fix. Required for `gps`. */
  locatedAt?: string;
  headingDeg?: number;
  speedKmh?: number;
  mode?: 'shore' | 'sea';
  /** How far ahead to read the forecast. */
  forecastHours?: number;
  /** The fishing zone the user has open. */
  destination?: GeoPoint;
  /** The route on the map, to check against restricted areas. */
  route?: Position[];
  /**
   * The last few fixes, oldest first, so that going over a line can be told
   * from a GPS that jumps. Used for this one check and never stored.
   */
  track?: TrackFix[];
}

export interface TrackFix extends GeoPoint {
  accuracyM: number;
  at: string;
}

/** Fixes a phone keeps in memory for the next check. */
export const TRACK_FIXES = 6;

export const SAFETY_LIMITATION_CODES = [
  'warnings_unverified',
  'warnings_partial',
  'cyclone_unverified',
  'forecast_missing',
  'position_stale',
  'position_inaccurate',
  'position_manual',
  'zones_unavailable',
  'boundary_not_loaded',
  'zones_approximate',
  'boundary_unresolved',
  'boundary_out_of_date',
  'position_jump',
  'no_lightning_feed',
  'community_unavailable',
] as const;
export type SafetyLimitationCode = (typeof SAFETY_LIMITATION_CODES)[number];

export interface SafetySourceStatus {
  id: string;
  name: string;
  url: string | null;
  role: 'official_warnings' | 'cyclones' | 'forecast' | 'boundaries' | 'community';
  /** `partial`: read just now, but not everything in it could be. */
  status: 'checked' | 'partial' | 'cached' | 'unavailable';
  retrievedAt: string | null;
  ageSeconds: number | null;
}

export interface GeofenceFinding {
  zoneId: string;
  name: string;
  kind: ZoneKind;
  inside: boolean;
  distanceKm: number;
  /** GPS error is larger than the distance: which side is not known. */
  uncertain: boolean;
  approaching: boolean;
  etaMinutes: number | null;
  nearestPoint: GeoPoint | null;
  provenance: ZoneProvenance;
  movement?: BoundaryMovement;
  /** A line only. Never a statement about where the boat is in law. */
  possibleCrossing?: boolean;
  dataClass?: DataClass;
  neighbour?: string;
}

/** Where a boundary came from. Null means the dataset did not say. */
export interface ZoneProvenance {
  official: boolean;
  authority: string | null;
  source: string | null;
  version: string | null;
  updatedAt: string | null;
  restrictions: string | null;
  usageNote: string | null;
}

export type WaveTrend = 'rising' | 'falling' | 'steady' | 'unknown';

/** Modelled conditions for one grid point. Never an official warning. */
export interface SafetyForecast {
  fromIso: string;
  toIso: string;
  waves: {
    nowM: number | null;
    maxM: number | null;
    maxAt: string | null;
    trend: WaveTrend;
  };
  swell: { maxM: number | null; periodS: number | null; maxAt: string | null };
  wind: { maxKmh: number | null; gustKmh: number | null; maxAt: string | null };
  /** Who gave the wind. Absent: Open-Meteo, the first choice. */
  windSourceId?: string;
  visibilityMinM: number | null;
  visibilityMinAt: string | null;
  thunderstormAt: string | null;
  retrievedAt: string | null;
}

/** What may be drawn. Every point and shape was retrieved, none was inferred. */
export interface SafetyMapFeature {
  /** The alert it belongs to. */
  alertId: string;
  kind: 'official_area' | 'official_point' | 'cyclone' | 'forecast_point' | 'boundary_point';
  severity: AlertSeverity;
  point: GeoPoint | null;
  ring: Position[] | null;
}

export interface SafetyAssessment {
  /** `none_found` is not an all-clear, and is never worded as one. */
  status: 'hazards' | 'none_found' | 'insufficient';
  worst: AlertSeverity | null;
  /** Critical evidence that could not be read. */
  missing: SafetyLimitationCode[];
}

export interface SafetyCheckResult {
  monitorId: string;
  checkedAt: string;
  nextCheckSeconds: number;
  assessment: SafetyAssessment;
  location: {
    status: 'ok' | 'inaccurate' | 'unusable' | 'stale' | 'manual';
    setting: 'sea' | 'land' | 'unknown';
    accuracyM: number | null;
    ageSeconds: number | null;
  };
  alerts: SafetyAlert[];
  /** Alerts that ended since the last check. */
  ended: Array<{ id: string; status: 'expired' | 'resolved' }>;
  geofence: GeofenceFinding[];
  forecast: SafetyForecast | null;
  sources: SafetySourceStatus[];
  mapFeatures: SafetyMapFeature[];
  limitations: SafetyLimitationCode[];
  /** Changes when the boundary data does: an older route was checked against other lines. */
  boundaryVersion?: string | null;
}

/** A check as a conversation may use it: no position of any kind. */
export interface MonitoringEvidence {
  checkedAt: string;
  assessment: SafetyAssessment;
  alerts: SafetyAlert[];
  limitations: SafetyLimitationCode[];
  /** The nearest mapped boundary at that check: a distance, never a place. */
  boundary?: {
    neighbour: string | null;
    distanceKm: number;
    movement: BoundaryMovement;
    uncertain: boolean;
    possibleCrossing: boolean;
  } | null;
}

// --- Pure helpers -----------------------------------------------------------

export const SEVERITY_RANK: Readonly<Record<AlertSeverity, number>> = {
  unknown: 0,
  minor: 1,
  moderate: 2,
  severe: 3,
  extreme: 4,
};

/** Still a danger, whether or not the user has acknowledged it. */
export function isActiveAlert(alert: Pick<SafetyAlert, 'status'>): boolean {
  return alert.status !== 'expired' && alert.status !== 'resolved';
}

export function greatCircleKm(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** One measured position, as the phone reported it. */
export interface PositionFix {
  point: GeoPoint;
  accuracyM: number;
  at: string;
  headingDeg: number | null;
  speedKmh: number | null;
}

export type FixProblem = 'stale' | 'inaccurate' | null;

export function fixProblem(fix: Pick<PositionFix, 'accuracyM' | 'at'>, nowMs: number): FixProblem {
  const age = nowMs - Date.parse(fix.at);
  if (Number.isNaN(age) || age > SAFETY_RULES.positionMaxAgeMs) return 'stale';
  return fix.accuracyM > SAFETY_RULES.poorAccuracyM ? 'inaccurate' : null;
}

export type MonitoringState =
  | 'stopped'
  | 'starting'
  | 'active'
  | 'paused'
  | 'location_unavailable'
  | 'location_inaccurate'
  | 'offline'
  | 'data_unavailable';

/**
 * What the user is told about monitoring. `active` is claimed only when a
 * usable position was checked recently AND the critical sources were read.
 */
export function monitoringState(input: {
  running: boolean;
  /** The page is in the background, where timers and GPS are not dependable. */
  hidden: boolean;
  online: boolean;
  /** The browser refused or lost the position. */
  locationFailed: boolean;
  fix: Pick<PositionFix, 'accuracyM' | 'at'> | null;
  /** True when watching a harbour the user picked instead of the GPS. */
  manual: boolean;
  lastCheck: Pick<SafetyCheckResult, 'checkedAt' | 'assessment'> | null;
  /** Checks that have failed in a row. */
  failures: number;
  nowMs: number;
}): MonitoringState {
  const { lastCheck, nowMs } = input;
  if (!input.running) return 'stopped';
  if (input.hidden) return 'paused';
  if (!input.online) return 'offline';
  if (!input.manual) {
    if (input.locationFailed) return 'location_unavailable';
    if (input.fix) {
      const problem = fixProblem(input.fix, nowMs);
      if (problem === 'stale') return 'location_unavailable';
      if (problem === 'inaccurate') return 'location_inaccurate';
    }
  }
  if (input.failures > 0) return 'offline';
  if (!lastCheck || nowMs - Date.parse(lastCheck.checkedAt) > SAFETY_RULES.checkStaleMs) {
    return 'starting';
  }
  return lastCheck.assessment.missing.length > 0 ? 'data_unavailable' : 'active';
}

/**
 * Whether the boat has moved enough since the last check to need another one
 * before its turn. A boundary D km away at the last check cannot be nearer
 * than D minus the distance sailed since, so this needs no map on the phone
 * and never has to guess where the boundary runs.
 */
export function needsEarlyCheck(
  last: { point: GeoPoint; atMs: number; geofence: Pick<GeofenceFinding, 'distanceKm'>[] } | null,
  fix: Pick<PositionFix, 'point'>,
  nowMs: number,
): boolean {
  if (!last) return true;
  if (nowMs - last.atMs < SAFETY_RULES.minCheckGapMs) return false;
  const moved = greatCircleKm(last.point, fix.point);
  if (moved >= SAFETY_RULES.recheckMoveKm) return true;
  // A tenth of the remaining distance, and never for GPS jitter at anchor.
  return last.geofence.some(
    ({ distanceKm }) => moved >= 0.1 && moved >= Math.max(0, distanceKm) * 0.1,
  );
}

/** Waits longer after each failure, up to a limit, so a dead link is not hammered. */
export function nextCheckDelayMs(intervalSeconds: number, failures: number): number {
  const base = Math.max(SAFETY_RULES.minCheckGapMs, intervalSeconds * 1000);
  return Math.min(Math.max(base, SAFETY_RULES.maxBackoffMs), base * 2 ** Math.max(0, failures));
}

/** Alerts to announce: those whose revision the user has not been told about. */
export function alertsToAnnounce(
  alerts: readonly SafetyAlert[],
  told: ReadonlyMap<string, number>,
): SafetyAlert[] {
  return alerts
    .filter((alert) => isActiveAlert(alert) && alert.revision > (told.get(alert.id) ?? 0))
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
}

/** Waves now against the highest still to come in the window. */
export function waveTrend(nowM: number | null, laterM: readonly number[]): WaveTrend {
  if (nowM === null || laterM.length === 0) return 'unknown';
  if (Math.max(...laterM) - nowM >= SAFETY_RULES.waveTrendM) return 'rising';
  const last = laterM[laterM.length - 1] as number;
  return nowM - last >= SAFETY_RULES.waveTrendM ? 'falling' : 'steady';
}
