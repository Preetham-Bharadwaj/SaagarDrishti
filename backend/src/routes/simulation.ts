import { SIMULATION_SCENARIOS } from '@saagardrishti/shared';
import { Router } from 'express';
import { z } from 'zod';

import { env } from '../config/env';
import { simulateGeofence } from '../services/geofenceSimulation';
import { asyncRoute } from '../utils/asyncRoute';
import { HttpError } from '../utils/httpError';
import { parseOrThrow } from '../utils/validate';

/**
 * The geofencing demonstration. Takes the name of a scenario and nothing else:
 * no position, area or warning can be put in from outside.
 */
export const simulationRouter: Router = Router();

const Body = z.object({ scenario: z.enum(SIMULATION_SCENARIOS) }).strict();

simulationRouter.post(
  '/geofence',
  asyncRoute(async (req, res) => {
    // Not mounted in production (see routes/index.ts); refused here as well.
    if (env.isProduction) throw HttpError.notFound('Not found');
    const { scenario } = parseOrThrow(Body, req.body);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ simulation: await simulateGeofence(scenario) });
  }),
);
