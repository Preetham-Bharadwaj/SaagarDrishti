import type { GeoPoint } from './geo';

/**
 * The coastal location registry: what kinds of place there are, and what is
 * said about how well one is known. A category says what a place is, never
 * that a boat may use it: a village is not a harbour, a commercial port is not
 * open to fishing boats because it is a port, and a beach is not a landing.
 */
export const LOCATION_CATEGORIES = [
  'fishing_harbour',
  'fish_landing_centre',
  'commercial_port',
  /** Only where the source itself says so. */
  'coastal_fishing_village',
  'coastal_village',
  'coastal_town',
  'beach',
  'island',
  'coastal_district',
  'estuary',
  'creek',
  'maritime_region',
] as const;

export type LocationCategory = (typeof LOCATION_CATEGORIES)[number];

/** The only categories a trip may be suggested to or from. */
export const HARBOUR_CATEGORIES: readonly LocationCategory[] = [
  'fishing_harbour',
  'fish_landing_centre',
];

/**
 * `cross_checked`: two independent sources have this name in this place.
 * `single_source`: one does. Neither is an official survey, and none here is.
 */
export type LocationVerification = 'cross_checked' | 'single_source';

/** One line of a place search. */
export interface PlaceMatch {
  id: string;
  name: string;
  /** The name the search matched, when it is another one ("Madras"). */
  matchedName: string | null;
  district: string | null;
  state: string;
  category: LocationCategory;
  point: GeoPoint;
  verification: LocationVerification;
  /** In a straight line from the position given, never a road distance. */
  straightKm: number | null;
  /** Set when a trip may start here: the harbour's id in the harbour list. */
  harbourId: string | null;
  /** For any other place: the nearest harbour of the list, said apart from it. */
  nearestHarbour: { id: string; name: string; straightKm: number } | null;
}

export interface PlaceSearchResult {
  query: string;
  matches: PlaceMatch[];
  /** Nothing has this name; these are only spelt nearly the same. */
  similar: boolean;
}
