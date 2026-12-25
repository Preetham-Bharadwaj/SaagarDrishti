import { ROUTE_RULES, type RoutePlanResponse } from '@saagardrishti/shared';
import { Router } from 'express';
import { z } from 'zod';

import { heavyWorkLimiter } from '../middleware/rateLimiter';
import { assessRoutes, leadingOption } from '../services/routeService';
import { asyncRoute } from '../utils/asyncRoute';
import { parseOrThrow } from '../utils/validate';

export const routeRouter: Router = Router();

const PointSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const harbourId = z.string().regex(UUID, 'must be a harbour id');
/** A phone clock may run a little fast. */
const CLOCK_SLACK_MS = 300_000;

const PlanBody = z
  .object({
    origin: PointSchema,
    originSource: z.enum(['gps', 'manual']).optional(),
    locatedAt: z.iso
      .datetime()
      .refine((value) => Date.parse(value) <= Date.now() + CLOCK_SLACK_MS, 'is in the future')
      .optional(),
    accuracyM: z.number().min(0).max(10_000_000).optional(),
    departureHarbourId: harbourId.optional(),
    destinationType: z.enum(['fishing_zone', 'harbour', 'marine_point']).optional(),
    destinationId: z.string().trim().min(1).max(200).optional(),
    destination: PointSchema.optional(),
    /** Name of a seeded harbour, or "nearest", when no place is given. */
    destinationName: z.string().trim().min(3).max(80).optional(),
    mode: z.enum(['outbound', 'return']).optional(),
    departAt: z.iso
      .datetime()
      .refine(
        (value) =>
          Date.parse(value) >= Date.now() - CLOCK_SLACK_MS &&
          Date.parse(value) <= Date.now() + ROUTE_RULES.maxDepartureHours * 3_600_000,
        `must be between now and ${ROUTE_RULES.maxDepartureHours} hours ahead`,
      )
      .optional(),
    /** Below this a trip outlasts the forecast; above it is no fishing boat. */
    speedKmh: z.number().min(3).max(80).optional(),
    maxWaveHeightM: z.number().min(0.3).max(10).optional(),
    draftM: z.number().positive().max(20).optional(),
    /** Also look for a path through calmer water. */
    preferCalm: z.boolean().optional(),
    homeHarbourId: harbourId.optional(),
    alsoHarbourId: harbourId.optional(),
  })
  .refine(
    (value) =>
      value.mode === 'return' ||
      value.destination !== undefined ||
      value.destinationName !== undefined ||
      value.destinationId !== undefined,
    {
      message: 'Provide destination coordinates, a destinationId or a destinationName',
      path: ['destination'],
    },
  )
  .refine(
    (value) =>
      value.destinationType === 'fishing_zone' ||
      value.destinationId === undefined ||
      UUID.test(value.destinationId),
    { message: 'must be a harbour id', path: ['destinationId'] },
  );

routeRouter.post(
  '/plan',
  heavyWorkLimiter,
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(PlanBody, req.body ?? {});
    const result = await assessRoutes(body, req.user?.id ?? null);
    const response: RoutePlanResponse =
      'departureChoices' in result
        ? { route: null, assessment: null, departureChoices: result.departureChoices }
        : {
            route: leadingOption(result.assessment)?.plan ?? null,
            assessment: result.assessment,
          };
    res.json(response);
  }),
);
