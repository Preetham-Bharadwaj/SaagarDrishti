import { AsyncLocalStorage } from 'node:async_hooks';

import type { PoolClient, QueryResult, QueryResultRow } from 'pg';

import { assertTestTarget } from './databaseTarget';

/**
 * A private copy of the boundary and community tables for one piece of work, thrown away at
 * the end. The demonstrations run the real queries over invented areas and boats in
 * here, so nothing invented can ever be seen by anybody else.
 *
 * Temporary tables of the same names stand in front of the real ones, on one
 * connection, in a transaction that is always rolled back.
 */
export interface Sandbox {
  client: PoolClient;
  /** One connection answers one statement at a time. */
  query: <T extends QueryResultRow>(
    text: string,
    params?: ReadonlyArray<unknown>,
  ) => Promise<QueryResult<T>>;
}

const current = new AsyncLocalStorage<Sandbox>();

/** The sandbox this code runs in, or null for everybody's own database. */
export const sandbox = (): Sandbox | null => current.getStore() ?? null;

const TABLES = [
  'geo_datasets',
  'geo_dataset_revisions',
  'maritime_zones',
  'maritime_lines',
  // Invented boats go here and nowhere else (`services/zoneSimulation.ts`).
  'community_location_shares',
  'community_reports',
];

export async function inSandbox<T>(
  connect: () => Promise<PoolClient>,
  work: () => Promise<T>,
): Promise<T> {
  // Only ever on this computer's approved test database, whatever the process:
  // checked before connecting, so a refusal opens no connection at all.
  assertTestTarget(process.env);
  const client = await connect();
  let last: Promise<unknown> = Promise.resolve();
  const query: Sandbox['query'] = (text, params = []) => {
    const next = last.then(() => client.query(text, params as unknown[]));
    last = next.catch(() => undefined);
    return next as never;
  };
  try {
    await client.query('BEGIN');
    for (const table of TABLES) {
      await client.query(
        `CREATE TEMPORARY TABLE ${table} (LIKE public.${table} INCLUDING ALL) ON COMMIT DROP`,
      );
    }
    return await current.run({ client, query }, work);
  } finally {
    await last;
    await client.query('ROLLBACK').then(
      () => client.release(),
      // A connection that cannot be rolled back is not given to anybody else.
      (error: Error) => client.release(error),
    );
  }
}
