import { Router } from 'express';
import { z } from 'zod';

import {
  countAlertsBySeverity,
  findAlertsNear,
  listActiveAlerts,
  refreshAlerts,
} from '../services/alertService';
import { asyncRoute } from '../utils/asyncRoute';
import { parseOrThrow } from '../utils/validate';

export const alertsRouter: Router = Router();

const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const NearbyQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().positive().max(1000).default(200),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /** National bulletins carry no polygon but still matter; included by default. */
  includeUnlocated: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
});

alertsRouter.get(
  '/',
  asyncRoute(async (req, res) => {
    const { limit } = parseOrThrow(ListQuery, req.query);
    const [alerts, bySeverity] = await Promise.all([
      listActiveAlerts(limit),
      countAlertsBySeverity(),
    ]);
    res.json({ alerts, bySeverity });
  }),
);

alertsRouter.get(
  '/nearby',
  asyncRoute(async (req, res) => {
    const { lat, lon, radiusKm, limit, includeUnlocated } = parseOrThrow(NearbyQuery, req.query);
    const alerts = await findAlertsNear({ latitude: lat, longitude: lon }, radiusKm, {
      limit,
      includeUnlocated,
    });
    res.json({ alerts });
  }),
);

/** Pulls the official feed on demand; the poller does this on a schedule too. */
alertsRouter.post(
  '/refresh',
  asyncRoute(async (_req, res) => {
    const result = await refreshAlerts();
    res.status(result.status === 'failed' ? 503 : 200).json(result);
  }),
);
