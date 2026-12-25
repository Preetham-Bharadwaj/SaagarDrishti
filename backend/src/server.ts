import type { Server } from 'node:http';

import { createApp } from './app';
import { env } from './config/env';
import { answerWithin, checkDatabaseHealth, closePool, warmPool } from './db/pool';
import { startAlertPoller, stopAlertPoller } from './jobs/alertPoller';
import { listActiveAlerts } from './services/alertService';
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

/** How soon a database that could not be reached at the start is tried again. */
const DATABASE_RETRY_MS = 30_000;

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

  // The website and the host's own proxy keep connections open between requests. Node
  // closes an idle one after five seconds, and a request sent at that very moment is
  // lost: the user sees an error the API never knew of. So the proxy closes first.
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      logger.fatal({ port: env.port }, 'Port is already in use — set API_PORT to a free port');
    } else {
      logger.fatal({ err: error }, 'HTTP server error');
    }
    process.exit(1);
  });

  let shuttingDown = false;
  let retry: NodeJS.Timeout | undefined;

  // Reported, never fatal: the API still serves /health while the DB is down.
  const useDatabase = async (first: boolean): Promise<void> => {
    const health = await checkDatabaseHealth();
    if (shuttingDown) return;
    if (health.database === 'up' && health.postgis === 'up') {
      logger.info({ postgis: health.postgisVersion }, 'Database ready');
    } else if (health.database === 'up') {
      logger.warn('Connected to PostgreSQL, but the PostGIS extension is missing — run migrations');
    } else if (first) {
      logger.warn(
        'Database unreachable — check DATABASE_URL in backend/.env (local PostgreSQL or Supabase), then run "npm run db:migrate". See docs/SETUP.md.',
      );
    }

    // Only poll once the database can actually store what comes back. Until then it is
    // tried again: a hosted database that was waking up when the API started once meant
    // that no warning was read until somebody restarted the API.
    if (health.database !== 'up') {
      if (first) logger.warn('Alert poller not started yet: the database is unreachable');
      retry = setTimeout(() => void useDatabase(false), DATABASE_RETRY_MS);
      return;
    }
    void warmPool()
      // Tables that hardly change, so that the first question finds them read.
      .then(() => Promise.all([listFeatures({ limit: 500 }), hasInternationalBoundary()]))
      .then(() => listZoneGeometries())
      .then(warmPlaces)
      .then(() => listActiveAlerts())
      .catch(() => undefined);
    startAlertPoller();
  };
  await useDatabase(true);

  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down');
    stopAlertPoller();
    clearTimeout(retry);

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
