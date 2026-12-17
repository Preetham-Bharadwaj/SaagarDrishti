import { randomUUID } from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';

import { logger } from '../utils/logger';

/**
 * Tags every request with an id (echoed as X-Request-Id) and logs a single
 * line when the response finishes.
 */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const requestId = req.header('x-request-id') ?? randomUUID();
  const startedAt = process.hrtime.bigint();

  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const payload = {
      requestId,
      method: req.method,
      path: req.originalUrl,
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
