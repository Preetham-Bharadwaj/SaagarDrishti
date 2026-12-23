import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

import { testTargetRefusal, type UnsafeDatabaseError } from './databaseTarget';
import { sandbox } from './sandbox';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { MEASURING, noteTiming } from '../utils/turnTiming';

/**
 * In a test process (the suite, a benchmark, the demonstration, a test
 * migration) the database is checked before any pool exists: only this
 * computer's approved test database is connected to. Otherwise the pool is a
 * closed one that refuses every request, so a missing or wrong setting can
 * never become a connection to a real database. The application itself is
 * unaffected: it is not a test process.
 */
const refusal = testTargetRefusal({
  ...process.env,
  DATABASE_URL: env.database.url,
  DATABASE_SSL: String(env.database.ssl),
});

function closedPool(reason: UnsafeDatabaseError): Pool {
  const refuse = (): Promise<never> => Promise.reject(reason);
  const closed = {
    connect: refuse,
    query: refuse,
    end: () => Promise.resolve(),
    on: () => closed,
    totalCount: 0,
    idleCount: 0,
    waitingCount: 0,
  };
  return closed as unknown as Pool;
}

export const pool: Pool = refusal
  ? closedPool(refusal)
  : new Pool({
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
      // Opening a connection to a hosted database takes seconds, so one that is
      // idle between two questions is kept.
      idleTimeoutMillis: 5 * 60_000,
      keepAlive: true,
    });

// The reason only: fixed sentences, never the URL.
if (refusal) logger.warn({ reason: refusal.message }, 'No database connection will be made');

/**
 * Idle clients can emit errors (for example when the database restarts).
 * Without this listener Node would treat it as an unhandled 'error' event and
 * crash the process.
 */
pool.on('error', (error) => {
  logger.error({ err: error }, 'Unexpected error on idle PostgreSQL client');
});

/**
 * A hosted pooler takes a fixed number of connections from all servers together
 * (15 on Supabase's free plan). While one restarts, its old ones still count.
 */
const FULL_WAIT_MS = 400;

/**
 * How long one statement may go unanswered. A connection to a hosted database can die
 * without a word, and a read on it then waits for ever: the boundary lines are shared by
 * everybody who asks, so one such read left every page without them until a restart.
 * Past the limit the statement fails and its connection is thrown away.
 *
 * Set by the server only: an import or a migration may rightly take minutes.
 */
let answerWithinMs: number | undefined;
export function answerWithin(ms: number | undefined): void {
  answerWithinMs = ms;
}

/** Names a statement in the timings: its first table, never its values. */
const tableOf = (text: string): string =>
  /\b(?:from|into|update)\s+([a-z_]+)/i.exec(text)?.[1]?.toLowerCase() ?? 'other';

export async function query<T extends QueryResultRow>(
  text: string,
  params: ReadonlyArray<unknown> = [],
): Promise<QueryResult<T>> {
  const apart = sandbox();
  if (apart) return apart.query<T>(text, params);
  const startedAt = Date.now();
  const statement = {
    text,
    values: params as unknown[],
    ...(answerWithinMs === undefined ? {} : { query_timeout: answerWithinMs }),
  };
  const result = await pool.query<T>(statement).catch(async (error: unknown) => {
    // No connection was given, so nothing was run: asking again is safe.
    if (!/max clients reached/i.test(describeDbError(error))) throw error;
    await new Promise((resolve) => setTimeout(resolve, FULL_WAIT_MS));
    return pool.query<T>(statement);
  });
  const sent = MEASURING ? JSON.stringify(result.rows).length : 0;
  noteTiming('sql', tableOf(text), 'ok', startedAt, sent);
  logger.debug(
    { durationMs: Date.now() - startedAt, rows: result.rowCount },
    'Executed SQL statement',
  );
  return result;
}

/** Runs `fn` inside a transaction, rolling back on any error. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  // Already in one, which is never committed.
  const apart = sandbox();
  if (apart) return fn(apart.client);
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

/**
 * Opens a few connections before anybody asks. Each takes over a second to a
 * hosted database, and the first question needs several at the same moment.
 */
export async function warmPool(connections = 5): Promise<void> {
  const wanted = Math.min(connections, env.database.poolMax);
  await Promise.allSettled(
    Array.from({ length: wanted }, () => pool.query('SELECT pg_sleep(0.2)')),
  );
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
