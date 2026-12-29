import compression from 'compression';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';

import { env } from './config/env';
import { optionalAuth } from './middleware/auth';
import { errorHandler } from './middleware/errorHandler';
import { notFound } from './middleware/notFound';
import { countForecasts, rateLimiter } from './middleware/rateLimiter';
import { sameOriginWrites } from './middleware/requester';
import { requestLogger } from './middleware/requestLogger';
import { apiRouter } from './routes';
import { healthRouter } from './routes/health';
import { logger } from './utils/logger';

export function createApp(): Express {
  const app = express();

  // Only trust proxy headers when deployed behind one; otherwise an attacker
  // could spoof X-Forwarded-For and dodge the rate limiter.
  if (env.trustProxy) {
    app.set('trust proxy', env.trustProxy);
  }
  app.disable('x-powered-by');

  app.use(helmet());

  app.use(
    cors({
      origin(origin, callback) {
        // No Origin header: curl, server-to-server, same-origin.
        if (!origin || env.corsOrigins.includes('*') || env.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        logger.warn({ origin }, 'Blocked cross-origin request');
        callback(null, false);
      },
      // PUT/DELETE: community sharing updates and withdrawals.
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'X-Request-Id', 'Authorization'],
      exposedHeaders: ['X-Request-Id'],
      maxAge: 86_400,
      // The anonymous credential is a cookie. Never with `*`: any site could
      // then read a visitor's chats.
      credentials: !env.corsOrigins.includes('*'),
    }),
  );

  // Zones, warnings and outlines are text that shrinks three to eight times, and a
  // phone at sea has a slow line. Not for sign-in replies: a compressed secret beside
  // text a stranger chose can be guessed from its size. An answer told step by step
  // goes out as each line is written, so it is left alone as well.
  app.use(
    compression({
      filter: (req, res) =>
        !req.originalUrl.startsWith('/api/v1/auth') &&
        !String(res.getHeader('Content-Type')).includes('ndjson') &&
        compression.filter(req, res),
    }),
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(requestLogger);

  app.get('/', (_req, res) => {
    res.json({
      service: 'saagardrishti-api',
      docs: '/health',
    });
  });

  app.use(healthRouter);
  app.use('/api', rateLimiter);
  app.use('/api', sameOriginWrites);
  // Attaches req.user when a valid token is present; anonymous use continues.
  app.use('/api', optionalAuth);
  app.use('/api', countForecasts);
  app.use('/api/v1', apiRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
