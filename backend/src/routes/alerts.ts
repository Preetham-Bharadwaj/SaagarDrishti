import { Router } from 'express';
import { z } from 'zod';

import {
  alertFeedStatus,
  countAlertsBySeverity,
  findAlertsNear,
  listActiveAlerts,
  refreshAlerts,
} from '../services/alertService';
import { requireOperator } from '../middleware/auth';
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
    const [alerts, bySeverity, feed] = await Promise.all([
      listActiveAlerts(limit),
      countAlertsBySeverity(),
      alertFeedStatus(),
    ]);
    res.json({ alerts, bySeverity, feed });
  }),
);

alertsRouter.get(
  '/nearby',
  asyncRoute(async (req, res) => {
    const { lat, lon, radiusKm, limit, includeUnlocated } = parseOrThrow(NearbyQuery, req.query);
    // An empty list means "none" only if the feed was read, so say whether it was.
    const [alerts, feed] = await Promise.all([
      findAlertsNear({ latitude: lat, longitude: lon }, radiusKm, { limit, includeUnlocated }),
      alertFeedStatus(),
    ]);
    res.json({ alerts, feed });
  }),
);

/**
 * Pulls the official feed on demand; the poller does this on a schedule too.
 * For the operator: anyone else could use us to hammer NDMA's server.
 */
alertsRouter.post(
  '/refresh',
  requireOperator,
  asyncRoute(async (_req, res) => {
    const result = await refreshAlerts();
    res.status(result.status === 'failed' ? 503 : 200).json(result);
  }),
);
