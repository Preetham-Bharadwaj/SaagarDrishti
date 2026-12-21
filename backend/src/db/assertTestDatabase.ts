/**
 * Stops unless the database this process would write to is a disposable local
 * test database, and says what it found. Run it before a migration, seed,
 * import or test run that must never reach a real database:
 *
 *   TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/saagar_phase8c1_test \
 *   EXPECT_DATABASE=saagar_phase8c1_test npm run db:assert-test
 *
 * Setting either makes this a test process: like every migration, seed or
 * import run with them, it reads only its own environment, never backend/.env,
 * so what is checked is what they would use. Then the live connection is asked, not only the URL: the database's own name, the
 * address and port the server answers on, its version and PostGIS.
 *
 * Refused: a host that is not this computer or a port other than
 * EXPECT_DATABASE_PORT (5432), anything that names Supabase, a name without
 * "test" in it, a name other than EXPECT_DATABASE, and a TEST_DATABASE_URL that
 * points somewhere else. Credentials are never printed. backend/.env is never
 * read here (see databaseTarget.ts).
 */
import { Client } from 'pg';

import { testTargetProblems } from './databaseTarget';
import { env } from '../config/env';

export interface DatabaseIdentity {
  database: string;
  /** Null when connected over a local socket. */
  serverAddress: string | null;
  serverPort: number | null;
  version: string;
  postgis: string | null;
}

/**
 * Everything wrong with the URL alone, before anything is connected to: the
 * same rules as every test process (`databaseTarget.ts`).
 */
export function urlProblems(
  url: string,
  expected: string | undefined,
  testUrl: string | undefined,
): string[] {
  return testTargetProblems({
    DATABASE_URL: url,
    TEST_DATABASE_URL: testUrl ?? url,
    EXPECT_DATABASE: expected,
    EXPECT_DATABASE_PORT: process.env.EXPECT_DATABASE_PORT,
  });
}

/** Everything wrong with what the server says about itself. */
export function identityProblems(identity: DatabaseIdentity, expected: string): string[] {
  const problems: string[] = [];
  if (identity.database !== expected) problems.push('the server is serving another database');
  const address = identity.serverAddress;
  if (address !== null && !/^(127\.|::1$)/.test(address)) {
    problems.push('the server is not answering on a loopback address');
  }
  if (identity.postgis === null) problems.push('PostGIS is not available');
  return problems;
}

async function identify(url: string): Promise<DatabaseIdentity> {
  // Never over TLS: nothing on this computer needs it, and DATABASE_SSL from
  // backend/.env (meant for the hosted database) must not change this check.
  const client = new Client({ connectionString: url, ssl: false, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    const { rows } = await client.query<{
      database: string;
      address: string | null;
      port: number | null;
      version: string;
      postgis: string | null;
    }>(
      `SELECT current_database() AS database,
              host(inet_server_addr()) AS address,
              inet_server_port() AS port,
              current_setting('server_version') AS version,
              (SELECT coalesce(e.extversion, a.default_version)
                 FROM pg_available_extensions a
                 LEFT JOIN pg_extension e ON e.extname = a.name
                WHERE a.name = 'postgis') AS postgis`,
    );
    const row = rows[0]!;
    return {
      database: row.database,
      serverAddress: row.address,
      serverPort: row.port,
      version: row.version,
      postgis: row.postgis,
    };
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const url = env.database.url;
  const expected = process.env.EXPECT_DATABASE;
  const before = testTargetProblems({
    ...process.env,
    DATABASE_URL: url,
    DATABASE_SSL: String(env.database.ssl),
  });
  if (before.length > 0) throw new Error(`Refused: ${before.join('; ')}.`);
  const identity = await identify(url);
  console.log(
    [
      `database        ${identity.database}`,
      `server address  ${identity.serverAddress ?? 'local socket'}`,
      `server port     ${identity.serverPort ?? '-'}`,
      `PostgreSQL      ${identity.version}`,
      `PostGIS         ${identity.postgis ?? 'not available'}`,
    ].join('\n'),
  );
  const after = identityProblems(identity, expected!);
  if (after.length > 0) throw new Error(`Refused: ${after.join('; ')}.`);
  console.log('OK: a disposable local test database.');
}

if (require.main === module) {
  main().catch((error: unknown) => {
    // Only our own sentences, or the driver's: neither carries the URL.
    console.error(error instanceof Error ? error.message : 'The check failed');
    process.exitCode = 1;
  });
}
