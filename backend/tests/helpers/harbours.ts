import { readFileSync } from 'node:fs';

import type { CoastalFeature, CoastalFeatureKind, GeoPoint } from '@saagardrishti/shared';

import { haversineKm } from '../../src/utils/geo';

/** The harbours of the seed file, so that a test needs no database to have the real ones. */
const ROW =
  /\('([^']+)',\s*'([^']+)',\s*'(fishing_harbour|major_port|landing_centre)',\s*ST_SetSRID\(ST_MakePoint\(([\d.]+),\s*([\d.]+)\)/g;

export const HARBOURS: CoastalFeature[] = [
  ...readFileSync(
    new URL('../../seeds/001_coastal_features.sql', import.meta.url),
    'utf8',
  ).matchAll(ROW),
].map(([, name = '', state = '', kind, lon, lat], index) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [Number(lon), Number(lat)] },
  properties: {
    id: `00000000-0000-4000-8000-0000000000${String(index).padStart(2, '0')}`,
    name,
    state,
    kind: kind as CoastalFeatureKind,
  },
}));

export const harboursNear = (
  origin: GeoPoint,
  radiusKm = Infinity,
  limit = 100,
): CoastalFeature[] =>
  HARBOURS.map((harbour) => ({
    ...harbour,
    properties: {
      ...harbour.properties,
      distanceKm: haversineKm(origin, {
        latitude: harbour.geometry.coordinates[1],
        longitude: harbour.geometry.coordinates[0],
      }),
    },
  }))
    .filter(({ properties }) => properties.distanceKm <= radiusKm)
    .sort((a, b) => a.properties.distanceKm - b.properties.distanceKm)
    .slice(0, limit);
