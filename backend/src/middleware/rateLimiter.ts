import { isIP } from 'node:net';

import rateLimit, { type RateLimitExceededEventHandler } from 'express-rate-limit';
import type { Request, RequestHandler } from 'express';

import { env } from '../config/env';
import { onAllowance, PLACES_PER_VISITOR } from '../utils/forecastAllowance';
import { HttpError } from '../utils/httpError';

/**
 * The person asking. The website passes requests on from Vercel's own addresses,
 * which change from one request to the next and are shared by strangers: counted by
 * those, one guesser had many allowances and an innocent user was locked out. Vercel
 * writes the visitor's address first in X-Forwarded-For and drops what the visitor
 * put there. Without the website in front (TRUST_PROXY below 2) Express knows it.
 */
function visitorOf(req: Request): string {
  const first =
    Number(req.app.get('trust proxy')) >= 2
      ? req.get('x-forwarded-for')?.split(',')[0]?.trim()
      : undefined;
  return first && isIP(first) ? first : senderOf(req);
}

/** Whoever connected: one of Vercel's addresses, or a caller who left the website out. */
const senderOf = (req: Request): string => req.ip ?? 'unknown';

/**
 * A caller who leaves the website out can put any name in that header, so what one
 * sender may ask for is limited as well, with room for the visitors who share it.
 */
const VISITORS_PER_SENDER = 10;

const tooMany =
  (message: string): RateLimitExceededEventHandler =>
  (_req, _res, next) =>
    next(new HttpError(429, 'RATE_LIMITED', message));

/** So many requests in a time for each visitor. */
export function visitorLimiter(windowMs: number, limit: number, message: string): RequestHandler[] {
  const handler = tooMany(message);
  return [
    rateLimit({
      windowMs,
      limit: limit * VISITORS_PER_SENDER,
      standardHeaders: false,
      legacyHeaders: false,
      keyGenerator: senderOf,
      handler,
    }),
    rateLimit({
      windowMs,
      limit,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      keyGenerator: visitorOf,
      handler,
    }),
  ];
}

/** Applied to the /api surface. Health checks stay unlimited. */
export const rateLimiter: RequestHandler[] = visitorLimiter(
  env.rateLimit.windowMs,
  env.rateLimit.max,
  'Too many requests. Please slow down and try again shortly.',
);

/**
 * Questions and routes, on top of the general limit. One of these sets several
 * agents, a model with a daily allowance and the outside sources to work, where a
 * page's other requests are one stored list each. The number leaves room for a
 * harbour behind one mobile tower.
 */
export const heavyWorkLimiter: RequestHandler[] = visitorLimiter(
  60_000,
  env.rateLimit.maxHeavy,
  'Too many questions at once. Please wait a minute and try again.',
);

/** Counts the forecasts a request asks for against its visitor (`forecastAllowance.ts`). */
export const countForecasts: RequestHandler = (req, _res, next) =>
  onAllowance(
    [
      { key: `visitor:${visitorOf(req)}`, places: PLACES_PER_VISITOR },
      { key: `sender:${senderOf(req)}`, places: PLACES_PER_VISITOR * 2 },
    ],
    next,
  );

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
    handler: tooMany('Too many updates. Please wait a little and try again.'),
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
    return typeof id === 'string' ? `watch:${id.slice(0, 40)}` : `ip:${visitorOf(req)}`;
  },
  handler: tooMany('Too many safety checks. The next one will run shortly.'),
});
