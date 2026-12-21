/**
 * What a boundary file has to say about itself before this project will call
 * the boundary official. Such a zone stops being labelled approximate and
 * starts producing crossing warnings, so a file that merely looks right is not
 * enough: someone must have written down who publishes it, which version it is,
 * what it may be used for, and that it is the legal line.
 */
const KINDS = new Set([
  'eez',
  'territorial_waters',
  'contiguous_zone',
  'international_boundary',
  'restricted_area',
  'marine_protected_area',
  'port_restriction',
  'ecologically_sensitive',
  'disputed_area',
]);
const RULES = new Set(['prohibited', 'restricted', 'permitted', 'unknown']);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SEASON_DAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const REQUIRED = ['name', 'kind', 'authority', 'source', 'version', 'usage'] as const;
type Text =
  | (typeof REQUIRED)[number]
  | 'description'
  | 'updated'
  | 'restrictions'
  /** What the notification says about fishing, and about passing through. */
  | 'fishing'
  | 'transit'
  /** First and last day it holds, YYYY-MM-DD. */
  | 'validFrom'
  | 'validTo'
  /** A rule that comes back every year, MM-DD, both days included. */
  | 'seasonFrom'
  | 'seasonTo';

export type ZoneProperties = Partial<Record<Text, string>> & { legallyAuthoritative?: boolean };

/** Why this feature cannot be loaded as official, or null when it can. */
export function zoneFileProblem(feature: {
  geometry?: { type?: string } | null;
  properties?: ZoneProperties | null;
}): string | null {
  const properties = feature.properties ?? {};
  const missing = REQUIRED.filter((key) => !String(properties[key] ?? '').trim());
  if (missing.length > 0) return `missing ${missing.join(', ')}`;
  if (!KINDS.has(properties.kind ?? '')) return `unknown kind "${properties.kind}"`;
  if (properties.legallyAuthoritative !== true) {
    return 'legallyAuthoritative is not true: only a line published by the responsible authority is';
  }
  if (!/Polygon$/.test(feature.geometry?.type ?? '')) return 'geometry is not a polygon';
  for (const rule of ['fishing', 'transit'] as const) {
    if (properties[rule] !== undefined && !RULES.has(properties[rule])) {
      return `unknown ${rule} rule "${properties[rule]}"`;
    }
  }
  for (const day of ['validFrom', 'validTo'] as const) {
    if (properties[day] !== undefined && !DAY.test(properties[day])) return `${day} is not a date`;
  }
  const { seasonFrom, seasonTo } = properties;
  if ((seasonFrom === undefined) !== (seasonTo === undefined)) return 'half a season';
  if (seasonFrom && seasonTo && !(SEASON_DAY.test(seasonFrom) && SEASON_DAY.test(seasonTo))) {
    return 'a season is not two MM-DD days';
  }
  return null;
}

/**
 * The rules as stored. A restricted area that says nothing more is closed to
 * both, which is the cautious reading and what it always meant here. Of any
 * other area nothing is assumed: many parks let boats through, and some let
 * them fish.
 */
export function zoneRules(properties: ZoneProperties): Array<string | null> {
  const closed = properties.kind === 'restricted_area' ? 'prohibited' : 'unknown';
  return [
    properties.fishing ?? closed,
    properties.transit ?? closed,
    properties.validFrom ?? null,
    properties.validTo ?? null,
    properties.seasonFrom ?? null,
    properties.seasonTo ?? null,
  ];
}
