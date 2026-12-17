/**
 * Minimal forward-only migration runner.
 *
 *   npm run db:migrate            apply every pending migration
 *   npm run db:migrate -- --reset drop the public schema first, then apply all
 *
 * Each file in ./migrations runs inside its own transaction and is recorded in
 * schema_migrations together with a checksum, so an already-applied migration
 * that is later edited is reported instead of silently ignored.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { closePool, pool } from './pool';
import { env } from '../config/env';
import { logger } from '../utils/logger';

// `src/db` and `dist/db` are both one level below the package root.
const MIGRATIONS_DIR = resolve(__dirname, '../../migrations');

interface MigrationFile {
  name: string;
  sql: string;
  checksum: string;
  /** The same file with the other system's line endings: not a change. */
  alsoKnownAs: string[];
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

function loadMigrations(): MigrationFile[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const sql = readFileSync(resolve(MIGRATIONS_DIR, name), 'utf8');
      return {
        name,
        sql,
        checksum: sha256(sql),
        alsoKnownAs: [sha256(sql.replace(/\r\n/g, '\n')), sha256(sql.replace(/\r?\n/g, '\r\n'))],
      };
    });
}

async function ensureMigrationsTable(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       text PRIMARY KEY,
      checksum   text        NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

async function resetSchema(): Promise<void> {
  logger.warn('Dropping and recreating the public schema (--reset)');
  await pool.query('DROP SCHEMA public CASCADE');
  await pool.query('CREATE SCHEMA public');
}

async function runMigrations(reset: boolean): Promise<void> {
  if (reset) {
    if (env.isProduction) {
      throw new Error('--reset deletes every table and is refused when NODE_ENV=production');
    }
    await resetSchema();
  }

  await ensureMigrationsTable();

  const applied = await pool.query<{ name: string; checksum: string }>(
    'SELECT name, checksum FROM schema_migrations',
  );
  const appliedByName = new Map(applied.rows.map((row) => [row.name, row.checksum]));

  const migrations = loadMigrations();
  if (migrations.length === 0) {
    logger.warn({ dir: MIGRATIONS_DIR }, 'No migration files found');
    return;
  }

  let pending = 0;

  for (const migration of migrations) {
    const previousChecksum = appliedByName.get(migration.name);

    if (previousChecksum !== undefined) {
      if (![migration.checksum, ...migration.alsoKnownAs].includes(previousChecksum)) {
        throw new Error(
          `Migration "${migration.name}" has already been applied but its contents changed. ` +
            'Add a new migration instead of editing an applied one, or run with --reset in development.',
        );
      }
      continue;
    }

    pending += 1;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(migration.sql);
      await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [
        migration.name,
        migration.checksum,
      ]);
      await client.query('COMMIT');
      logger.info({ migration: migration.name }, 'Applied migration');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw new Error(
        `Migration "${migration.name}" failed: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    } finally {
      client.release();
    }
  }

  logger.info(
    { applied: pending, total: migrations.length },
    pending === 0 ? 'Database already up to date' : 'Migrations complete',
  );
}

async function main(): Promise<void> {
  const reset = process.argv.includes('--reset');
  try {
    await runMigrations(reset);
  } finally {
    await closePool();
  }
}

main().catch((error: unknown) => {
  // The pool is already closed by main()'s finally block.
  logger.error({ err: error }, 'Migration run failed');
  process.exitCode = 1;
});
