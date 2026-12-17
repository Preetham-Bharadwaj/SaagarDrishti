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
]);

const REQUIRED = ['name', 'kind', 'authority', 'source', 'version', 'usage'] as const;
type Text = (typeof REQUIRED)[number] | 'description' | 'updated' | 'restrictions';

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
  return null;
}
