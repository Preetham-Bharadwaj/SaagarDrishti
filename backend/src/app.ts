import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';

import { env } from './config/env';
import { optionalAuth } from './middleware/auth';
import { errorHandler } from './middleware/errorHandler';
import { notFound } from './middleware/notFound';
import { rateLimiter } from './middleware/rateLimiter';
import { requestLogger } from './middleware/requestLogger';
import { apiRouter } from './routes';
import { healthRouter } from './routes/health';
import { logger } from './utils/logger';

export function createApp(): Express {
  const app = express();

  // Only trust proxy headers when deployed behind one; otherwise an attacker
  // could spoof X-Forwarded-For and dodge the rate limiter.
  if (env.trustProxy) {
    app.set('trust proxy', 1);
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
    }),
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(requestLogger);

  app.get('/', (_req, res) => {
    res.json({
      service: 'saagardrishti-api',
      phase: 1,
      docs: '/health',
    });
  });

  app.use(healthRouter);
  app.use('/api', rateLimiter);
  // Attaches req.user when a valid token is present; anonymous use continues.
  app.use('/api', optionalAuth);
  app.use('/api/v1', apiRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
