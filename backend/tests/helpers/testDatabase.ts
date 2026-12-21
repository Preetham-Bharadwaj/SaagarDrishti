/**
 * The database a test file may write to, or null when there is none.
 *
 * These suites create and delete rows, so only a database whose own name says
 * "test" is ever used: a TEST_DATABASE_URL that points at a real database must
 * not be enough to reach it. Every database suite asks here, so that none can
 * have a weaker rule than the others (two once checked only that a URL was set).
 *
 * Without one the suites are skipped, which is right on a laptop. In CI it is
 * not: with REQUIRE_DATABASE_TESTS=true a missing or refused database fails the
 * file instead, so a run cannot go green with its database tests skipped. (A
 * CI database named "ci" once skipped 36 tests in every run, unnoticed.)
 */
export function testDatabaseUrl(suite: string): string | null {
  const url = process.env.TEST_DATABASE_URL;
  const name = url ? databaseName(url) : null;
  const usable = name !== null && /test/i.test(name);
  if (!usable && process.env.REQUIRE_DATABASE_TESTS === 'true') {
    throw new Error(
      `${suite}: REQUIRE_DATABASE_TESTS is set, but TEST_DATABASE_URL ${
        url ? 'names a database without "test" in its name' : 'is not set'
      }. The suite would have been skipped.`,
    );
  }
  return usable ? (url ?? null) : null;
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
