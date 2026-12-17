import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

import { env } from '../config/env';
import { logger } from '../utils/logger';

export const pool = new Pool({
  connectionString: env.database.url,
  max: env.database.poolMax,
  // Without the provider's CA the connection is encrypted but not verified;
  // server.ts says so at start-up.
  ssl: env.database.ssl
    ? env.database.sslCa
      ? { ca: env.database.sslCa, rejectUnauthorized: true }
      : { rejectUnauthorized: false }
    : undefined,
  // Fail fast when the database is down instead of hanging the request.
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 30_000,
});

/**
 * Idle clients can emit errors (for example when the database restarts).
 * Without this listener Node would treat it as an unhandled 'error' event and
 * crash the process.
 */
pool.on('error', (error) => {
  logger.error({ err: error }, 'Unexpected error on idle PostgreSQL client');
});

export async function query<T extends QueryResultRow>(
  text: string,
  params: ReadonlyArray<unknown> = [],
): Promise<QueryResult<T>> {
  const startedAt = Date.now();
  const result = await pool.query<T>(text, params as unknown[]);
  logger.debug(
    { durationMs: Date.now() - startedAt, rows: result.rowCount },
    'Executed SQL statement',
  );
  return result;
}

/** Runs `fn` inside a transaction, rolling back on any error. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      logger.error({ err: rollbackError }, 'Failed to roll back transaction');
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Node reports a refused connection as an AggregateError whose own message is
 * empty and whose stack lists every address it tried — several screens of
 * output for the ordinary case of "the database is not running". This reduces
 * it to the one line that tells you what to do.
 */
export function describeDbError(error: unknown): string {
  if (error instanceof AggregateError) {
    const first = error.errors.find((candidate): candidate is Error => candidate instanceof Error);
    const code = (first as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ECONNREFUSED') {
      return 'connection refused — the database is not running';
    }
    return first?.message ?? 'connection failed';
  }
  if (error instanceof Error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ECONNREFUSED'
      ? 'connection refused — the database is not running'
      : error.message;
  }
  return String(error);
}

export interface DatabaseHealth {
  database: 'up' | 'down';
  postgis: 'up' | 'down';
  postgisVersion: string | null;
}

/** Never throws — the health endpoint must answer even when the database is gone. */
export async function checkDatabaseHealth(): Promise<DatabaseHealth> {
  try {
    const result = await query<{ postgis_version: string | null }>(
      `SELECT extversion AS postgis_version
         FROM pg_extension
        WHERE extname = 'postgis'`,
    );
    const version = result.rows[0]?.postgis_version ?? null;
    return {
      database: 'up',
      postgis: version ? 'up' : 'down',
      postgisVersion: version,
    };
  } catch (error) {
    logger.warn({ reason: describeDbError(error) }, 'Database health check failed');
    return { database: 'down', postgis: 'down', postgisVersion: null };
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}
