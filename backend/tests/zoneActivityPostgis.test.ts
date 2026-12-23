/**
 * The boats near fishing zones on real PostGIS, and the ten demonstrations. Every boat
 * is invented and lives in a sandbox that is rolled back.
 */
import { SUPPORTED_LOCALES, ZONE_SCENARIOS, type GeoPoint } from '@saagardrishti/shared';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { testDatabaseUrl } from './helpers/testDatabase';

const url = testDatabaseUrl('zoneActivityPostgis');
const usable = url !== null;
if (usable) process.env.DATABASE_URL = url;

const { createApp } = await import('../src/app');
const { env } = await import('../src/config/env');
const { answerWithin, pool, query } = await import('../src/db/pool');
const { referenceQuery } = await import('../src/db/referenceQuery');
const { inSandbox } = await import('../src/db/sandbox');
const { activityAroundZones } = await import('../src/services/communityService');
const { simulateZones } = await import('../src/services/zoneSimulation');

afterAll(() => pool.end());

const A: GeoPoint = { latitude: 14.125, longitude: 69.125 };
const B: GeoPoint = { latitude: 14.625, longitude: 69.125 };
const ZONES = [
  { id: 'a', point: A },
  { id: 'b', point: B },
];
const VIEWER = '00000000-0000-4000-8000-000000000001';

const put = (at: GeoPoint, count: number, minutesAgo = 2, expired = false) =>
  query<{ user_id: string }>(
    `INSERT INTO community_location_shares
       (user_id, position, accuracy_m, consented_at, updated_at, expires_at)
     SELECT gen_random_uuid(), ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, 20,
            now() - interval '3 hours', now() - make_interval(mins => $4),
            CASE WHEN $5 THEN now() - interval '1 minute' ELSE now() + interval '1 hour' END
       FROM generate_series(1, $3) RETURNING user_id`,
    [at.longitude, at.latitude, count, minutesAgo, expired],
  );
const report = (user: string, at: GeoPoint, category = 'ROUGH_SEA') =>
  query(
    `INSERT INTO community_reports (user_id, category, description, position, expires_at)
     VALUES ($1, $2, 'TEST report', ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography,
             now() + interval '2 hours')`,
    [user, category, at.longitude, at.latitude],
  );
const read = (viewer: string | null = null) =>
  activityAroundZones(ZONES, { from: new Date() }, viewer);
const sandbox = <T>(work: () => Promise<T>): Promise<T> => inSandbox(() => pool.connect(), work);

describe.skipIf(!usable)('boats near zones on PostGIS', () => {
  it('counts what may be published and compares it', () =>
    sandbox(async () => {
      await put(A, 12);
      await put(B, 4);
      const result = await read();
      expect(result.get('a')).toMatchObject({ level: 'higher', boats: 12 });
      expect(result.get('b')).toMatchObject({ level: 'lower', boats: 4 });
    }));

  it('gives a group of two exactly what it gives for nobody', () =>
    sandbox(async () => {
      await put(A, 12);
      const nobody = await read();
      await put(B, 2);
      expect([...(await read())]).toEqual([...nobody]);
    }));

  it('leaves out positions that ran out, are old, or were withdrawn', () =>
    sandbox(async () => {
      await put(A, 12);
      await put(B, 4, 2, true);
      await put(B, 4, 45);
      expect((await read()).get('b')?.boats).toBeNull();
      const { rows } = await put(B, 3);
      expect((await read()).get('b')?.boats).toBe(3);
      // Turning sharing off deletes the row, so the group falls under the limit at once.
      await query('DELETE FROM community_location_shares WHERE user_id = $1', [rows[0]!.user_id]);
      expect((await read()).get('b')).toMatchObject({ level: 'insufficient', boats: null });
    }));

  it('does not count the one asking', () =>
    sandbox(async () => {
      const { rows } = await put(B, 3);
      expect((await read(rows[0]!.user_id)).get('b')?.boats).toBeNull();
    }));

  it('keeps one position per boat, however often it is sent', () =>
    sandbox(async () => {
      const { rows } = await put(B, 3);
      await expect(
        query(
          `INSERT INTO community_location_shares
             SELECT * FROM community_location_shares WHERE user_id = $1`,
          [rows[0]!.user_id],
        ),
      ).rejects.toThrow();
    }).catch((error: unknown) => {
      // The refused insert ends the transaction, which is what the sandbox does anyway.
      expect(String(error)).toMatch(/aborted|duplicate/);
    }));

  it('counts a report repeated by one person once, and never as a boat', () =>
    sandbox(async () => {
      await report(VIEWER, B);
      await report(VIEWER, B);
      await report('00000000-0000-4000-8000-000000000002', B);
      const near = (await read()).get('b');
      expect(near).toMatchObject({ boats: null, reports: { ROUGH_SEA: 2 } });
      await query('DELETE FROM community_reports');
      expect((await read()).get('b')?.reports).toEqual({});
      // Nothing about who reported or shared leaves the service.
      expect(JSON.stringify(near)).not.toContain('00000000');
    }));

  it('looks at the same circle whatever the length of the line', () =>
    sandbox(async () => {
      // Boats 30 km along the coast from the nearest point, still beside a long line.
      await put({ latitude: A.latitude - 0.27, longitude: A.longitude }, 9);
      expect((await read()).get('a')?.boats).toBeNull();
    }));
});

describe.skipIf(!usable)('the ten demonstrations', () => {
  it.each(ZONE_SCENARIOS)('%s holds everything it claims', async (id) => {
    const simulation = await simulateZones(id, 'en');
    expect(simulation.label).toBe('SIMULATION — NOT LIVE MARINE DATA');
    expect(simulation.checks.length).toBeGreaterThan(0);
    expect(simulation.checks.filter(({ ok }) => !ok)).toEqual([]);
    for (const frame of simulation.frames) {
      expect(frame.answer).not.toMatch(/[{}]|\bquiet\b|\bempty\b/);
      // Invented boats never make a trip recommended.
      expect(frame.trip?.verdict).toBe('not_verified');
      if (frame.route) expect(frame.route.path.length).toBeGreaterThan(1);
    }
  });

  it.each(SUPPORTED_LOCALES.map(({ code }) => code))('answers in %s', async (locale) => {
    const { frames, checks } = await simulateZones('comparable', locale);
    expect(checks.every(({ ok }) => ok)).toBe(true);
    if (locale !== 'en') expect(frames[0]?.answer).not.toMatch(/boats|zone/i);
  });

  it('leaves nothing behind', async () => {
    const count = async () =>
      (await query<{ n: number }>('SELECT count(*)::int AS n FROM community_location_shares'))
        .rows[0]?.n;
    const before = await count();
    await simulateZones('new_activity', 'en');
    expect(await count()).toBe(before);
  });

  it('answers only known scenarios, and nothing in production', async () => {
    const app = createApp();
    const post = (body: object) => request(app).post('/api/v1/simulation/zones').send(body);
    expect((await post({ scenario: 'no_reports' })).status).toBe(200);
    expect((await post({ scenario: 'other' })).status).toBe(400);
    expect((await post({ scenario: 'no_reports', boats: 99 })).status).toBe(400);
    const production = vi.spyOn(env, 'isProduction', 'get' as never);
    try {
      production.mockReturnValue(true as never);
      expect((await post({ scenario: 'no_reports' })).status).toBe(404);
    } finally {
      production.mockRestore();
    }
  });
});

describe.runIf(usable)('a database read that gets no answer', () => {
  it('fails for everybody who shares it, and the next one is asked anew', async () => {
    const statement = 'SELECT 1 AS n, pg_sleep($1)';
    answerWithin(200);
    try {
      const shared = [1, 2].map(() => referenceQuery(statement, [3], 60_000));
      for (const result of await Promise.allSettled(shared)) {
        expect(result.status).toBe('rejected');
      }
      // Its connection is not handed to the next one, and nothing of it is remembered.
      expect((await query<{ n: number }>('SELECT 2 AS n')).rows).toEqual([{ n: 2 }]);
      answerWithin(undefined);
      expect((await referenceQuery<{ n: number }>(statement, [0], 60_000)).rows[0]?.n).toBe(1);
      expect((await referenceQuery<{ n: number }>(statement, [3], 60_000)).rows[0]?.n).toBe(1);
    } finally {
      answerWithin(undefined);
    }
  });
});
