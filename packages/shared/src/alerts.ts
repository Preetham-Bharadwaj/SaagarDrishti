import type { GeoPoint, Position } from './geo';
import type { WarningMention, WarningReading } from './warningRelevance';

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
  /** Every affected polygon, set only when the issuer drew more than one. */
  polygons?: Position[][];
  /** Representative point, for map pins and proximity filtering. */
  centroid: GeoPoint | null;
  sourceId: string;
  sourceUrl: string | null;
  /** Distance from the user's position, set only on proximity queries. */
  distanceKm?: number;
  /** The event as the issuer named it ("Pre Fire Alert"). Null when it could not be read. */
  event?: string | null;
  /** The issuer's instruction and certainty, unchanged. */
  instruction?: string | null;
  certainty?: string | null;
  /** What the words speak of, over every language they were issued in. */
  mentions?: WarningMention[];
  /** What it has to do with the trip asked about. Absent: read at full weight. */
  reading?: WarningReading;
}

/**
 * How much of the official feed the last check really covered.
 *
 * `partial` means it was read but something in it could not be: an empty list
 * then proves nothing, exactly as when the feed was not read at all.
 */
export interface AlertFeedReport {
  status: 'checked' | 'partial' | 'stale' | 'unavailable';
  checkedAt: string | null;
  coverage?: AlertFeedCoverage | null;
}

export interface AlertFeedCoverage {
  /** Entries in the feed. */
  retrieved: number;
  /** Stored with their full official details. */
  valid: number;
  /** Not usable at all. */
  rejected: number;
  /** Kept with their headline only, because the details could not be read. */
  unresolved: number;
  /** Warnings may have come and gone between two checks. */
  gap: boolean;
}
