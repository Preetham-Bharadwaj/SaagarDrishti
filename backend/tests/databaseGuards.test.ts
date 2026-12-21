import { afterEach, describe, expect, it } from 'vitest';

import { databaseName, testDatabaseUrl } from './helpers/testDatabase';
import { identityProblems, urlProblems } from '../src/db/assertTestDatabase';

/**
 * The two rules that keep tests and local demonstrations away from a real
 * database. Both were missing pieces once: two suites wrote to whatever
 * TEST_DATABASE_URL named, and CI skipped 36 tests on a database called "ci".
 */

const LOCAL = 'postgresql://postgres@127.0.0.1:5432/saagar_phase8c1_test';

describe('the database a test may use', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('is only one whose name says test', () => {
    process.env.REQUIRE_DATABASE_TESTS = '';
    process.env.TEST_DATABASE_URL = 'postgresql://u:p@127.0.0.1:5432/saagardrishti';
    expect(testDatabaseUrl('x')).toBeNull();
    process.env.TEST_DATABASE_URL = 'postgresql://u:p@127.0.0.1:5432/ci';
    expect(testDatabaseUrl('x')).toBeNull();
    process.env.TEST_DATABASE_URL = LOCAL;
    expect(testDatabaseUrl('x')).toBe(LOCAL);
  });

  it('reads "test" in the database, not in the user or the host', () => {
    process.env.REQUIRE_DATABASE_TESTS = '';
    process.env.TEST_DATABASE_URL = 'postgresql://test:test@test.example:5432/production';
    expect(testDatabaseUrl('x')).toBeNull();
    expect(databaseName('postgresql://a@b/c%20test')).toBe('c test');
    expect(databaseName('not a url')).toBeNull();
  });

  it('fails instead of skipping when CI requires the database tests', () => {
    process.env.REQUIRE_DATABASE_TESTS = 'true';
    delete process.env.TEST_DATABASE_URL;
    expect(() => testDatabaseUrl('accounts')).toThrow(/accounts.*not set/);
    process.env.TEST_DATABASE_URL = 'postgresql://ci:ci@localhost:5432/ci';
    expect(() => testDatabaseUrl('accounts')).toThrow(/without "test"/);
    process.env.TEST_DATABASE_URL = LOCAL;
    expect(testDatabaseUrl('accounts')).toBe(LOCAL);
  });
});

describe('the check before a local migration or import', () => {
  it('passes a local test database that is the one expected', () => {
    expect(urlProblems(LOCAL, 'saagar_phase8c1_test', LOCAL)).toEqual([]);
    expect(urlProblems(LOCAL, 'saagar_phase8c1_test', undefined)).toEqual([]);
  });

  it('refuses a hosted database, whatever it is called', () => {
    const hosted =
      'postgresql://postgres.abc:secret@aws-0-eu-central-1.pooler.supabase.com:5432/test';
    const problems = urlProblems(hosted, 'test', undefined);
    expect(problems).toContain('the host is not this computer');
    expect(problems).toContain('the URL names Supabase');
    // Never repeats the URL, and so never the password in it.
    expect(problems.join(' ')).not.toMatch(/secret|pooler/);
  });

  it('refuses a real local database, another test database and two different URLs', () => {
    expect(
      urlProblems('postgresql://postgres@127.0.0.1/saagardrishti', 'saagardrishti', undefined),
    ).toContain('the database name does not contain "test"');
    expect(urlProblems(LOCAL, 'saagar_test', undefined)).toContain(
      'the database is not the one expected',
    );
    expect(urlProblems(LOCAL, undefined, undefined)).toContain('EXPECT_DATABASE is not set');
    expect(
      urlProblems(LOCAL, 'saagar_phase8c1_test', 'postgresql://postgres@127.0.0.1/saagar_test'),
    ).toContain('TEST_DATABASE_URL and DATABASE_URL point at different places');
  });

  it('believes the server over the URL', () => {
    const good = {
      database: 'saagar_phase8c1_test',
      serverAddress: '127.0.0.1',
      serverPort: 5432,
      version: '16.9',
      postgis: '3.7.0',
    };
    expect(identityProblems(good, 'saagar_phase8c1_test')).toEqual([]);
    expect(identityProblems({ ...good, serverAddress: null }, 'saagar_phase8c1_test')).toEqual([]);
    expect(
      identityProblems({ ...good, serverAddress: '10.0.0.5' }, 'saagar_phase8c1_test'),
    ).toContain('the server is not answering on a loopback address');
    expect(identityProblems({ ...good, database: 'postgres' }, 'saagar_phase8c1_test')).toContain(
      'the server is serving another database',
    );
    expect(identityProblems({ ...good, postgis: null }, 'saagar_phase8c1_test')).toContain(
      'PostGIS is not available',
    );
  });
});
