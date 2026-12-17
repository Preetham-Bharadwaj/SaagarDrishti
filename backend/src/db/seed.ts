/**
 * Applies every SQL file in ./seeds, in filename order.
 *
 *   npm run db:seed
 *
 * Seed files must be idempotent (use ON CONFLICT) so the command can be run
 * as often as needed without duplicating rows.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { closePool, pool } from './pool';
import { logger } from '../utils/logger';

const SEEDS_DIR = resolve(__dirname, '../../seeds');

async function runSeeds(): Promise<void> {
  const files = readdirSync(SEEDS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  if (files.length === 0) {
    logger.warn({ dir: SEEDS_DIR }, 'No seed files found');
    return;
  }

  for (const file of files) {
    const sql = readFileSync(resolve(SEEDS_DIR, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('COMMIT');
      logger.info({ seed: file }, 'Applied seed');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw new Error(
        `Seed "${file}" failed: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    } finally {
      client.release();
    }
  }

  const { rows } = await pool.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM coastal_features',
  );
  logger.info({ coastalFeatures: rows[0]?.count ?? '0' }, 'Seeding complete');
}

async function main(): Promise<void> {
  try {
    await runSeeds();
  } finally {
    await closePool();
  }
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'Seed run failed');
  process.exitCode = 1;
});
