import {
  DEFAULT_SEARCH_RADIUS_KM,
  MAX_SEARCH_RADIUS_KM,
  type BoundingBox,
  type CoastalFeatureCollection,
} from '@saagardrishti/shared';
import { Router } from 'express';
import { z } from 'zod';

import * as geoService from '../services/geoService';
import { searchPlaces } from '../services/placeService';
import { checkGeofence, listDatasets, listZoneGeometries } from '../services/zoneService';
import { asyncRoute } from '../utils/asyncRoute';
import { HttpError } from '../utils/httpError';
import { parseOrThrow } from '../utils/validate';

export const geoRouter: Router = Router();

const KindSchema = z.enum(['fishing_harbour', 'major_port', 'landing_centre']);

/** "west,south,east,north" */
const BboxSchema = z
  .string()
  .transform((value, ctx) => {
    const parts = value.split(',').map((part) => Number(part.trim()));
    if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'bbox must be four numbers: "west,south,east,north"',
      });
      return z.NEVER;
    }
    return parts as [number, number, number, number];
  })
  .superRefine((bbox, ctx) => {
    const [west, south, east, north] = bbox;
    if (west >= east || south >= north) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'bbox must satisfy west < east and south < north',
      });
    }
  });

const ListFeaturesQuery = z.object({
  bbox: BboxSchema.optional(),
  kind: KindSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

const NearbyQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce
    .number()
    .positive()
    .max(MAX_SEARCH_RADIUS_KM)
    .default(DEFAULT_SEARCH_RADIUS_KM),
  kind: KindSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

function toFeatureCollection(
  features: Awaited<ReturnType<typeof geoService.listFeatures>>,
): CoastalFeatureCollection {
  return { type: 'FeatureCollection', features };
}

/**
 * Translates "relation does not exist" into a clear 503 so a half-set-up
 * database reads as a setup problem rather than a mysterious 500.
 */
function assertMigrated(error: unknown): never {
  if (error instanceof Error && (error as { code?: string }).code === '42P01') {
    throw HttpError.databaseUnavailable(
      'Spatial tables are missing. Run "npm run db:migrate" and "npm run db:seed".',
    );
  }
  throw error;
}

geoRouter.get(
  '/features',
  asyncRoute(async (req, res) => {
    const { bbox, kind, limit } = parseOrThrow(ListFeaturesQuery, req.query);
    try {
      const features = await geoService.listFeatures({
        ...(bbox ? { bbox: bbox as BoundingBox } : {}),
        ...(kind ? { kind } : {}),
        limit,
      });
      res.json(toFeatureCollection(features));
    } catch (error) {
      assertMigrated(error);
    }
  }),
);

geoRouter.get(
  '/features/nearby',
  asyncRoute(async (req, res) => {
    const { lat, lon, radiusKm, kind, limit } = parseOrThrow(NearbyQuery, req.query);
    try {
      const features = await geoService.findFeaturesNearby({
        origin: { latitude: lat, longitude: lon },
        radiusKm,
        ...(kind ? { kind } : {}),
        limit,
      });
      res.json(toFeatureCollection(features));
    } catch (error) {
      assertMigrated(error);
    }
  }),
);

const PlaceSearchQuery = z
  .object({
    q: z.string().trim().min(2).max(80),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lon: z.coerce.number().min(-180).max(180).optional(),
  })
  .refine((query) => (query.lat === undefined) === (query.lon === undefined), {
    message: 'Give both lat and lon, or neither',
  });

/** Villages, harbours, islands and other places by name, for the search box. */
geoRouter.get(
  '/places',
  asyncRoute(async (req, res) => {
    const { q, lat, lon } = parseOrThrow(PlaceSearchQuery, req.query);
    try {
      const harbours = await geoService.listFeatures({ limit: 500 });
      const near =
        lat === undefined || lon === undefined ? null : { latitude: lat, longitude: lon };
      res.json(searchPlaces(q, harbours, near));
    } catch (error) {
      assertMigrated(error);
    }
  }),
);

const ZoneQuery = z.object({
  kind: z
    .enum([
      'eez',
      'territorial_waters',
      'contiguous_zone',
      'international_boundary',
      'restricted_area',
      'marine_protected_area',
      'seabed_boundary',
      'port_restriction',
      'ecologically_sensitive',
      'disputed_area',
    ])
    .optional(),
  /** West, south, east, north: only what may touch this box. */
  bbox: z
    .string()
    .transform((value) => value.split(',').map(Number))
    .refine(
      (box): box is [number, number, number, number] =>
        box.length === 4 &&
        box.every(Number.isFinite) &&
        (box[0] as number) < (box[2] as number) &&
        (box[1] as number) < (box[3] as number),
      'bbox is west,south,east,north',
    )
    .optional(),
  /** Douglas-Peucker tolerance in degrees; larger means a lighter payload. */
  simplify: z.coerce.number().min(0).max(0.5).default(0.02),
});

/** Zone outlines for the map. */
geoRouter.get(
  '/zones',
  asyncRoute(async (req, res) => {
    const { kind, simplify, bbox } = parseOrThrow(ZoneQuery, req.query);
    try {
      const zones = await listZoneGeometries(kind ? [kind] : undefined, simplify, bbox);
      res.json({ zones });
    } catch (error) {
      assertMigrated(error);
    }
  }),
);

/** Where the boundary data comes from and what each source may be used for. */
geoRouter.get(
  '/datasets',
  asyncRoute(async (_req, res) => {
    try {
      res.json({ datasets: await listDatasets() });
    } catch (error) {
      assertMigrated(error);
    }
  }),
);

const GeofenceQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().positive().max(300).default(60),
});

/** Which zones a position sits in or near. */
geoRouter.get(
  '/geofence',
  asyncRoute(async (req, res) => {
    const { lat, lon, radiusKm } = parseOrThrow(GeofenceQuery, req.query);
    try {
      const report = await checkGeofence({ latitude: lat, longitude: lon }, radiusKm);
      res.json(report);
    } catch (error) {
      assertMigrated(error);
    }
  }),
);
