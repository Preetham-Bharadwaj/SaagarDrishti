import { familyState } from '@saagardrishti/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { testDatabaseUrl } from './helpers/testDatabase';

/** "Tell my family", over HTTP on a real database. Every trip here is invented. */
const url = testDatabaseUrl('family');
if (url) process.env.DATABASE_URL = url;

const { createApp } = await import('../src/app');
const { pool, query } = await import('../src/db/pool');
const { purgeFamilyTrips } = await import('../src/services/familyService');
const app = createApp();

const post = (path: string, body: object) => request(app).post(`/api/v1/family${path}`).send(body);
const inHours = (hours: number): string => new Date(Date.now() + hours * 3_600_000).toISOString();
const trip = (over: object = {}) => ({
  name: 'Ravi',
  harbour: 'Malpe Fishing Harbour',
  zone: { latitude: 13.3, longitude: 74.4 },
  backBy: inHours(5),
  ...over,
});

describe('how a shared trip stands', () => {
  const backBy = '2026-12-28T12:00:00Z';
  const at = (minutes: number, homeAt: string | null = null) =>
    familyState({ backBy, homeAt }, Date.parse(backBy) + minutes * 60_000);

  it('is late only half an hour after the time, and home only when it was said', () => {
    expect(at(-1)).toBe('out');
    expect(at(10)).toBe('due');
    expect(at(31)).toBe('late');
    expect(at(60 * 24 * 6)).toBe('late');
    expect(at(31, '2026-12-28T12:20:00Z')).toBe('home');
    const place = { point: { latitude: 13, longitude: 74 }, accuracyM: 9, at: backBy, near: null };
    expect(
      familyState({ backBy, homeAt: null, place: { ...place, ashore: true } }, Date.parse(backBy)),
    ).toBe('ashore');
    expect(
      familyState(
        { backBy, homeAt: null, place: { ...place, ashore: false } },
        Date.parse(backBy) + 40 * 60_000,
      ),
    ).toBe('late');
  });
});

describe.skipIf(!url)('a trip shared with the family', () => {
  beforeAll(async () => {
    await query('DELETE FROM family_trips');
  });
  afterAll(async () => {
    await query('DELETE FROM family_trips');
    await pool.end();
  });

  it('is seen with the link, and closed only from the phone that shared it', async () => {
    const made = await post('/trips', trip()).expect(201);
    const { viewKey, ownerKey } = made.body as { viewKey: string; ownerKey: string };
    const seen = await post('/view', { viewKey }).expect(200);
    expect(seen.body.trip).toMatchObject({
      name: 'Ravi',
      harbour: 'Malpe Fishing Harbour',
      zone: { latitude: 13.3, longitude: 74.4 },
      homeAt: null,
    });
    // The family's key says nothing for him, and his key is not in what they see.
    await post('/home', { ownerKey: viewKey }).expect(404);
    await post('/end', { ownerKey: viewKey }).expect(200);
    await post('/view', { viewKey: ownerKey }).expect(404);
    expect(JSON.stringify(seen.body)).not.toContain(ownerKey);

    const later = inHours(8);
    await post('/later', { ownerKey, backBy: later }).expect(200);
    expect((await post('/view', { viewKey })).body.trip.backBy).toBe(later);

    const home = await post('/home', { ownerKey }).expect(200);
    const again = await post('/home', { ownerKey }).expect(200);
    expect(home.body.trip.homeAt).not.toBeNull();
    expect(again.body.trip.homeAt).toBe(home.body.trip.homeAt);
    // Home is home: it does not become "at sea" again.
    await post('/later', { ownerKey, backBy: inHours(9) }).expect(404);

    await post('/end', { ownerKey }).expect(200);
    await post('/view', { viewKey }).expect(404);
  });

  it('keeps only hashes of the keys', async () => {
    const { body } = await post('/trips', trip({ name: null, zone: null })).expect(201);
    const { rows } = await query<{ row: string }>('SELECT t::text AS row FROM family_trips t');
    const stored = rows.map(({ row }) => row).join();
    expect(stored).not.toContain(body.viewKey);
    expect(stored).not.toContain(body.ownerKey);
  });

  describe('where the phone is', () => {
    const AT_SEA = { latitude: 13.3, longitude: 74.2 };
    let harbour = { latitude: 0, longitude: 0, name: '' };
    beforeAll(async () => {
      const { rows } = await query<{ name: string; lat: number; lon: number }>(
        `SELECT name, ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lon
           FROM coastal_features WHERE name ILIKE 'malpe%' LIMIT 1`,
      );
      harbour = { latitude: rows[0]!.lat, longitude: rows[0]!.lon, name: rows[0]!.name };
    });
    const shared = async (over: object = {}) =>
      (await post('/trips', trip(over)).expect(201)).body as { viewKey: string; ownerKey: string };
    const show = (ownerKey: string, point: object, over: object = {}) =>
      post('/place', { ownerKey, fix: { point, accuracyM: 20, ageSeconds: 0, ...over } });
    const place = async (viewKey: string) =>
      (await post('/view', { viewKey }).expect(200)).body.trip.place;
    const spot = () => ({ latitude: harbour.latitude, longitude: harbour.longitude });

    it('is not "back" before leaving, and is once the phone returns from the sea', async () => {
      const { viewKey, ownerKey } = await shared();
      expect(await place(viewKey)).toBeNull();
      await show(ownerKey, spot()).expect(200);
      expect(await place(viewKey)).toMatchObject({ ashore: false, near: harbour.name });
      await show(ownerKey, AT_SEA).expect(200);
      expect(await place(viewKey)).toMatchObject({ point: AT_SEA, ashore: false, near: null });
      await show(ownerKey, spot()).expect(200);
      expect(await place(viewKey)).toMatchObject({ ashore: true, near: harbour.name });
      // Out again: not ashore any more, and never "home" by itself.
      const out = await show(ownerKey, AT_SEA).expect(200);
      expect(out.body.trip).toMatchObject({ homeAt: null, place: { ashore: false } });
    });

    it('counts at the shore about when he was due, though the app was shut at sea', async () => {
      const { viewKey, ownerKey } = await shared({ backBy: inHours(0.5) });
      await show(ownerKey, spot()).expect(200);
      expect((await place(viewKey)).ashore).toBe(true);
    });

    it('does not guess from a coarse fix, nor go back to an older one', async () => {
      const { viewKey, ownerKey } = await shared();
      await show(ownerKey, AT_SEA).expect(200);
      await show(ownerKey, spot(), { accuracyM: 5_000 }).expect(200);
      expect(await place(viewKey)).toMatchObject({ ashore: false, near: null });
      await show(ownerKey, AT_SEA, { ageSeconds: 600 }).expect(200);
      expect((await place(viewKey)).accuracyM).toBe(5_000);
    });

    it('is erased when turned off and when he is back, and only he can send it', async () => {
      const { viewKey, ownerKey } = await shared();
      await show(viewKey, AT_SEA).expect(404);
      await show(ownerKey, AT_SEA).expect(200);
      await post('/place', { ownerKey, fix: null }).expect(200);
      expect(await place(viewKey)).toBeNull();
      await show(ownerKey, AT_SEA).expect(200);
      await post('/home', { ownerKey }).expect(200);
      expect(await place(viewKey)).toBeNull();
      const kept = await query<{ n: string }>(
        `SELECT count(*) AS n FROM family_trips WHERE home_at IS NOT NULL AND seen_lat IS NOT NULL`,
      );
      expect(Number(kept.rows[0]?.n)).toBe(0);
      // A phone still sending afterwards is not followed.
      expect((await show(ownerKey, AT_SEA).expect(200)).body.trip.place).toBeNull();
    });

    it('sends no hash to anybody', async () => {
      const { viewKey, ownerKey } = await shared();
      const { body } = await show(ownerKey, AT_SEA).expect(200);
      expect(Object.keys(body.trip).sort()).toEqual(
        ['backBy', 'harbour', 'homeAt', 'name', 'now', 'place', 'sharedAt', 'zone'].sort(),
      );
      await post('/end', { ownerKey }).expect(200);
      await post('/view', { viewKey }).expect(404);
    });
  });

  it('refuses a time gone by, one too far away, and half a trip', async () => {
    for (const wrong of [
      { backBy: inHours(-1) },
      { backBy: inHours(24 * 8) },
      { backBy: 'tonight' },
      { harbour: ' ' },
      { name: 'x'.repeat(41) },
      { zone: { latitude: 13 } },
    ]) {
      await post('/trips', trip(wrong)).expect(400);
    }
    await post('/view', { viewKey: 'made-up' }).expect(404);
  });

  it('forgets a trip a day after coming home, and a late one only after a week', async () => {
    await query('DELETE FROM family_trips');
    const [home, late, old] = await Promise.all(
      [1, 2, 3].map(
        async () => (await post('/trips', trip())).body as { ownerKey: string; viewKey: string },
      ),
    );
    const set = (sql: string, key: string) =>
      query(`UPDATE family_trips SET ${sql} WHERE view_hash = sha256($1::bytea)`, [key]);
    await set(`home_at = now() - interval '25 hours'`, home!.viewKey);
    await set(`back_by = now() - interval '6 days'`, late!.viewKey);
    await set(`back_by = now() - interval '8 days'`, old!.viewKey);
    await purgeFamilyTrips();
    await post('/view', { viewKey: home!.viewKey }).expect(404);
    await post('/view', { viewKey: late!.viewKey }).expect(200);
    await post('/view', { viewKey: old!.viewKey }).expect(404);
  });
});

describe.skipIf(!url)('a server whose database has no such table', () => {
  it('says it is not set up, and nothing else breaks', async () => {
    const { vi } = await import('vitest');
    vi.resetModules();
    vi.doMock('../src/db/pool', () => ({
      query: () => Promise.resolve({ rows: [{ there: false }] }),
    }));
    const family = await import('../src/services/familyService');
    expect(await family.familyReady()).toBe(false);
    expect(await family.familyPlaceReady()).toBe(false);
    await expect(family.viewTrip('x')).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    await expect(family.purgeFamilyTrips()).resolves.toBeUndefined();
    vi.doUnmock('../src/db/pool');
  });
});
