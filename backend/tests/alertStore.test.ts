import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { testDatabaseUrl } from './helpers/testDatabase';

import { COAST, filler, serveFeed, type TestEntry } from './helpers/sachet';

/**
 * Warnings from the feed to the answer, on a real PostGIS. It writes, so it
 * runs only on a database whose name says it is for tests.
 */
const url = testDatabaseUrl('alertStore');
const usable = url !== null;
if (usable) process.env.DATABASE_URL = url;

const { pool, query } = await import('../src/db/pool');
const { clearMemoryCache } = await import('../src/datasources/cache');
const { alertFeedStatus, findAlertsNear, listActiveAlerts, refreshAlerts } =
  await import('../src/services/alertService');

const BOAT = { latitude: 12.9, longitude: 74.6 };
const severe = (id: string, more: Partial<TestEntry> = {}): TestEntry => ({
  id,
  severity: 'Severe',
  headline: `High waves ${id}`,
  ...more,
});
const near = async () => (await findAlertsNear(BOAT)).map((alert) => alert.headline);
const again = async () => {
  clearMemoryCache();
  await query('TRUNCATE external_cache');
};

describe.skipIf(!usable)('official warnings on PostGIS', () => {
  beforeEach(async () => {
    await again();
    await query('TRUNCATE alerts, source_health, feed_coverage');
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(() => pool.end());

  it.each([13, 98])('shows a severe warning listed at position %i', async (position) => {
    serveFeed([...filler(position - 1), severe('late'), ...filler(100 - position, 'g')]);
    expect((await refreshAlerts()).status).toBe('ok');
    expect(await near()).toContain('High waves late');
    expect((await alertFeedStatus()).status).toBe('checked');
  });

  it('stores the rest when one shape cannot be a polygon', async () => {
    serveFeed([
      severe('flat', { polygons: ['12.9,74.6 13.0,74.7 12.9,74.6'] }),
      severe('line', { polygons: ['12,74 13,75 14,76 12,74'] }),
      severe('good'),
    ]);
    const result = await refreshAlerts();
    expect(result).toMatchObject({ fetched: 3, stored: 3, rejected: 0 });
    // Kept without a shape, so it counts for the coast it names.
    expect((await near()).sort()).toEqual([
      'High waves flat',
      'High waves good',
      'High waves line',
    ]);
  });

  it('says the check was partial when an entry could not be read', async () => {
    serveFeed([{ id: 'bad', raw: 500 }, severe('good')]);
    expect((await refreshAlerts()).status).toBe('degraded');
    expect(await alertFeedStatus()).toMatchObject({
      status: 'partial',
      coverage: { retrieved: 2, valid: 1, unresolved: 1 },
    });
    expect(await near()).toContain('High waves good');
  });

  it('replaces a headline-only copy once the details can be read', async () => {
    serveFeed([severe('w', { raw: 500 })]);
    await refreshAlerts();
    expect((await listActiveAlerts()).map((alert) => alert.severity)).toEqual(['unknown']);
    await again();
    serveFeed([severe('w')]);
    await refreshAlerts();
    expect((await listActiveAlerts()).map((alert) => alert.severity)).toEqual(['severe']);
  });

  it('keeps known warnings when the feed fails, and stops calling them current', async () => {
    serveFeed([severe('known')]);
    await refreshAlerts();
    await again();
    serveFeed(null);
    expect((await refreshAlerts()).status).toBe('failed');
    expect(await near()).toEqual(['High waves known']);
    await query(`UPDATE feed_coverage SET checked_at = now() - interval '1 day'`);
    expect((await alertFeedStatus()).status).toBe('stale');
  });

  it('is unavailable, not clear, when the very first read is unusable', async () => {
    serveFeed([], '<item></item>');
    await refreshAlerts();
    expect((await alertFeedStatus()).status).toBe('unavailable');
  });

  it('lists all of India with what reaches the coast first, and says which does not', async () => {
    const ladakh = ['33.5,76.5 35.0,76.5 35.0,78.5 33.5,78.5 33.5,76.5'];
    serveFeed([
      severe('snow', { severity: 'Extreme', area: 'Leh, Ladakh', polygons: ladakh }),
      severe('unplaced', { severity: 'Extreme', area: 'Doda, Jammu & Kashmir', polygons: [] }),
      severe('coast', { severity: 'Moderate' }),
      severe('nowhere', { severity: 'Moderate', area: '', polygons: [] }),
      severe('order', {
        area: 'Leh, Ladakh',
        polygons: ladakh,
        headline: 'Fishermen are advised not to venture into the sea',
      }),
    ]);
    await refreshAlerts();
    const all = await listActiveAlerts();
    const reaches = new Map(
      all.map(({ headline, reading }) => [headline, reading?.relevance !== 'outside_area']),
    );
    expect(Object.fromEntries(reaches)).toEqual({
      'High waves snow': false,
      'High waves unplaced': false,
      'High waves coast': true,
      // Nobody said where: never taken to be somewhere else.
      'High waves nowhere': true,
      'Fishermen are advised not to venture into the sea': true,
    });
    // The far ones are last however severe, and the limit takes them first.
    expect(all.slice(-2).every(({ reading }) => reading?.relevance === 'outside_area')).toBe(true);
    expect((await listActiveAlerts(3)).every((a) => reaches.get(a.headline))).toBe(true);
  });

  it('keeps a warning for several states at each of their coasts, and nowhere else', async () => {
    serveFeed([
      severe('states', { area: 'Gujarat, Maharashtra, Goa', polygons: [] }),
      severe('inland', { area: 'Bihar, Jharkhand', polygons: [] }),
    ]);
    await refreshAlerts();
    const at = async (latitude: number, longitude: number) =>
      (await findAlertsNear({ latitude, longitude })).map(({ headline }) => headline);
    expect(await at(23.22, 68.6)).toEqual(['High waves states']); // Jakhau
    expect(await at(15.4, 73.8)).toEqual(['High waves states']); // Goa
    expect(await at(13.12, 80.3)).toEqual([]); // Chennai
  });

  it('drops expired and withdrawn warnings', async () => {
    serveFeed([severe('old', { expires: -1 }), severe('open', { expires: null }), severe('w1')]);
    await refreshAlerts();
    expect((await near()).sort()).toEqual(['High waves open', 'High waves w1']);
    await again();
    serveFeed([severe('c', { msgType: 'Cancel', references: 'TEST-INCOIS,w1,2026' })]);
    await refreshAlerts();
    expect(await near()).toEqual(['High waves open']);
  });

  it('warns a boat inside the second area', async () => {
    serveFeed([severe('two', { polygons: ['8,77 8.5,77 8.5,77.5 8,77', COAST] })]);
    await refreshAlerts();
    const [alert] = await findAlertsNear(BOAT, 10);
    expect(alert?.distanceKm).toBe(0);
    expect(alert?.polygons).toHaveLength(2);
  });

  it('reads each text once, and still sees at once what changed or ended', async () => {
    serveFeed([severe('a', { polygons: [COAST] }), severe('b')]);
    await refreshAlerts();
    const first = await findAlertsNear(BOAT);
    expect(await findAlertsNear(BOAT)).toEqual(first);
    // Asked from elsewhere, the distance is its own.
    const far = await findAlertsNear({ latitude: 12.9, longitude: 73.5 }, 400);
    const placed = (list: typeof far) => list.find(({ headline }) => headline === 'High waves a');
    expect(placed(far)?.distanceKm).toBeGreaterThan(placed(first)?.distanceKm ?? 0);
    expect(placed(far)?.polygon).toEqual(placed(first)?.polygon);

    await query(
      `UPDATE alerts SET severity = 'extreme', headline = 'Now worse' WHERE headline LIKE '%a'`,
    );
    await query(
      `UPDATE alerts SET expires_at = now() - interval '1 second' WHERE headline LIKE '%b'`,
    );
    expect(
      (await findAlertsNear(BOAT)).map(({ headline, severity }) => [headline, severity]),
    ).toEqual([['Now worse', 'extreme']]);
  });

  /** A ring around a point with more bends than anybody can see, as real districts have. */
  const crinkled = (lat: number, lon: number, points = 4000): string =>
    Array.from({ length: points + 1 }, (_, index) => {
      const turn = ((index % points) / points) * 2 * Math.PI;
      const radius = 0.4 + 0.03 * Math.sin(turn * 9) + 0.0002 * Math.sin(turn * 700);
      return `${(lat + radius * Math.sin(turn)).toFixed(6)},${(lon + radius * Math.cos(turn)).toFixed(6)}`;
    }).join(' ');

  it('sends a lighter outline that never leaves out a part of the official area', async () => {
    serveFeed([
      severe('shore', { polygons: [crinkled(12.9, 74.7)] }),
      severe('hills', { area: 'Leh, Ladakh', polygons: [crinkled(34.2, 77.5)] }),
      severe('plain'),
    ]);
    await refreshAlerts();
    const all = await listActiveAlerts();
    const ringOf = (id: string) => all.find(({ headline }) => headline === `High waves ${id}`);
    for (const [id, most, roomM] of [
      ['shore', 1500, 200],
      ['hills', 200, 3500],
    ] as const) {
      const ring = ringOf(id)?.polygon ?? [];
      expect(ring.length, id).toBeGreaterThan(20);
      expect(ring.length, id).toBeLessThan(most);
      const { rows } = await query<{ covers: boolean; roomy: boolean }>(
        `SELECT ST_Covers(s.g, a.area::geometry) AS covers,
                ST_Covers(ST_Buffer(a.area, $3)::geometry, s.g) AS roomy
           FROM alerts a, (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS g) s
          WHERE a.headline = $2`,
        [JSON.stringify({ type: 'Polygon', coordinates: [ring] }), `High waves ${id}`, roomM],
      );
      expect(rows[0], id).toEqual({ covers: true, roomy: true });
    }
    // One with few corners goes exactly as it was published.
    expect(ringOf('plain')?.polygon).toHaveLength(5);
    // How far it is comes from the official area, not from the wider one sent.
    const [exact] = (
      await query<{ km: number }>(
        `SELECT ST_Distance(area, ST_SetSRID(ST_MakePoint(73.9, 12.9), 4326)::geography) / 1000 AS km
           FROM alerts WHERE headline = 'High waves shore'`,
      )
    ).rows;
    const near = await findAlertsNear({ latitude: 12.9, longitude: 73.9 });
    expect(near.find(({ headline }) => headline === 'High waves shore')?.distanceKm).toBeCloseTo(
      exact?.km ?? -1,
      0,
    );
  });

  it('writes again only what changed, and still counts the rest as checked', async () => {
    const written = async () =>
      new Map(
        (
          await query<{ headline: string; at: string; seen: Date }>(
            'SELECT headline, md5(raw::text) || severity AS at, last_seen_at AS seen FROM alerts',
          )
        ).rows.map((row) => [row.headline, row]),
      );
    const flat = severe('flat', { polygons: ['12,74 13,75 14,76 12,74'] });
    const base = { published: -2, expires: '2027-06-01T00:00:00Z' };
    serveFeed([severe('same', base), severe('grows', base), flat]);
    // The times in the stand-in feed move with the clock; the real one's do not.
    vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    try {
      await refreshAlerts();
      const first = await written();
      await again();
      serveFeed([severe('same', base), severe('grows', { ...base, severity: 'Extreme' }), flat]);
      const result = await refreshAlerts();
      expect(result).toMatchObject({ fetched: 3, stored: 3, rejected: 0 });
      const second = await written();
      expect(second.get('High waves same')?.at).toBe(first.get('High waves same')?.at);
      expect(second.get('High waves same')?.seen.getTime()).toBeGreaterThan(
        first.get('High waves same')?.seen.getTime() ?? Infinity,
      );
      expect(second.get('High waves grows')?.at).toMatch(/extreme$/);
      // A shape that could not be used is tried, and said, every time.
      expect((await alertFeedStatus()).status).not.toBe('unavailable');
      expect(
        (await query(`SELECT 1 FROM alerts WHERE raw->>'digest' IS NULL`)).rowCount,
        'only the one without its shape',
      ).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('remembers a gap between two checks', async () => {
    serveFeed([severe('a')]);
    await refreshAlerts();
    await query(`UPDATE feed_coverage SET checked_at = now() - interval '9 days'`);
    await again();
    await refreshAlerts();
    expect(await alertFeedStatus()).toMatchObject({ status: 'partial', coverage: { gap: true } });
  });
});
