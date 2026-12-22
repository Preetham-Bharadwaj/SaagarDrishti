import { relative } from 'node:path';

/**
 * Which database a test, a benchmark, the geofencing demonstration or a test
 * migration may use, decided before any connection exists.
 *
 * Why it is here: on 21 December 2026 four throw-away scripts that ran the
 * demonstration were started without the local test database in their
 * environment. `config/env.ts` filled the gap from `backend/.env`, so they
 * connected to the hosted database. (Each failed on its second statement
 * inside a transaction that was rolled back; see docs/PHASE_8C1_VERIFICATION.md.)
 * Three things made that possible, and each is closed here:
 *
 * - any script could read `backend/.env`: now only the entry points that run
 *   the real application or its maintenance do (`mayReadEnvFiles`);
 * - the pool was made for whatever URL it was given: in a test process it is
 *   made only for an approved local test database (`testTargetRefusal`);
 * - the demonstration's sandbox ran on any database: now only on that one.
 *
 * This file imports nothing of the application, so the configuration module can
 * use it before it has read anything.
 */

export type DatabaseEnv = Readonly<Record<string, string | undefined>>;

export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
]);

const DEFAULT_PORT = '5432';

/** Options in a URL that would send the driver somewhere other than its host part. */
const REDIRECTING_OPTIONS = ['host', 'hostaddr', 'port', 'dbname', 'database'];

/**
 * The scripts allowed to fill a missing setting from `backend/.env`, by their
 * path below `src/` (or `dist/` once built). Everything else, a test worker or
 * a throw-away script included, gets only its own environment.
 */
const ENV_FILE_ENTRY_POINTS: ReadonlySet<string> = new Set([
  'server',
  'db/migrate',
  'db/seed',
  'db/seedGeo',
  'db/importBoundaries',
  'db/importLocations',
  'db/importLocations',
  'db/buildPlaces',
  'llm/listModels',
]);

/** A process that has named a test database, or runs the test suite, works only on one. */
export function testTargetWanted(environment: DatabaseEnv): boolean {
  return (
    environment.NODE_ENV === 'test' ||
    environment.DATABASE_TARGET === 'test' ||
    Boolean(environment.TEST_DATABASE_URL) ||
    Boolean(environment.EXPECT_DATABASE)
  );
}

/**
 * Whether `backend/.env` may be read: never in a test process (the files hold
 * the real database), and otherwise only by an entry point on the list.
 */
export function mayReadEnvFiles(
  environment: DatabaseEnv,
  entryPath: string | undefined,
  packageRoot: string,
): boolean {
  if (testTargetWanted(environment) || !entryPath) return false;
  const entry = relative(packageRoot, entryPath)
    .replace(/\\/g, '/')
    .replace(/\.(?:[cm]?[jt]s)$/, '');
  const match = /^(?:src|dist)\/(.+)$/.exec(entry);
  return match !== null && ENV_FILE_ENTRY_POINTS.has(match[1]!);
}

/**
 * Everything wrong with one URL as a test database. Only fixed sentences: the
 * URL itself, and so its password, is never repeated.
 */
export function testUrlProblems(
  url: string,
  expected: string | undefined,
  expectedPort: string | undefined = DEFAULT_PORT,
): string[] {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return ['the database URL cannot be read as a URL'];
  }
  const problems: string[] = [];
  if (!/^postgres(?:ql)?:$/.test(parsed.protocol)) {
    problems.push('the URL is not a PostgreSQL address');
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname)) problems.push('the host is not this computer');
  if (/supabase/i.test(url)) problems.push('the URL names Supabase');
  if (REDIRECTING_OPTIONS.some((option) => parsed.searchParams.has(option))) {
    problems.push('the URL changes its host, port or database in its options');
  }
  if ((parsed.port || DEFAULT_PORT) !== (expectedPort || DEFAULT_PORT)) {
    problems.push('the port is not the one expected');
  }
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!/test/i.test(name)) problems.push('the database name does not contain "test"');
  if (expected && name !== expected) problems.push('the database is not the one expected');
  return problems;
}

/**
 * Everything wrong with this process's configuration as a test process. Empty
 * means: TEST_DATABASE_URL and EXPECT_DATABASE are both set and agree, the URL is
 * this computer's, on the expected port, and DATABASE_URL (if set) is the same.
 */
export function testTargetProblems(environment: DatabaseEnv): string[] {
  const problems: string[] = [];
  const testUrl = environment.TEST_DATABASE_URL;
  if (!testUrl) problems.push('TEST_DATABASE_URL is not set');
  if (!environment.EXPECT_DATABASE) problems.push('EXPECT_DATABASE is not set');
  if (testUrl && environment.DATABASE_URL && environment.DATABASE_URL !== testUrl) {
    problems.push('TEST_DATABASE_URL and DATABASE_URL point at different places');
  }
  if (environment.DATABASE_SSL === 'true') problems.push('DATABASE_SSL is on');
  if (testUrl) {
    problems.push(
      ...testUrlProblems(testUrl, environment.EXPECT_DATABASE, environment.EXPECT_DATABASE_PORT),
    );
  }
  return problems;
}

/** Thrown, or returned by a closed pool, instead of connecting. */
export class UnsafeDatabaseError extends Error {
  readonly code = 'UNSAFE_DATABASE';

  constructor(problems: readonly string[]) {
    super(`Refused to connect to the database: ${problems.join('; ')}.`);
    this.name = 'UnsafeDatabaseError';
  }
}

/** Null when this is not a test process, or when its test database is acceptable. */
export function testTargetRefusal(environment: DatabaseEnv): UnsafeDatabaseError | null {
  if (!testTargetWanted(environment)) return null;
  const problems = testTargetProblems(environment);
  return problems.length > 0 ? new UnsafeDatabaseError(problems) : null;
}

/**
 * For code that only ever belongs on a test database, whatever the process:
 * the demonstration's sandbox and the benchmarks.
 */
export function assertTestTarget(environment: DatabaseEnv): void {
  const problems = testTargetProblems(environment);
  if (problems.length > 0) throw new UnsafeDatabaseError(problems);
}
