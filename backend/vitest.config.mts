import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // The config module validates the environment at import time, so the tests
    // supply a complete one. No test opens a
    // database connection, except safetyPostgis when TEST_DATABASE_URL is set.
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/saagardrishti_test',
    },
    testTimeout: 10_000,
    hookTimeout: 30_000,
  },
});
