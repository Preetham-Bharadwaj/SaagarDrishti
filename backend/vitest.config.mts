import { defineConfig } from 'vitest/config';

/**
 * The suites reach a database only through TEST_DATABASE_URL. A DATABASE_URL
 * that says otherwise is a conflicting setup: refused before any test starts,
 * never settled by picking one. Without TEST_DATABASE_URL the workers are given
 * a placeholder, and the pool refuses to connect to it (src/db/databaseTarget.ts).
 */
const testUrl = process.env.TEST_DATABASE_URL;
if (testUrl && process.env.DATABASE_URL && process.env.DATABASE_URL !== testUrl) {
  throw new Error('DATABASE_URL and TEST_DATABASE_URL point at different places: not running.');
}

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // The config module validates the environment at import time, so the tests
    // supply a complete one. backend/.env is never read in a test process.
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: testUrl ?? 'postgresql://test:test@127.0.0.1:5432/not_configured_test',
    },
    testTimeout: 10_000,
    hookTimeout: 30_000,
  },
});
