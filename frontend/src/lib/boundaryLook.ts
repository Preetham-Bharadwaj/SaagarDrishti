import {
  countryName,
  distanceToPath,
  isAreaKind,
  type GeoPoint,
  type PfzRestriction,
  type Position,
} from '@saagardrishti/shared';

import type { ZoneGeometry } from './api';
import type { Translate, UiKey } from './i18n';

/**
 * How sure a boundary or an area may look on the map, and what is said of it.
 *
 * A line looks equally certain whoever drew it, so what its source is worth is
 * settled here once, for the drawing, the key and the card alike.
 */
export type BoundaryLook =
  /** From the text of an agreement or an award. */
  | 'treaty'
  /** Research data, or worked out by this app. */
  | 'approximate'
  /** A verified source closes it, to boats or to fishing. */
  | 'closed'
  | 'caution'
  | 'protected';

export function lookOf(zone: ZoneGeometry): BoundaryLook {
  if (isAreaKind(zone.kind)) {
    if (zone.official && (zone.fishing === 'prohibited' || zone.transit === 'prohibited')) {
      return 'closed';
    }
    return zone.kind === 'marine_protected_area' || zone.kind === 'ecologically_sensitive'
      ? 'protected'
      : 'caution';
  }
  return zone.dataClass === 'official_documentary' || zone.dataClass === 'authoritative_operational'
    ? 'treaty'
    : 'approximate';
}

/**
 * The bands measured out from the coast, each by its own name. "Limit of Indian
 * waters" once named the 12 nm line, as if Indian fishing waters ended there.
 */
const BAND_TITLE: Readonly<Partial<Record<string, UiKey>>> = {
  territorial_waters: 'bndTerritorial',
  contiguous_zone: 'bndContiguous',
  eez: 'bndEez',
};

/** What it is, in words. An area has a name of its own. */
export function boundaryTitle(zone: ZoneGeometry, t: Translate, locale: string): string {
  const name = zone.neighbour ? countryName(zone.neighbour, locale) : null;
  if (zone.kind === 'international_boundary' && name) return t('bndBorder', { name });
  if (zone.kind === 'seabed_boundary' && name) return t('bndSeabed', { name });
  const band = BAND_TITLE[zone.kind];
  if (band) return t(band);
  // "Indian EEZ (approx. 200 nm, median)" is a data set's name, not a fisherman's.
  return isAreaKind(zone.kind) ? zone.name : t('bndLimit');
}

/** What the source is worth. Never "official" for a line nobody publishes for use at sea. */
export function statusKey(zone: ZoneGeometry): UiKey {
  switch (zone.dataClass) {
    case 'authoritative_operational':
      return 'bndOfficial';
    case 'official_documentary':
      return 'bndTreaty';
    case 'research_grade':
      return 'bndResearch';
    default:
      return 'bndOwn';
  }
}

function inRing({ longitude: x, latitude: y }: GeoPoint, ring: readonly number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [ax = 0, ay = 0] = ring[i] ?? [];
    const [bx = 0, by = 0] = ring[j] ?? [];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

/**
 * How far a place is from it, measured on the shape as it is drawn. Area
 * outlines are simplified for the map, so this is only ever said as "about".
 */
export function distanceTo(zone: ZoneGeometry, from: GeoPoint): { km: number; inside: boolean } {
  let km = Infinity;
  for (const path of [...zone.paths, ...zone.rings]) {
    km = Math.min(km, distanceToPath(from, path as Position[])?.km ?? Infinity);
  }
  // A hole is a ring as well: an even number of rings around means outside.
  const around = zone.rings.filter((ring) => inRing(from, ring)).length;
  return { km, inside: around % 2 === 1 };
}

/** The link as the source gave it, and only when it is one. */
export const sourceLink = (zone: ZoneGeometry): string | null =>
  zone.sourceUrl && /^https:\/\//.test(zone.sourceUrl) ? zone.sourceUrl : null;

const ZONE_REASON: Readonly<Record<Exclude<PfzRestriction['code'], 'not_checked'>, UiKey>> = {
  fishing_prohibited: 'bndZoneShut',
  entry_prohibited: 'bndZoneShut',
  area_rules_unknown: 'bndZoneRules',
  at_boundary: 'bndZoneBorder',
  beyond: 'bndZoneBeyond',
};

/**
 * Why a fishing zone is left out, in the reader's own language. Null when only
 * the API's English sentence says it.
 */
export function restrictionReason(
  restriction: PfzRestriction | null | undefined,
  t: Translate,
  locale: string,
): string | null {
  if (!restriction || restriction.code === 'not_checked') return null;
  const { code, neighbour, name } = restriction;
  if ((code === 'beyond' || code === 'at_boundary') && !neighbour) return null;
  return t(ZONE_REASON[code], { name: neighbour ? countryName(neighbour, locale) : name });
}
