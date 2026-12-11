import type { GeoPoint, Position } from './geo';

export type AlertSeverity = 'extreme' | 'severe' | 'moderate' | 'minor' | 'unknown';
export type AlertKind =
  'cyclone' | 'high_wave' | 'wind' | 'rain' | 'thunderstorm' | 'tsunami' | 'other';

/**
 * Normalised alert. Sources are official feeds (NDMA SACHET CAP, IMD); the
 * platform never raises an alert of its own invention.
 */
export interface MarineAlert {
  id: string;
  kind: AlertKind;
  severity: AlertSeverity;
  headline: string;
  description: string | null;
  /** Areas named by the issuing authority, verbatim. */
  areas: string[];
  issuedBy: string;
  issuedAt: string | null;
  effectiveFrom: string | null;
  expiresAt: string | null;
  /** Optional affected polygon, when the feed provides one. */
  polygon: Position[] | null;
  /** Representative point, for map pins and proximity filtering. */
  centroid: GeoPoint | null;
  sourceId: string;
  sourceUrl: string | null;
  /** Distance from the user's position, set only on proximity queries. */
  distanceKm?: number;
}
