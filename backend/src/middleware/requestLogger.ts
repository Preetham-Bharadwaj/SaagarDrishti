import { randomUUID } from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';

import { logger } from '../utils/logger';

/** A caller's own id is kept only if it is plainly an id, not log text. */
const readRequestId = (req: Request): string => {
  const given = req.header('x-request-id');
  return given && /^[\w-]{1,64}$/.test(given) ? given : randomUUID();
};

/**
 * The path without its query, which carries the boat's position, and without
 * the id of a safety watch, which opens it.
 */
const loggedPath = (req: Request): string =>
  (req.originalUrl.split('?')[0] ?? '').replace(/(\/monitors\/)[^/]+/, '$1…');

/**
 * Tags every request with an id (echoed as X-Request-Id) and logs a single
 * line when the response finishes.
 */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const requestId = readRequestId(req);
  const startedAt = process.hrtime.bigint();

  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const payload = {
      requestId,
      method: req.method,
      path: loggedPath(req),
      status: res.statusCode,
      durationMs: Number(durationMs.toFixed(1)),
    };

    if (res.statusCode >= 500) {
      logger.error(payload, 'Request failed');
    } else if (res.statusCode >= 400) {
      logger.warn(payload, 'Request rejected');
    } else {
      logger.info(payload, 'Request completed');
    }
  });

  next();
}
