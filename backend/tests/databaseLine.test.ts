import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { testDatabaseUrl } from './helpers/testDatabase';

/**
 * A connection that breaks. On 25 December 2026 one that fell while the warnings were
 * being saved ended the whole API: a connection lent out for a transaction had nobody
 * listening for its 'error', and Node stops a process for that. Vitest fails a file on
 * an error nobody hears, so these tests fail if the listener is ever lost again.
 */
const url = testDatabaseUrl('databaseLine');
const usable = url !== null;
if (usable) process.env.DATABASE_URL = url;

const { answerWithin, connectionLost, pool, query, withTransaction } =
  await import('../src/db/pool');

const pidOf = async (ask: (text: string) => Promise<{ rows: unknown[] }>): Promise<number> =>
  ((await ask('SELECT pg_backend_pid() AS pid')).rows[0] as { pid: number }).pid;
const alive = async (): Promise<unknown> => (await query('SELECT 1 AS yes')).rows[0];

describe.skipIf(!usable)('a database connection that breaks', () => {
  afterEach(() => answerWithin(undefined));
  afterAll(() => pool.end());

  it('loses the transaction and nothing else when it falls between two statements', async () => {
    const work = withTransaction(async (client) => {
      const pid = await pidOf((text) => client.query(text));
      await query('SELECT pg_terminate_backend($1)', [pid]);
      await new Promise((resolve) => setTimeout(resolve, 100));
      await client.query('SELECT 1');
    });
    await expect(work).rejects.toThrow();
    expect(await alive()).toEqual({ yes: 1 });
  });

  it('never lends out again a connection that broke', async () => {
    let lost = 0;
    await withTransaction(async (client) => {
      lost = await pidOf((text) => client.query(text));
      await query('SELECT pg_terminate_backend($1)', [lost]);
      await client.query('SELECT 1');
    }).catch(() => undefined);
    const pids = await Promise.all(Array.from({ length: 6 }, () => pidOf((text) => query(text))));
    expect(pids).not.toContain(lost);
  });

  it('asks a plain read again, once, and never a write', async () => {
    const stop = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      await query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid()
            AND query LIKE '%line_test%' AND state = 'active'`,
      );
    };
    const read = query<{ yes: number }>('SELECT 1 AS yes, pg_sleep(0.6) AS line_test');
    await stop();
    expect((await read).rows[0]?.yes).toBe(1);

    const write = query('CREATE TEMPORARY TABLE line_test AS SELECT pg_sleep(0.6)::text AS s');
    const refused = expect(write).rejects.toSatisfy(connectionLost);
    await stop();
    await refused;
  });

  it('gives up on a silent connection inside a transaction too', async () => {
    answerWithin(200);
    const startedAt = Date.now();
    await expect(withTransaction((client) => client.query('SELECT pg_sleep(3)'))).rejects.toThrow(
      'Query read timeout',
    );
    // Not another wait for a ROLLBACK nobody would answer.
    expect(Date.now() - startedAt).toBeLessThan(1500);
    answerWithin(undefined);
    expect(await alive()).toEqual({ yes: 1 });
  });

  it('still rolls back, and keeps the connection, when only the work failed', async () => {
    const before = pool.totalCount;
    await expect(
      withTransaction(async (client) => {
        await client.query('CREATE TEMPORARY TABLE left_behind (n int)');
        throw new Error('no');
      }),
    ).rejects.toThrow('no');
    expect(pool.totalCount).toBeGreaterThanOrEqual(Math.min(before, 1));
    await expect(query('SELECT * FROM left_behind')).rejects.toThrow(/does not exist/);
  });
});
