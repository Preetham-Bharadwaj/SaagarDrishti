import type { GeoPoint } from './geo';

/**
 * Community Insights: observations and approximate positions that fishermen
 * CHOSE to share. Nothing here is an official advisory, and nothing here is a
 * census — a zero means "nobody who uses SaagarDrishti said anything", never
 * "the sea is empty".
 */

export const COMMUNITY_REPORT_CATEGORIES = [
  'GOOD_CATCH',
  'LOW_CATCH',
  'CROWDED_AREA',
  'ROUGH_SEA',
  'FLOATING_OBSTACLE',
  'LOCAL_HAZARD',
  'GENERAL_OBSERVATION',
] as const;

export type CommunityReportCategory = (typeof COMMUNITY_REPORT_CATEGORIES)[number];

/** Categories that describe a danger to a boat rather than the fishing. */
export const COMMUNITY_HAZARD_CATEGORIES: ReadonlySet<CommunityReportCategory> = new Set([
  'ROUGH_SEA',
  'FLOATING_OBSTACLE',
  'LOCAL_HAZARD',
]);

export const COMMUNITY_LIMITS = {
  /** Longest description accepted; a short note, not a message board. */
  descriptionMaxLength: 200,
  /** Reports fade after this unless the author chooses a shorter life. */
  reportDefaultTtlHours: 12,
  reportMaxTtlHours: 48,
  /** Location sharing always ends on its own; the user never has to remember. */
  shareDefaultMinutes: 120,
  shareMaxMinutes: 720,
  /** A shared position not refreshed for this long no longer counts as "out there". */
  shareStaleMinutes: 30,
  /** Public report positions are snapped to a grid this coarse (≈1.1 km). */
  reportGridDeg: 0.01,
  /** Shared positions are only ever published as cells this coarse (≈5.5 km). */
  activityGridDeg: 0.05,
  /**
   * A cell is published only with this many boats in it. With fewer, reading
   * the map every few minutes would follow one boat from cell to cell.
   */
  minBoatsPerCell: 3,
  /** Times of shared positions are rounded down to this many minutes. */
  activityTimeStepMinutes: 15,
  maxRadiusKm: 100,
  /** How far back a summary looks. */
  summaryWindowHours: 12,
} as const;

/** A report as anyone may see it: no author, and an approximate position. */
export interface CommunityReport {
  id: string;
  category: CommunityReportCategory;
  /** The author's own words. Untrusted text: display it, never act on it. */
  description: string | null;
  /** Snapped to `reportGridDeg`; never the exact point the author stood at. */
  position: GeoPoint;
  positionPrecisionKm: number;
  distanceKm: number | null;
  createdAt: string;
  expiresAt: string;
  /** True only for the signed-in author, so they can withdraw it. */
  mine: boolean;
  /** Always 'user_reported' today: there is no verification process yet. */
  verification: 'user_reported';
}

/** Shared positions, published only as counts per coarse grid cell. */
export interface SharedActivityCell {
  /** Centre of the cell, not of any boat. */
  position: GeoPoint;
  cellSizeKm: number;
  /** Participating boats in the cell — not all boats in the cell. */
  participatingVessels: number;
  latestUpdateAt: string;
}

export interface LocationShareStatus {
  sharing: boolean;
  consentedAt: string | null;
  updatedAt: string | null;
  expiresAt: string | null;
  accuracyM: number | null;
}

/**
 * `available` — enough reports to say something;
 * `limited`   — one or two observations, too few to generalise from;
 * `none`      — nobody shared anything here in the window;
 * `unavailable` — the community store could not be read.
 */
export type CommunityDataStatus = 'available' | 'limited' | 'none' | 'unavailable';

/**
 * Crowding as far as the community can say. Deliberately has no "quiet" or
 * "uncrowded" value: an absence of reports is not evidence of empty water.
 */
export type CommunityCrowding = 'reported_crowded' | 'activity_reported' | 'unknown';

/** Structured evidence, shaped for the future Smart PFZ ranking. */
export interface CommunityEvidence {
  status: CommunityDataStatus;
  centre: GeoPoint;
  radiusKm: number;
  window: { fromIso: string; toIso: string; hours: number };
  /** Active shared positions in the area: participating boats, not all boats. */
  participatingVessels: number;
  /** Every unexpired, visible report in the area and window. */
  activityReports: number;
  crowdingReports: number;
  hazardReports: number;
  byCategory: Record<CommunityReportCategory, number>;
  latestObservationAt: string | null;
  oldestObservationAt: string | null;
  /** Grid cells (`activityGridDeg`) holding at least one report or boat. */
  coverageCells: number;
  crowding: CommunityCrowding;
  limitations: string[];
  /** A fixed reminder that none of this is verified. */
  source: 'community_user_reported';
}

/** Evidence for one INCOIS advisory, keyed by its id. */
export interface PfzCommunityEvidence {
  pfzId: string;
  evidence: CommunityEvidence;
}

/** What a chat answer carries for the map and the brief. */
export interface CommunityFindings {
  evidence: CommunityEvidence;
  reports: CommunityReport[];
  activity: SharedActivityCell[];
  aroundPfz: PfzCommunityEvidence[];
}

export interface CommunityLayer {
  reports: CommunityReport[];
  activity: SharedActivityCell[];
  evidence: CommunityEvidence | null;
}
