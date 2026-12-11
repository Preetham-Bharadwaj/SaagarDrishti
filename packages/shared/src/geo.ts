/**
 * Minimal, dependency-free GeoJSON typings plus the geographic primitives used
 * across SaagarDrishti.  Only the subset the platform actually emits is modelled,
 * which keeps the contract tight and self-documenting.
 */

/** Longitude, latitude — GeoJSON axis order. */
export type Position = [longitude: number, latitude: number];

/** A point expressed the way humans and browser geolocation APIs state it. */
export interface GeoPoint {
  latitude: number;
  longitude: number;
}

/** [west, south, east, north] */
export type BoundingBox = [number, number, number, number];

export interface PointGeometry {
  type: 'Point';
  coordinates: Position;
}

export interface GeoJsonFeature<P> {
  type: 'Feature';
  geometry: PointGeometry;
  properties: P;
}

export interface GeoJsonFeatureCollection<P> {
  type: 'FeatureCollection';
  features: Array<GeoJsonFeature<P>>;
}

/** Categories of coastal reference points seeded in Phase 1. */
export type CoastalFeatureKind = 'fishing_harbour' | 'major_port' | 'landing_centre';

export interface CoastalFeatureProperties {
  id: string;
  name: string;
  state: string;
  kind: CoastalFeatureKind;
  /** Great-circle distance from the query point, in kilometres. Present only on proximity queries. */
  distanceKm?: number;
}

export type CoastalFeature = GeoJsonFeature<CoastalFeatureProperties>;
export type CoastalFeatureCollection = GeoJsonFeatureCollection<CoastalFeatureProperties>;
