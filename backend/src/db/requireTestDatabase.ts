/**
 * Import this first in a benchmark or any other script that must only ever
 * touch the local test database:
 *
 *   import '../db/requireTestDatabase';
 *
 * It marks the process as a test process before the configuration is read, so
 * backend/.env is never consulted, and it stops the script unless
 * TEST_DATABASE_URL and EXPECT_DATABASE name an approved local test database.
 * The pool then checks the same again before it is made (`databaseTarget.ts`).
 */
import { assertTestTarget } from './databaseTarget';

process.env.DATABASE_TARGET = 'test';
assertTestTarget(process.env);
