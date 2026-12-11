import { DEFAULT_VESSEL_SPEED_KMH } from '@saagardrishti/shared';
import { Router } from 'express';
import { z } from 'zod';

import { findFeatureByName, findFeaturesNearby } from '../services/geoService';
import { planRoute } from '../services/routeService';
import { asyncRoute } from '../utils/asyncRoute';
import { HttpError } from '../utils/httpError';
import { parseOrThrow } from '../utils/validate';

export const routeRouter: Router = Router();

const PointSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

const PlanBody = z
  .object({
    origin: PointSchema,
    destination: PointSchema.optional(),
    /** Name of a seeded harbour, used when no explicit destination is given. */
    destinationName: z.string().trim().min(3).max(80).optional(),
    speedKmh: z.number().positive().max(80).default(DEFAULT_VESSEL_SPEED_KMH),
    /** Bias the planner toward calmer seas rather than the shortest path. */
    preferCalm: z.boolean().default(false),
  })
  .refine((value) => value.destination !== undefined || value.destinationName !== undefined, {
    message: 'Provide either destination coordinates or a destinationName',
    path: ['destination'],
  });

routeRouter.post(
  '/plan',
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(PlanBody, req.body ?? {});

    let destination = body.destination ?? null;
    let destinationName = body.destinationName ?? null;

    if (!destination && destinationName) {
      // The literal "nearest" is how a caller asks for the closest harbour.
      if (/^nearest$/i.test(destinationName)) {
        const nearby = await findFeaturesNearby({ origin: body.origin, radiusKm: 200, limit: 1 });
        const nearest = nearby[0];
        if (!nearest) {
          throw HttpError.notFound('No harbour is within 200 km of the origin.');
        }
        const [longitude, latitude] = nearest.geometry.coordinates;
        destination = { latitude, longitude };
        destinationName = nearest.properties.name;
      } else {
        const feature = await findFeatureByName(destinationName);
        if (!feature) {
          // Never silently route somewhere the caller did not ask for. Name the
          // closest alternative so they can retry deliberately.
          const nearby = await findFeaturesNearby({ origin: body.origin, radiusKm: 200, limit: 1 });
          const suggestion = nearby[0]?.properties.name;
          throw HttpError.notFound(
            `No harbour matching "${destinationName}" is in the reference dataset.` +
              (suggestion
                ? ` The nearest one is "${suggestion}" — pass that name, or "nearest", to route there.`
                : ' No harbour is within 200 km of the origin either.'),
          );
        }
        const [longitude, latitude] = feature.geometry.coordinates;
        destination = { latitude, longitude };
        destinationName = feature.properties.name;
      }
    }

    if (!destination) {
      throw HttpError.badRequest('A destination could not be resolved');
    }

    const result = await planRoute({
      origin: body.origin,
      destination,
      destinationName,
      speedKmh: body.speedKmh,
      preferCalm: body.preferCalm,
    });

    if (!result.ok) {
      throw HttpError.badRequest(result.reason);
    }

    res.json({ route: result.plan });
  }),
);
