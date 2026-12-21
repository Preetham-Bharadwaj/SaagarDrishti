import { SAFETY_RULES, TRACK_FIXES } from '@saagardrishti/shared';
import { Router } from 'express';
import { z } from 'zod';

import { safetyCheckLimiter } from '../middleware/rateLimiter';
import * as monitor from '../services/safetyMonitor';
import { asyncRoute } from '../utils/asyncRoute';
import { parseOrThrow } from '../utils/validate';

/**
 * The safety watch. Works without an account, like the rest of the app: a
 * watch started while signed in answers only to that account, an anonymous
 * one only to whoever holds its random id.
 */
export const safetyRouter: Router = Router();

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const monitorId = z.string().regex(UUID_PATTERN, 'monitorId must be a UUID');

const Point = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

const CheckBody = z
  .object({
    monitorId: monitorId.optional(),
    position: Point,
    source: z.enum(['gps', 'manual']),
    accuracyM: z.number().min(0).max(10_000_000).optional(),
    locatedAt: z.iso
      .datetime()
      // A phone clock may run a little fast; a position from the future is a fault.
      .refine(
        (value) => Date.parse(value) <= Date.now() + SAFETY_RULES.positionMaxAgeMs,
        'locatedAt is in the future',
      )
      .optional(),
    headingDeg: z.number().min(0).max(360).optional(),
    speedKmh: z.number().min(0).max(200).optional(),
    mode: z.enum(['shore', 'sea']).optional(),
    forecastHours: z.number().int().min(3).max(48).optional(),
    destination: Point.optional(),
    route: z
      .array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]))
      .min(2)
      .max(1000)
      .optional(),
    // Read for this one check and dropped with it.
    track: z
      .array(Point.extend({ accuracyM: z.number().min(0).max(10_000_000), at: z.iso.datetime() }))
      .max(TRACK_FIXES)
      .optional(),
  })
  .refine((body) => body.source === 'manual' || body.locatedAt !== undefined, {
    message: 'A GPS position needs the time it was measured',
    path: ['locatedAt'],
  });

const MonitorParams = z.object({ id: monitorId });
const AlertParams = MonitorParams.extend({
  alertId: z.string().regex(/^[\w.-]{1,160}$/, 'Not an alert id'),
});

safetyRouter.post(
  '/check',
  safetyCheckLimiter,
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(CheckBody, req.body ?? {});
    res.setHeader('Cache-Control', 'no-store');
    res.json(await monitor.runSafetyCheck(body, req.user?.id ?? null));
  }),
);

safetyRouter.get(
  '/monitors/:id',
  asyncRoute(async (req, res) => {
    const { id } = parseOrThrow(MonitorParams, req.params);
    res.json(await monitor.getMonitorStatus(id, req.user?.id ?? null));
  }),
);

safetyRouter.get(
  '/monitors/:id/alerts',
  asyncRoute(async (req, res) => {
    const { id } = parseOrThrow(MonitorParams, req.params);
    res.json(await monitor.listMonitorAlerts(id, req.user?.id ?? null));
  }),
);

safetyRouter.post(
  '/monitors/:id/alerts/:alertId/acknowledge',
  asyncRoute(async (req, res) => {
    const { id, alertId } = parseOrThrow(AlertParams, req.params);
    res.json({
      alert: await monitor.acknowledgeMonitorAlert(id, alertId, req.user?.id ?? null),
    });
  }),
);

// Stopping must always work, so it has no limiter of its own.
safetyRouter.delete(
  '/monitors/:id',
  asyncRoute(async (req, res) => {
    const { id } = parseOrThrow(MonitorParams, req.params);
    await monitor.stopMonitor(id, req.user?.id ?? null);
    res.status(204).end();
  }),
);
