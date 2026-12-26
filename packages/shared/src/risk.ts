import type { GeoPoint, Position } from './geo';
import type { BoundaryReading, DataClass, ZoneRule } from './geofence';

export type RiskLevel = 'low' | 'moderate' | 'high' | 'severe' | 'unknown';

export const RISK_ORDER: Readonly<Record<RiskLevel, number>> = {
  unknown: -1,
  low: 0,
  moderate: 1,
  high: 2,
  severe: 3,
};

export interface RiskFactor {
  id: string;
  label: string;
  level: RiskLevel;
  /** The measured value that produced this level, as displayed. */
  observed: string;
  /** The threshold that was crossed, so the reasoning is auditable. */
  threshold: string;
  sourceId: string;
}

export interface RiskAssessment {
  level: RiskLevel;
  /** 0-100, derived from the factors; shown only alongside the factors themselves. */
  score: number;
  factors: RiskFactor[];
  /** Short actionable guidance. Never an instruction to go to sea. */
  advice: string;
  /** True when one or more inputs were missing, so the assessment is incomplete. */
  incomplete: boolean;
}

/**
 * The level the sea may be described by. A low one made without the waves or
 * without the wind is low only as far as it was read, so it is not known.
 */
export function levelAsRead(
  risk: Pick<RiskAssessment, 'level' | 'incomplete'> | null | undefined,
): RiskLevel | null {
  if (!risk) return null;
  return risk.level === 'low' && risk.incomplete ? 'unknown' : risk.level;
}

// --- Maritime zones / geofencing -------------------------------------------

export type ZoneKind =
  | 'eez'
  | 'territorial_waters'
  | 'contiguous_zone'
  | 'international_boundary'
  /** A boundary of the sea floor: it does not divide the water or the fish in it. */
  | 'seabed_boundary'
  | 'restricted_area'
  | 'marine_protected_area'
  | 'port_restriction'
  | 'ecologically_sensitive'
  | 'disputed_area';

export interface MaritimeZone {
  id: string;
  name: string;
  kind: ZoneKind;
  authority: string | null;
  description: string | null;
  /** ISO code of the country on the other side of a line. */
  neighbour?: string | null;
  dataClass?: DataClass;
  fishing?: ZoneRule;
  transit?: ZoneRule;
}

export interface ZoneCheck {
  zone: MaritimeZone;
  /** True when the queried point lies inside the zone polygon. */
  inside: boolean;
  /** Distance to the zone boundary in km; 0 when on the boundary. */
  distanceToBoundaryKm: number;
  /** Set when the point is close enough that the user should be warned. */
  warning: string | null;
}

export interface GeofenceReport {
  location: GeoPoint;
  checks: ZoneCheck[];
  /** True when the point is outside Indian EEZ or inside a restricted area. */
  requiresAttention: boolean;
  /** False when no real international boundary is in the data, so none can be near. */
  internationalBoundaryLoaded?: boolean;
  /** The lines near here, what is not known about them, and how the boat moves. */
  boundary?: BoundaryReading;
}

// --- Routing ----------------------------------------------------------------

export interface RouteLeg {
  from: GeoPoint;
  to: GeoPoint;
  distanceKm: number;
  bearingDeg: number;
  /** Worst wave height forecast along this leg, when marine data was available. */
  maxWaveHeightM: number | null;
  risk: RiskLevel;
}

export interface RoutePlan {
  origin: GeoPoint;
  destination: GeoPoint;
  destinationName: string | null;
  legs: RouteLeg[];
  /** Full path including origin and destination, for drawing. */
  path: Position[];
  totalDistanceKm: number;
  estimatedHours: number | null;
  assumedSpeedKmh: number;
  risk: RiskLevel;
  /** Hazards and zones the route was routed around. */
  avoided: string[];
  /** Mandatory caveats; the UI must display these. */
  caveats: string[];
}
