import type { GeoPoint } from './geo';
import type { ZoneKind } from './risk';

/**
 * Where a boundary comes from, and what it may be used for.
 *
 * A line on a map looks equally certain whoever drew it. These types keep the
 * difference: how much a source may decide is written down with the source and
 * never guessed from its name, its web address or how neat its line is.
 */

export const DATA_CLASSES = [
  /** Published by the responsible authority for use at sea. None is loaded today. */
  'authoritative_operational',
  /** The text of a treaty, an award or a notification, with its coordinates. */
  'official_documentary',
  /** Good work by somebody who is not the authority, and says so. */
  'research_grade',
  /** Worked out by this app. */
  'derived_approximation',
  /** There is no line that both sides accept. */
  'disputed_unresolved',
  /** Nobody's data for this water is loaded. */
  'missing_coverage',
  /** Invented, for a test or a demonstration. */
  'synthetic_fixture',
] as const;
export type DataClass = (typeof DATA_CLASSES)[number];

export interface DatasetCapabilities {
  visualise: boolean;
  proximity: boolean;
  enforce: boolean;
  route: boolean;
  pfz: boolean;
  legal: boolean;
}

/** One entry of the register of boundary data, as anybody may read it. */
export interface GeoDataset {
  id: string;
  name: string;
  issuer: string;
  authority: DataClass;
  sourceUrl: string | null;
  version: string | null;
  publishedOn: string | null;
  retrievedOn: string | null;
  effectiveOn: string | null;
  expiresOn: string | null;
  sourceCrs: string | null;
  transformation: string | null;
  /** Null: the source does not say, and nothing is put in its place. */
  accuracyM: number | null;
  coverage: string | null;
  licence: string | null;
  attribution: string | null;
  permittedUse: string | null;
  restrictions: string | null;
  verification: string | null;
  legalStatus: string | null;
  sourceDocument: string | null;
  checksum: string | null;
  revision: number | null;
  validatedAt: string | null;
  capabilities: DatasetCapabilities;
  /** How many shapes of it are in use now. */
  areas: number;
  lines: number;
}

export type ZoneRule = 'prohibited' | 'restricted' | 'permitted' | 'unknown';

/**
 * `agreed`: a treaty in force. `adjudicated`: a tribunal's award. `computed`:
 * measured off by somebody, such as the 200 nautical mile limit.
 */
export type LineStatus = 'agreed' | 'adjudicated' | 'computed' | 'unresolved';

/** Areas with a rule of their own, as opposed to the limits of a country's waters. */
export const AREA_KINDS = [
  'restricted_area',
  'marine_protected_area',
  'port_restriction',
  'ecologically_sensitive',
] as const satisfies readonly ZoneKind[];

export const isAreaKind = (kind: string): boolean =>
  (AREA_KINDS as readonly string[]).includes(kind);

/** Limits, which are lines to a boat. */
export const isLimitKind = (kind: string): boolean =>
  kind === 'international_boundary' || kind === 'seabed_boundary' || kind === 'eez';

/** How a boat moves with respect to one edge, judged from measured positions only. */
/**
 * A distance to a boundary or an area, as said in a warning and shown beside
 * it: tenths of a kilometre below 10 km, whole kilometres beyond.
 */
export const aboutKm = (km: number): number =>
  km < 10 ? Math.round(km * 10) / 10 : Math.round(km);

export type BoundaryMovement = 'approaching' | 'moving_away' | 'steady' | 'unknown';

/**
 * Whether a fishing zone can be suggested where boundaries and rules are
 * concerned. Judged on the whole published line, never on one point of it.
 */
export interface PfzRestriction {
  /**
   * `excluded`: a verified rule forbids fishing there. `withheld`: something is
   * in the way that nobody here can vouch for, so it is not suggested either.
   */
  effect: 'excluded' | 'withheld';
  code:
    | 'fishing_prohibited'
    | 'entry_prohibited'
    | 'area_rules_unknown'
    | 'at_boundary'
    | 'beyond'
    /** Boundaries could not be read, so nothing is known either way. */
    | 'not_checked';
  name: string;
  /** ISO code of the neighbour, for a boundary. */
  neighbour: string | null;
  /** False when only a part of the published line lies in the area. */
  whole: boolean;
  distanceKm: number;
  dataClass: DataClass;
}

// --- Water nobody has a line for --------------------------------------------------

export interface CoverageGap {
  neighbour: string;
  reason: 'unresolved' | 'not_loaded';
}

/**
 * Where a boundary is known to be missing from the data. These boxes say which
 * water our DATA does not speak for. They are not boundaries, are never drawn,
 * and say nothing about whose water it is.
 */
const GAPS: ReadonlyArray<{
  neighbour: string;
  west: number;
  south: number;
  east: number;
  north: number;
  /** No agreement exists, so no dataset can ever fill this one. */
  unresolved?: true;
}> = [
  // Sir Creek and the sea off it: no maritime boundary was ever agreed.
  { neighbour: 'PK', west: 64, south: 20.5, east: 69.3, north: 24.5, unresolved: true },
  // Agreed in 1976, but we hold no primary text of it.
  { neighbour: 'MV', west: 69, south: 4.5, east: 77.5, north: 8.6 },
  { neighbour: 'LK', west: 76.5, south: 4.5, east: 84, north: 12 },
  { neighbour: 'BD', west: 88, south: 16, east: 91, north: 22 },
  { neighbour: 'MM', west: 89.5, south: 9, east: 96.5, north: 16.5 },
  { neighbour: 'TH', west: 94.5, south: 7, east: 96.5, north: 10 },
  { neighbour: 'ID', west: 91, south: 3, east: 96.5, north: 8.2 },
];

/**
 * What the data cannot say about a place: a boundary both countries accept
 * does not exist there, or exists and is not loaded. `loaded` is the
 * neighbours some line is loaded for.
 */
export function coverageGap(point: GeoPoint, loaded: readonly string[]): CoverageGap | null {
  for (const { neighbour, west, south, east, north, unresolved } of GAPS) {
    const within =
      point.longitude >= west &&
      point.longitude <= east &&
      point.latitude >= south &&
      point.latitude <= north;
    if (!within) continue;
    if (unresolved) return { neighbour, reason: 'unresolved' };
    if (!loaded.includes(neighbour)) return { neighbour, reason: 'not_loaded' };
  }
  return null;
}

/** A country's name in the reader's language; the code itself when there is none. */
export function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale, 'en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

// --- What an answer knows about boundaries ------------------------------------------

export interface LineReading {
  id: string;
  name: string;
  kind: ZoneKind;
  neighbour: string | null;
  distanceKm: number;
  nearestPoint: GeoPoint | null;
  dataClass: DataClass;
  legalStatus: LineStatus;
  source: string | null;
  sourceUrl: string | null;
  effectiveOn: string | null;
  note: string | null;
  /** Two sources put this line in clearly different places. */
  conflict: boolean;
}

/**
 * Whose position the distances were measured from. Only `boat` is where a
 * person is at sea now; a harbour is never worded as the fisherman's position.
 */
export type BoundaryBasis = 'boat' | 'land' | 'place';

export interface BoundaryReading {
  basis: BoundaryBasis;
  /** Nearest first. Empty is "none within reach", never "none". */
  lines: LineReading[];
  reachKm: number;
  /** How far off a line was looked for, when that is further. */
  lineReachKm?: number;
  gap: CoverageGap | null;
  /** The GPS error is larger than the distance to the nearest line. */
  uncertain: boolean;
  /** From the safety watch, when one runs. */
  movement: BoundaryMovement;
  possibleCrossing: boolean;
}
