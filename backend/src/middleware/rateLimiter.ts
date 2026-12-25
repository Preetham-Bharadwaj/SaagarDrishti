import rateLimit from 'express-rate-limit';
import type { RequestHandler } from 'express';

import { env } from '../config/env';
import { HttpError } from '../utils/httpError';

/** Per-IP limiter applied to the /api surface. Health checks stay unlimited. */
export const rateLimiter: RequestHandler = rateLimit({
  windowMs: env.rateLimit.windowMs,
  limit: env.rateLimit.max,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(
      new HttpError(
        429,
        'RATE_LIMITED',
        'Too many requests. Please slow down and try again shortly.',
      ),
    );
  },
});

/**
 * Questions and routes, by address, on top of the general limit. One of these
 * sets several agents, a model with a daily allowance and the outside sources
 * to work, where a page's other requests are one stored list each. The number
 * leaves room for a harbour behind one mobile tower.
 */
export const heavyWorkLimiter: RequestHandler = rateLimit({
  windowMs: 60_000,
  limit: env.rateLimit.maxHeavy,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(
      new HttpError(
        429,
        'RATE_LIMITED',
        'Too many questions at once. Please wait a minute and try again.',
      ),
    );
  },
});

/**
 * Per-account limiter for community writes. Keyed on the signed-in user, not
 * the IP: boats behind one harbour's shared mobile tower would otherwise
 * exhaust each other's allowance. Must run after `requireAuth`.
 */
export function userWriteLimiter(windowMs: number, limit: number): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => `user:${req.user?.id ?? 'anonymous'}`,
    handler: (_req, _res, next) => {
      next(
        new HttpError(429, 'RATE_LIMITED', 'Too many updates. Please wait a little and try again.'),
      );
    },
  });
}

/**
 * Safety checks, per watch rather than per IP, for the same reason: boats in
 * one harbour share an address. A watch asks about once every 45 seconds, and
 * a fast boat near a boundary every 15. A first check has no watch yet, so it
 * can only be counted by address, with room for a harbour setting out together.
 */
export const safetyCheckLimiter: RequestHandler = rateLimit({
  windowMs: 60_000,
  limit: (req) =>
    typeof (req.body as { monitorId?: unknown } | undefined)?.monitorId === 'string' ? 12 : 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const id = (req.body as { monitorId?: unknown } | undefined)?.monitorId;
    return typeof id === 'string' ? `watch:${id.slice(0, 40)}` : `ip:${req.ip ?? 'unknown'}`;
  },
  handler: (_req, _res, next) => {
    next(
      new HttpError(429, 'RATE_LIMITED', 'Too many safety checks. The next one will run shortly.'),
    );
  },
});
