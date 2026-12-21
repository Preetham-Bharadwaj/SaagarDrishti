import { testTargetProblems } from '../../src/db/databaseTarget';

/**
 * The database a test file may write to, or null when there is none.
 *
 * These suites create and delete rows, so only this computer's database, named
 * in EXPECT_DATABASE and with "test" in its name, is ever used: a
 * TEST_DATABASE_URL that points at a real database must not be enough to reach it. Every database suite asks here, so that none can
 * have a weaker rule than the others (two once checked only that a URL was set).
 *
 * Without one the suites are skipped, which is right on a laptop. In CI it is
 * not: with REQUIRE_DATABASE_TESTS=true a missing or refused database fails the
 * file instead, so a run cannot go green with its database tests skipped. (A
 * CI database named "ci" once skipped 36 tests in every run, unnoticed.)
 */
export function testDatabaseUrl(suite: string): string | null {
  const url = process.env.TEST_DATABASE_URL;
  // The same rules as the pool itself (src/db/databaseTarget.ts): this
  // computer, the expected port, the approved name, one URL.
  const problems = url ? testTargetProblems(process.env) : [];
  if ((!url || problems.length > 0) && process.env.REQUIRE_DATABASE_TESTS === 'true') {
    throw new Error(
      `${suite}: REQUIRE_DATABASE_TESTS is set, but ${
        url
          ? `the test database was refused: ${problems.join('; ')}`
          : 'TEST_DATABASE_URL is not set'
      }. The suite would have been skipped.`,
    );
  }
  return url && problems.length === 0 ? url : null;
}

/** The database part of a connection URL; null when it cannot be read. */
export function databaseName(url: string): string | null {
  try {
    const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
    return name === '' ? null : name;
  } catch {
    return null;
  }
}
