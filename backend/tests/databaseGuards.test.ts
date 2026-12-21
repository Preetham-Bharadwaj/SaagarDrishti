import { afterEach, describe, expect, it, vi } from 'vitest';

import { databaseName, testDatabaseUrl } from './helpers/testDatabase';
import { identityProblems, urlProblems } from '../src/db/assertTestDatabase';
import {
  mayReadEnvFiles,
  testTargetProblems,
  testTargetRefusal,
  testTargetWanted,
} from '../src/db/databaseTarget';

/**
 * The rules that keep tests, benchmarks and the demonstration away from a real
 * database. Each was a missing piece once: two suites wrote to whatever
 * TEST_DATABASE_URL named, CI skipped 36 tests on a database called "ci", and
 * four throw-away scripts reached the hosted database through backend/.env.
 *
 * Nothing here connects to anything: `pg` and `dotenv` are replaced by spies
 * wherever a real one could be reached.
 */

const LOCAL = 'postgresql://postgres@127.0.0.1:5432/saagar_phase8c1_test';
/** Made up, in the shape of the hosted database's address. Never connected to. */
/** Checked by shape: after `vi.resetModules` the class is another copy of itself. */
const REFUSED = { name: 'UnsafeDatabaseError', code: 'UNSAFE_DATABASE' };
const HOSTED =
  'postgresql://postgres.abc:secret@aws-0-ap-south-1.pooler.supabase.com:5432/postgres';

describe('the database a test may use', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  /** A complete, consistent test setup for one URL. */
  const use = (url: string, expected = 'saagar_phase8c1_test'): void => {
    process.env.TEST_DATABASE_URL = url;
    process.env.DATABASE_URL = url;
    process.env.EXPECT_DATABASE = expected;
    delete process.env.DATABASE_SSL;
    delete process.env.EXPECT_DATABASE_PORT;
  };

  it('is only one whose name says test', () => {
    process.env.REQUIRE_DATABASE_TESTS = '';
    use('postgresql://u:p@127.0.0.1:5432/saagardrishti', 'saagardrishti');
    expect(testDatabaseUrl('x')).toBeNull();
    use('postgresql://u:p@127.0.0.1:5432/ci', 'ci');
    expect(testDatabaseUrl('x')).toBeNull();
    use(LOCAL);
    expect(testDatabaseUrl('x')).toBe(LOCAL);
  });

  it('reads "test" in the database, not in the user or the host', () => {
    process.env.REQUIRE_DATABASE_TESTS = '';
    use('postgresql://test:test@test.example:5432/production', 'production');
    expect(testDatabaseUrl('x')).toBeNull();
    expect(databaseName('postgresql://a@b/c%20test')).toBe('c test');
    expect(databaseName('not a url')).toBeNull();
  });

  it('needs the approved name too, and one URL', () => {
    process.env.REQUIRE_DATABASE_TESTS = '';
    use(LOCAL);
    delete process.env.EXPECT_DATABASE;
    expect(testDatabaseUrl('x')).toBeNull();
    use(LOCAL, 'saagar_test');
    expect(testDatabaseUrl('x')).toBeNull();
    use(LOCAL);
    process.env.DATABASE_URL = 'postgresql://postgres@127.0.0.1:5432/saagar_test';
    expect(testDatabaseUrl('x')).toBeNull();
  });

  it('fails instead of skipping when CI requires the database tests', () => {
    process.env.REQUIRE_DATABASE_TESTS = 'true';
    delete process.env.TEST_DATABASE_URL;
    expect(() => testDatabaseUrl('accounts')).toThrow(/accounts.*not set/);
    use('postgresql://ci:ci@localhost:5432/ci', 'ci');
    expect(() => testDatabaseUrl('accounts')).toThrow(/does not contain "test"/);
    use(HOSTED, 'postgres');
    expect(() => testDatabaseUrl('accounts')).toThrow(/host is not this computer/);
    use(LOCAL);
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

describe('a test process and its database', () => {
  const good = {
    TEST_DATABASE_URL: LOCAL,
    DATABASE_URL: LOCAL,
    EXPECT_DATABASE: 'saagar_phase8c1_test',
  };

  it("accepts this computer's approved test database", () => {
    expect(testTargetProblems(good)).toEqual([]);
    expect(testTargetProblems({ ...good, DATABASE_URL: undefined })).toEqual([]);
    expect(testTargetRefusal({ ...good, NODE_ENV: 'test' })).toBeNull();
  });

  it('refuses a missing destination or approved name', () => {
    expect(testTargetProblems({})).toEqual([
      'TEST_DATABASE_URL is not set',
      'EXPECT_DATABASE is not set',
    ]);
    expect(testTargetProblems({ ...good, EXPECT_DATABASE: undefined })).toContain(
      'EXPECT_DATABASE is not set',
    );
  });

  it('refuses the hosted database, a remote host, another port and a redirecting option', () => {
    const hosted = testTargetProblems({
      TEST_DATABASE_URL: HOSTED,
      DATABASE_URL: HOSTED,
      EXPECT_DATABASE: 'postgres',
    });
    expect(hosted).toEqual(
      expect.arrayContaining(['the host is not this computer', 'the URL names Supabase']),
    );
    expect(hosted.join(' ')).not.toMatch(/secret|pooler|abc/);
    const remote = 'postgresql://app@db.example.org:5432/saagar_phase8c1_test';
    expect(
      testTargetProblems({ ...good, TEST_DATABASE_URL: remote, DATABASE_URL: remote }),
    ).toContain('the host is not this computer');
    // 6543 is the hosted pooler's other port.
    const port = 'postgresql://postgres@127.0.0.1:6543/saagar_phase8c1_test';
    expect(testTargetProblems({ ...good, TEST_DATABASE_URL: port, DATABASE_URL: port })).toContain(
      'the port is not the one expected',
    );
    const redirect = `${LOCAL}?host=db.example.org`;
    expect(
      testTargetProblems({ ...good, TEST_DATABASE_URL: redirect, DATABASE_URL: redirect }),
    ).toContain('the URL changes its host, port or database in its options');
  });

  it('refuses two different URLs and TLS meant for the hosted database', () => {
    expect(testTargetProblems({ ...good, DATABASE_URL: HOSTED })).toContain(
      'TEST_DATABASE_URL and DATABASE_URL point at different places',
    );
    expect(testTargetProblems({ ...good, DATABASE_SSL: 'true' })).toContain('DATABASE_SSL is on');
  });

  it('knows a test process by any of its settings, and the application by none', () => {
    expect(testTargetWanted({ NODE_ENV: 'test' })).toBe(true);
    expect(testTargetWanted({ DATABASE_TARGET: 'test' })).toBe(true);
    expect(testTargetWanted({ TEST_DATABASE_URL: LOCAL })).toBe(true);
    expect(testTargetWanted({ EXPECT_DATABASE: 'saagar_demo_test' })).toBe(true);
    expect(testTargetWanted({ NODE_ENV: 'development', DATABASE_URL: HOSTED })).toBe(false);
    expect(testTargetRefusal({ NODE_ENV: 'production', DATABASE_URL: HOSTED })).toBeNull();
  });
});

describe('backend/.env', () => {
  const root = 'C:/repo/backend';
  const dev = { NODE_ENV: 'development' };

  it('is read by the application and its maintenance scripts only', () => {
    expect(mayReadEnvFiles(dev, `${root}/src/server.ts`, root)).toBe(true);
    expect(mayReadEnvFiles(dev, `${root}/dist/server.js`, root)).toBe(true);
    expect(mayReadEnvFiles(dev, `${root}/src/db/migrate.ts`, root)).toBe(true);
    expect(mayReadEnvFiles(dev, `${root}/dist/db/seedGeo.js`, root)).toBe(true);
  });

  it('is never read by a throw-away script, a benchmark or a test', () => {
    // The script that reached the hosted database in December.
    expect(mayReadEnvFiles(dev, `${root}/zz.mts`, root)).toBe(false);
    expect(mayReadEnvFiles(dev, `${root}/src/db/benchGeofence.ts`, root)).toBe(false);
    expect(mayReadEnvFiles(dev, `${root}/src/db/assertTestDatabase.ts`, root)).toBe(false);
    expect(mayReadEnvFiles(dev, `${root}/node_modules/vitest/dist/worker.js`, root)).toBe(false);
    expect(mayReadEnvFiles(dev, undefined, root)).toBe(false);
    expect(mayReadEnvFiles({ NODE_ENV: 'test' }, `${root}/src/server.ts`, root)).toBe(false);
    expect(mayReadEnvFiles({ TEST_DATABASE_URL: LOCAL }, `${root}/src/db/migrate.ts`, root)).toBe(
      false,
    );
  });

  it('is not opened when the configuration loads in a test process', async () => {
    const config = vi.fn();
    vi.resetModules();
    vi.doMock('dotenv', () => ({ default: { config } }));
    await import('../src/config/env');
    expect(config).not.toHaveBeenCalled();
    vi.doUnmock('dotenv');
  });
});

describe('the pool in a test process', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    vi.doUnmock('pg');
    vi.resetModules();
  });

  /** The pool module, with a `pg` whose Pool records being made and never connects. */
  async function poolWith(environment: Record<string, string | undefined>) {
    process.env = { ...saved, NODE_ENV: 'test', ...environment };
    for (const [key, value] of Object.entries(environment)) {
      if (value === undefined) delete process.env[key];
    }
    const made = vi.fn();
    vi.resetModules();
    vi.doMock('pg', () => ({
      Pool: class {
        constructor() {
          made();
        }
        on(): void {}
      },
      Client: class {},
    }));
    const { pool } = await import('../src/db/pool');
    return { pool, made };
  }

  it('is never made for the hosted database, even when it is named the test one', async () => {
    const { pool, made } = await poolWith({
      TEST_DATABASE_URL: HOSTED,
      DATABASE_URL: HOSTED,
      EXPECT_DATABASE: 'postgres',
      DATABASE_SSL: 'true',
    });
    expect(made).not.toHaveBeenCalled();
    await expect(pool.connect()).rejects.toMatchObject(REFUSED);
    await expect(pool.query('SELECT 1')).rejects.toThrow(/host is not this computer/);
  });

  it('is never made without a test database, or with two that disagree', async () => {
    const missing = await poolWith({ TEST_DATABASE_URL: undefined, EXPECT_DATABASE: undefined });
    expect(missing.made).not.toHaveBeenCalled();
    await expect(missing.pool.query('SELECT 1')).rejects.toThrow(/TEST_DATABASE_URL is not set/);
    const conflict = await poolWith({
      TEST_DATABASE_URL: LOCAL,
      DATABASE_URL: HOSTED,
      EXPECT_DATABASE: 'saagar_phase8c1_test',
    });
    expect(conflict.made).not.toHaveBeenCalled();
    await expect(conflict.pool.connect()).rejects.toThrow(/point at different places/);
  });

  it("is made for this computer's approved test database", async () => {
    const { made } = await poolWith({
      TEST_DATABASE_URL: LOCAL,
      DATABASE_URL: LOCAL,
      EXPECT_DATABASE: 'saagar_phase8c1_test',
      DATABASE_SSL: 'false',
    });
    expect(made).toHaveBeenCalledTimes(1);
  });
});

describe('the demonstration on a database that is not its own', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('refuses before asking for a connection', async () => {
    const { inSandbox } = await import('../src/db/sandbox');
    process.env = { ...saved, DATABASE_URL: HOSTED };
    delete process.env.TEST_DATABASE_URL;
    delete process.env.EXPECT_DATABASE;
    const connect = vi.fn();
    const work = vi.fn();
    await expect(inSandbox(connect, work)).rejects.toMatchObject(REFUSED);
    expect(connect).not.toHaveBeenCalled();
    expect(work).not.toHaveBeenCalled();
  });

  it('answers 409 over HTTP, saying where it does run', async () => {
    const { default: request } = await import('supertest');
    const { createApp } = await import('../src/app');
    delete process.env.TEST_DATABASE_URL;
    delete process.env.EXPECT_DATABASE;
    const response = await request(createApp())
      .post('/api/v1/simulation/geofence')
      .send({ scenario: 'route_around' });
    expect(response.status).toBe(409);
    expect(response.body.error.message).toMatch(/demo:geofencing/);
  }, 60_000);
});
