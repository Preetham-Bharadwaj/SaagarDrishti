import { FAMILY_RULES } from '@saagardrishti/shared';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';

import {
  comeLater,
  endTrip,
  familyReady,
  sayHome,
  shareTrip,
  viewTrip,
} from '../services/familyService';
import { asyncRoute } from '../utils/asyncRoute';
import { HttpError } from '../utils/httpError';
import { parseOrThrow } from '../utils/validate';

/** Keys travel in the body, never in an address: addresses are logged. */
export const familyRouter: Router = Router();

/** Only for new links: "I'm back safe" is never to be refused for this. */
const shareLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(new HttpError(429, 'RATE_LIMITED', 'Too many trips shared. Try again in an hour.'));
  },
});

const BackBy = z
  .string()
  .datetime({ offset: true })
  .transform((text) => new Date(text))
  .refine((time) => time.getTime() >= Date.now() + FAMILY_RULES.shortestMs - 60_000, {
    message: 'The return time must be ahead',
  })
  .refine((time) => time.getTime() <= Date.now() + FAMILY_RULES.longestMs + 60_000, {
    message: 'The return time is too far ahead',
  });

const Key = z.string().min(1).max(100);
const ShareBody = z.object({
  name: z.string().trim().min(1).max(FAMILY_RULES.nameMax).nullable().default(null),
  harbour: z.string().trim().min(1).max(FAMILY_RULES.harbourMax),
  zone: z
    .object({
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
    })
    .nullable()
    .default(null),
  backBy: BackBy,
});
const ViewBody = z.object({ viewKey: Key });
const OwnerBody = z.object({ ownerKey: Key });
const LaterBody = OwnerBody.extend({ backBy: BackBy });

familyRouter.get(
  '/ready',
  asyncRoute(async (_req, res) => {
    res.json({ ready: await familyReady() });
  }),
);

familyRouter.post(
  '/trips',
  shareLimiter,
  asyncRoute(async (req, res) => {
    res.status(201).json(await shareTrip(parseOrThrow(ShareBody, req.body ?? {})));
  }),
);

familyRouter.post(
  '/view',
  asyncRoute(async (req, res) => {
    const { viewKey } = parseOrThrow(ViewBody, req.body ?? {});
    res.json({ trip: await viewTrip(viewKey) });
  }),
);

familyRouter.post(
  '/home',
  asyncRoute(async (req, res) => {
    const { ownerKey } = parseOrThrow(OwnerBody, req.body ?? {});
    res.json({ trip: await sayHome(ownerKey) });
  }),
);

familyRouter.post(
  '/later',
  asyncRoute(async (req, res) => {
    const { ownerKey, backBy } = parseOrThrow(LaterBody, req.body ?? {});
    res.json({ trip: await comeLater(ownerKey, backBy) });
  }),
);

familyRouter.post(
  '/end',
  asyncRoute(async (req, res) => {
    const { ownerKey } = parseOrThrow(OwnerBody, req.body ?? {});
    await endTrip(ownerKey);
    res.json({ ok: true });
  }),
);
