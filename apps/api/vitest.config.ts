import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // The config module validates the environment at import time, so the tests
    // supply a complete one. No test here opens a database connection.
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/saagardrishti_test',
    },
    testTimeout: 10_000,
  },
});
