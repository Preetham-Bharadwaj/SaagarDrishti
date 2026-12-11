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
