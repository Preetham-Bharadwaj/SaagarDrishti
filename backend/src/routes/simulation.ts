import {
  SIMULATION_CLEARANCES,
  SIMULATION_GPS_ACCURACIES,
  SIMULATION_SCENARIOS,
  SUPPORTED_LOCALES,
  ZONE_SCENARIOS,
  type SimulationClearance,
  type SimulationGpsAccuracy,
} from '@saagardrishti/shared';
import { Router } from 'express';
import { z } from 'zod';

import { env } from '../config/env';
import { simulateGeofence } from '../services/geofenceSimulation';
import { simulateZones } from '../services/zoneSimulation';
import { asyncRoute } from '../utils/asyncRoute';
import { HttpError } from '../utils/httpError';
import { parseOrThrow } from '../utils/validate';

/**
 * The geofencing demonstration. Takes the name of a scenario and two fixed
 * settings, nothing else: no position, area or warning can be put in from outside.
 */
export const simulationRouter: Router = Router();

const Body = z
  .object({
    scenario: z.enum(SIMULATION_SCENARIOS),
    // One of the demonstration settings, never a number of the caller's own.
    clearanceM: z
      .union(SIMULATION_CLEARANCES.map((metres) => z.literal(metres)) as never)
      .optional(),
    // The simulated boat's GPS error, again only one of the fixed settings.
    gpsAccuracyM: z
      .union(SIMULATION_GPS_ACCURACIES.map((metres) => z.literal(metres)) as never)
      .optional(),
  })
  .strict();

simulationRouter.post(
  '/geofence',
  asyncRoute(async (req, res) => {
    // Not mounted in production (see routes/index.ts); refused here as well.
    if (env.isProduction) throw HttpError.notFound('Not found');
    const { scenario, clearanceM, gpsAccuracyM } = parseOrThrow(Body, req.body) as {
      scenario: (typeof SIMULATION_SCENARIOS)[number];
      clearanceM?: SimulationClearance;
      gpsAccuracyM?: SimulationGpsAccuracy;
    };
    res.setHeader('Cache-Control', 'no-store');
    res.json({ simulation: await simulateGeofence(scenario, clearanceM, gpsAccuracyM) });
  }),
);

const ZonesBody = z
  .object({
    scenario: z.enum(ZONE_SCENARIOS),
    locale: z
      .enum(SUPPORTED_LOCALES.map(({ code }) => code) as [string, ...string[]])
      .default('en'),
  })
  .strict();

/** Choosing between fishing zones by other boats, with invented zones and boats. */
simulationRouter.post(
  '/zones',
  asyncRoute(async (req, res) => {
    if (env.isProduction) throw HttpError.notFound('Not found');
    const { scenario, locale } = parseOrThrow(ZonesBody, req.body);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ simulation: await simulateZones(scenario, locale) });
  }),
);
