import type { ApiErrorBody } from '@saagardrishti/shared';
import type { ErrorRequestHandler } from 'express';
import { DatabaseError } from 'pg';
import { ZodError } from 'zod';

import { env } from '../config/env';
import { connectionLost, describeDbError } from '../db/pool';
import { HttpError } from '../utils/httpError';
import { logger } from '../utils/logger';

/** PostgreSQL error codes that mean "the database is unreachable". */
const CONNECTION_ERROR_CODES = new Set(['08000', '08003', '08006', '08001', '08004', '57P01']);

function toHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) {
    return error;
  }

  // express.json() rejects malformed bodies with a SyntaxError carrying `body`.
  if (error instanceof SyntaxError && 'body' in error) {
    return HttpError.badRequest('Request body is not valid JSON');
  }

  // Too large, a broken encoding: the body parser says which 4xx it is.
  if (error instanceof Error && 'type' in error && 'status' in error) {
    const { status } = error as Error & { status: unknown };
    if (status === 413) {
      return new HttpError(413, 'VALIDATION_ERROR', 'The request is too large');
    }
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return HttpError.badRequest('The request could not be read');
    }
  }

  if (error instanceof ZodError) {
    return HttpError.badRequest(
      'Request validation failed',
      error.issues.map((issue) => ({
        path: issue.path.join('.') || '(root)',
        message: issue.message,
      })),
    );
  }

  if (error instanceof DatabaseError && error.code && CONNECTION_ERROR_CODES.has(error.code)) {
    return HttpError.databaseUnavailable();
  }

  // A NUL character, which no text column can hold: only ever in a made-up request.
  if (error instanceof DatabaseError && (error.code === '22021' || error.code === '22P05')) {
    return HttpError.badRequest('The text contains an invalid character');
  }

  // Lost on the way, no answer within the limit, or no connection to be had in time.
  if (
    connectionLost(error) ||
    (error instanceof Error &&
      /^(Query read timeout|timeout exceeded when trying to connect)/.test(error.message))
  ) {
    return HttpError.databaseUnavailable();
  }

  // Node surfaces a refused/unreachable socket as a plain Error with a code.
  if (
    error instanceof Error &&
    ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT'].includes((error as NodeJS.ErrnoException).code ?? '')
  ) {
    return HttpError.databaseUnavailable();
  }

  return HttpError.internal();
}

/** The same public wording, for a reply whose headers have already gone out. */
export function describeError(error: unknown): { code: string; message: string } {
  const { code, status, message } = toHttpError(error);
  return { code, message: status >= 500 && env.isProduction ? 'Something went wrong' : message };
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  // Express requires the four-argument signature; delegate if headers are sent.
  if (res.headersSent) {
    next(error);
    return;
  }

  const httpError = toHttpError(error);
  const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : undefined;

  if (httpError.code === 'DATABASE_UNAVAILABLE') {
    // Expected, fully handled, and usually means one forgotten command. One
    // actionable line beats a stack trace per request.
    logger.warn(
      { requestId, reason: describeDbError(error) },
      'Database unreachable — check DATABASE_URL in backend/.env (see docs/SETUP.md)',
    );
  } else if (httpError.status >= 500) {
    logger.error({ err: error, requestId }, 'Unhandled error');
  } else {
    logger.debug({ err: error, requestId }, 'Handled error');
  }

  const body: ApiErrorBody = {
    error: {
      code: httpError.code,
      message:
        httpError.status >= 500 && env.isProduction ? 'Something went wrong' : httpError.message,
      ...(httpError.details ? { details: httpError.details } : {}),
    },
  };

  res.status(httpError.status).json(body);
};
