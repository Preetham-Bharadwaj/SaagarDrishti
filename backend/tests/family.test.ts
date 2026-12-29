import { familyState, forecastPeak } from '@saagardrishti/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { testDatabaseUrl } from './helpers/testDatabase';

/** "Tell my family", over HTTP on a real database. Every trip here is invented. */
const url = testDatabaseUrl('family');
if (url) process.env.DATABASE_URL = url;

/** The forecast of these tests: invented, and the same for every hour but the last. */
const sea = { wave: 0.4 as number | null, wind: 7 as number | null, ok: true };
const hoursOf = (hour: object) =>
  Array.from({ length: 72 }, (_, index) => ({
    time: new Date(Math.floor(Date.now() / 3_600_000 + index) * 3_600_000).toISOString(),
    ...hour,
  }));
vi.mock('../src/datasources', async (original) => ({
  ...(await original<object>()),
  fetchMarineForecast: () =>
    Promise.resolve({ ok: sea.ok, value: { hours: hoursOf({ waveHeightM: sea.wave }) } }),
  fetchWeatherForecast: () =>
    Promise.resolve({ ok: sea.ok, value: { hours: hoursOf({ windSpeedKmh: sea.wind }) } }),
}));

const { createApp } = await import('../src/app');
const { pool, query } = await import('../src/db/pool');
const { purgeFamilyTrips } = await import('../src/services/familyService');
const app = createApp();

const post = (path: string, body: object) => request(app).post(`/api/v1/family${path}`).send(body);
/** More links than one phone may make in an hour. */
vi.mock('express-rate-limit', () => ({
  default: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));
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

describe('the highest value of a forecast', () => {
  const hour = (n: number, wave: number | null) => ({
    time: `2026-12-28T0${n}:00:00Z`,
    wave,
  });
  const at = (n: number) => Date.parse(`2026-12-28T0${n}:00:00Z`);
  const peak = (hours: ReturnType<typeof hour>[], from = 1, to = 3) =>
    forecastPeak(hours, ({ wave }) => wave, at(from), at(to));

  it('is of the trip only, and is not guessed when an hour is missing', () => {
    expect(peak([hour(0, 9), hour(1, 0.4), hour(2, 0.8), hour(3, 0.5), hour(4, 9)])).toBe(0.8);
    expect(peak([hour(1, 0.4), hour(2, null), hour(3, 0.5)])).toBeNull();
    expect(peak([hour(1, 0.4), hour(3, 0.5)])).toBeNull();
    expect(peak([hour(1, 0.4)])).toBeNull();
    expect(peak([])).toBeNull();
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

  it('refuses a character no database can keep', async () => {
    const refused = await post('/trips', trip({ name: 'Ra\u0000vi' })).expect(400);
    expect(refused.body.error.message).toMatch(/invalid character/);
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
    /** The place known is now this many minutes old. */
    const agesAgo = (ownerKey: string, minutes: number) =>
      query(
        `UPDATE family_trips SET seen_at = now() - make_interval(mins => $2)
          WHERE owner_hash = sha256(convert_to($1, 'UTF8'))`,
        [ownerKey, minutes],
      );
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
      // Once near the harbour may be a boat that passes it. Lying there is back.
      const near = { ...spot(), longitude: harbour.longitude - 1 / 108.2 };
      await agesAgo(ownerKey, 3);
      await show(ownerKey, near, { ageSeconds: 120 }).expect(200);
      expect(await place(viewKey)).toMatchObject({ ashore: false, near: harbour.name });
      await show(ownerKey, spot(), { ageSeconds: 60 }).expect(200);
      expect(await place(viewKey)).toMatchObject({ ashore: false, near: harbour.name });
      await show(ownerKey, spot(), { ageSeconds: 50 }).expect(200);
      expect((await place(viewKey)).ashore).toBe(false);
      await show(ownerKey, spot()).expect(200);
      expect(await place(viewKey)).toMatchObject({ ashore: true, near: harbour.name });
      // Walking home from there changes nothing.
      await show(ownerKey, near).expect(200);
      expect((await place(viewKey)).ashore).toBe(true);
      // Out again: not ashore any more, and never "home" by itself.
      const out = await show(ownerKey, AT_SEA).expect(200);
      expect(out.body.trip).toMatchObject({ homeAt: null, place: { ashore: false } });
    });

    it('does not call a boat that is still leaving "back"', async () => {
      const { viewKey, ownerKey } = await shared();
      // Three km out, then a fix that jumps back to the harbour, then on to the sea.
      const leaving = { ...spot(), longitude: harbour.longitude - 3 / 108.2 };
      for (const point of [spot(), leaving, spot(), leaving]) {
        await show(ownerKey, point).expect(200);
        expect((await place(viewKey)).ashore).toBe(false);
      }
      await show(ownerKey, AT_SEA).expect(200);
      await agesAgo(ownerKey, 2);
      await show(ownerKey, spot(), { ageSeconds: 60 }).expect(200);
      await show(ownerKey, spot()).expect(200);
      expect((await place(viewKey)).ashore).toBe(true);
    });

    it('counts at the shore about when he was due, though the app was shut at sea', async () => {
      const { viewKey, ownerKey } = await shared({ backBy: inHours(0.5) });
      await show(ownerKey, spot(), { ageSeconds: 60 }).expect(200);
      await show(ownerKey, spot()).expect(200);
      expect((await place(viewKey)).ashore).toBe(true);
    });

    it('takes the error of the phone into account, for the sea and for the shore', async () => {
      const { viewKey, ownerKey } = await shared();
      const west = (km: number) => ({ ...spot(), longitude: harbour.longitude - km / 108.2 });
      // 4.5 km out, give or take 900 m: perhaps still leaving. So the harbour is not a return.
      await show(ownerKey, west(4.5), { ageSeconds: 180, accuracyM: 900 }).expect(200);
      await show(ownerKey, spot(), { ageSeconds: 120 }).expect(200);
      await show(ownerKey, spot(), { ageSeconds: 60 }).expect(200);
      expect((await place(viewKey)).ashore).toBe(false);
      await show(ownerKey, AT_SEA, { ageSeconds: 50 }).expect(200);
      // 1.5 km off, give or take 900 m: perhaps still at sea.
      for (const ageSeconds of [40, 0]) {
        await show(ownerKey, west(1.5), { ageSeconds, accuracyM: 900 }).expect(200);
        expect(await place(viewKey)).toMatchObject({ ashore: false, near: null });
      }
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
        ['ask', 'backBy', 'harbour', 'homeAt', 'name', 'now', 'place', 'sharedAt', 'zone'].sort(),
      );
      await post('/end', { ownerKey }).expect(200);
      await post('/view', { viewKey }).expect(404);
    });
  });

  describe('whether the forecast was right', () => {
    const HARBOUR = 'Malpe Fishing Harbour';
    beforeAll(async () => {
      await query('DELETE FROM forecast_answers');
    });
    afterAll(async () => {
      await query('DELETE FROM forecast_answers');
    });
    const noted = async (ownerKey: string) => {
      const { rows } = await query<{ wave: number | null }>(
        'SELECT said_wave_m AS wave FROM family_trips WHERE owner_hash = sha256($1::bytea)',
        [ownerKey],
      );
      return rows[0]?.wave ?? null;
    };
    const shared = async (over: object = {}) => {
      const keys = (await post('/trips', trip({ harbour: HARBOUR, ...over })).expect(201)).body as {
        viewKey: string;
        ownerKey: string;
      };
      await new Promise((resolve) => setTimeout(resolve, 60));
      return keys;
    };
    const back = async (ownerKey: string, hours = 3) => {
      await query(
        `UPDATE family_trips SET created_at = now() - make_interval(hours => $2)
          WHERE owner_hash = sha256($1::bytea)`,
        [ownerKey, hours],
      );
      return (await post('/home', { ownerKey }).expect(200)).body.trip.ask;
    };

    it('is asked of him alone, once, with the figures of that day', async () => {
      const { viewKey, ownerKey } = await shared();
      await vi.waitFor(async () => expect(await noted(ownerKey)).toBe(0.4));
      expect(await back(ownerKey)).toEqual({ waveM: 0.4, windKmh: 7 });
      expect((await post('/view', { viewKey })).body.trip.ask).toBeNull();
      await post('/answer', { ownerKey: viewKey, answer: 'same' }).expect(404);
      await post('/answer', { ownerKey, answer: 'safe' }).expect(400);
      await post('/answer', { ownerKey, answer: 'same' }).expect(200);
      const again = await post('/answer', { ownerKey, answer: 'rougher' }).expect(200);
      expect(again.body.record).toMatchObject({ harbour: HARBOUR, answers: 1, counts: null });
      expect((await post('/home', { ownerKey })).body.trip.ask).toBeNull();
    });

    it('is not asked without a whole forecast, a known harbour or a real trip', async () => {
      sea.wind = null;
      const unread = await shared();
      sea.wind = 7;
      sea.ok = false;
      const failed = await shared();
      sea.ok = true;
      const unknown = await shared({ harbour: 'My uncle’s beach' });
      for (const { ownerKey } of [unread, failed, unknown]) {
        expect(await back(ownerKey)).toBeNull();
        await post('/answer', { ownerKey, answer: 'same' }).expect(200);
      }
      const short = await shared();
      await vi.waitFor(async () => expect(await noted(short.ownerKey)).toBe(0.4));
      expect(await back(short.ownerKey, 0)).toBeNull();
      const { rows } = await query<{ n: string }>('SELECT count(*) AS n FROM forecast_answers');
      expect(Number(rows[0]?.n)).toBe(1);
    });

    it('covers the longer trip too, or is not asked', async () => {
      const longer = async (wave: number | null) => {
        const { ownerKey } = await shared();
        await vi.waitFor(async () => expect(await noted(ownerKey)).toBe(0.4));
        sea.wave = wave;
        await post('/later', { ownerKey, backBy: inHours(9) }).expect(200);
        await vi.waitFor(async () => expect(await noted(ownerKey)).toBe(wave));
        sea.wave = 0.4;
        return back(ownerKey);
      };
      expect(await longer(1.1)).toEqual({ waveM: 1.1, windKmh: 7 });
      expect(await longer(null)).toBeNull();
    });

    it('is shown from five answers on, and forgets old ones', async () => {
      const record = async () =>
        (await request(app).get('/api/v1/family/record').query({ harbour: HARBOUR }).expect(200))
          .body.record;
      const add = (answer: string, daysAgo: number) =>
        query(
          `INSERT INTO forecast_answers (harbour, answer, said_wave_m, said_wind_kmh, day)
           VALUES ($1, $2, 0.4, 7, current_date - $3::int)`,
          [HARBOUR, answer, daysAgo],
        );
      await add('same', 1);
      await add('same', 2);
      await add('calmer', 3);
      await add('rougher', 120);
      expect(await record()).toMatchObject({ answers: 4, counts: null });
      await add('rougher', 4);
      expect(await record()).toMatchObject({
        answers: 5,
        counts: { calmer: 1, same: 3, rougher: 1 },
      });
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
    vi.resetModules();
    vi.doMock('../src/db/pool', () => ({
      query: () => Promise.resolve({ rows: [{ there: false }] }),
    }));
    const family = await import('../src/services/familyService');
    expect(await family.familyReady()).toBe(false);
    expect(await family.familyPlaceReady()).toBe(false);
    expect(await family.familyRecordReady()).toBe(false);
    await expect(family.noteForecast('x', 'Malpe', new Date())).resolves.toBeUndefined();
    await expect(family.viewTrip('x')).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    await expect(family.purgeFamilyTrips()).resolves.toBeUndefined();
    vi.doUnmock('../src/db/pool');
  });
});
