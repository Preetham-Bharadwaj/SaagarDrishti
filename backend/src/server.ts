import type { Server } from 'node:http';

import { createApp } from './app';
import { env } from './config/env';
import { answerWithin, checkDatabaseHealth, closePool, warmPool } from './db/pool';
import { startAlertPoller, stopAlertPoller } from './jobs/alertPoller';
import { listFeatures } from './services/geoService';
import { warmPlaces } from './services/placeService';
import { hasInternationalBoundary, listZoneGeometries } from './services/zoneService';
import { logger } from './utils/logger';

const SHUTDOWN_TIMEOUT_MS = 10_000;

/** Settings that are fine on a laptop and wrong on a public server. */
function reportRiskySettings(): void {
  if (!env.isProduction) {
    logger.warn('Development mode: set NODE_ENV=production before anyone else can reach this');
  } else if (env.trustProxy === 0) {
    logger.warn('TRUST_PROXY is off: behind a proxy, every user shares one rate limit');
  }
  if (env.auth.usingDevelopmentSecret) {
    logger.warn('JWT_SECRET is not set: everyone is signed out when the API restarts');
  }
  if (env.database.ssl && !env.database.sslCa) {
    logger.warn('DATABASE_SSL_CA is not set: the database server is not verified');
  }
  if (env.corsOrigins.includes('*')) {
    logger.warn('CORS_ORIGINS=* cannot carry the chat cookie: signed-out chats will not work');
  }
}

/** Longer than the slowest honest read of the hosted database, and not for ever. */
const DATABASE_ANSWER_MS = 60_000;

async function start(): Promise<void> {
  reportRiskySettings();
  answerWithin(DATABASE_ANSWER_MS);
  const app = createApp();

  const server: Server = app.listen(env.port, env.host, () => {
    logger.info(
      { host: env.host, port: env.port, env: env.nodeEnv },
      `SaagarDrishti API listening on http://${env.host}:${env.port}`,
    );
  });

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      logger.fatal({ port: env.port }, 'Port is already in use — set API_PORT to a free port');
    } else {
      logger.fatal({ err: error }, 'HTTP server error');
    }
    process.exit(1);
  });

  // Reported, never fatal: the API still serves /health while the DB is down.
  const health = await checkDatabaseHealth();
  if (health.database === 'up' && health.postgis === 'up') {
    logger.info({ postgis: health.postgisVersion }, 'Database ready');
  } else if (health.database === 'up') {
    logger.warn('Connected to PostgreSQL, but the PostGIS extension is missing — run migrations');
  } else {
    logger.warn(
      'Database unreachable — check DATABASE_URL in backend/.env (local PostgreSQL or Supabase), then run "npm run db:migrate". See docs/SETUP.md.',
    );
  }

  // Only poll once the database can actually store what comes back.
  if (health.database === 'up') {
    void warmPool()
      // Tables that hardly change, so that the first question finds them read.
      .then(() => Promise.all([listFeatures({ limit: 500 }), hasInternationalBoundary()]))
      .then(() => listZoneGeometries())
      .then(warmPlaces)
      .catch(() => undefined);
    startAlertPoller();
  } else {
    logger.warn('Alert poller not started: the database is unreachable');
  }

  let shuttingDown = false;

  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down');
    stopAlertPoller();

    // Hard stop if connections refuse to drain.
    const timer = setTimeout(() => {
      logger.error('Graceful shutdown timed out — forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();

    server.close((closeError) => {
      if (closeError) {
        logger.error({ err: closeError }, 'Error while closing the HTTP server');
      }
      closePool()
        .catch((poolError: unknown) => {
          logger.error({ err: poolError }, 'Error while closing the database pool');
        })
        .finally(() => {
          clearTimeout(timer);
          process.exit(closeError ? 1 : 0);
        });
    });
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'Unhandled promise rejection');
  });

  process.on('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'Uncaught exception — exiting');
    process.exit(1);
  });
}

start().catch((error: unknown) => {
  logger.fatal({ err: error }, 'Failed to start the API');
  process.exit(1);
});
