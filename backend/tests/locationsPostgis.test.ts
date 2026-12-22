import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { testDatabaseUrl } from './helpers/testDatabase';

const url = testDatabaseUrl('locationsPostgis');

/** The importer on a real PostGIS: what it writes, refuses and leaves alone. */
describe.skipIf(!url)('importing the location registry', async () => {
  const { importLocations, LocationsRefused } = await import('../src/db/importLocations');
  const { locationRegistry } = await import('../src/services/locationRegistry');
  const { closePool, query } = await import('../src/db/pool');
  const count = async (): Promise<number> =>
    Number((await query<{ n: string }>('SELECT count(*) AS n FROM coastal_locations')).rows[0]?.n);

  beforeAll(async () => {
    await importLocations();
  }, 60_000);
  afterAll(async () => {
    await closePool();
  });

  it('changes nothing the second time', async () => {
    const before = await count();
    expect(await importLocations()).toMatchObject({ added: 0, changed: 0, removed: 0 });
    expect(await count()).toBe(before);
  }, 60_000);

  it('writes nothing on a dry run, and nothing when one record is wrong', async () => {
    const before = await count();
    const [first, second] = locationRegistry().places;
    if (!first || !second) throw new Error('empty registry');
    const dry = await importLocations({ dryRun: true, places: [first, second] });
    expect(dry.removed).toBeGreaterThan(5_000);
    expect(await count()).toBe(before);
    await expect(
      importLocations({ places: [first, { ...second, lat: second.lon, lon: second.lat }] }),
    ).rejects.toBeInstanceOf(LocationsRefused);
    expect(await count()).toBe(before);
  }, 60_000);

  it('refuses a village far inland, whatever distance the file gives for it', async () => {
    const first = locationRegistry().places.find((p) => p.category === 'coastal_village');
    if (!first) throw new Error('empty registry');
    const north = { ...first, state: 'West Bengal', lat: 26.02, lon: 87.96, coastKm: 1.2 };
    const refused = await importLocations({ dryRun: true, places: [north] }).catch((e) => e);
    expect(refused).toBeInstanceOf(LocationsRefused);
    expect(refused.report.errors[0].problem).toContain('far from any shore');
  }, 60_000);

  it('leaves the harbour list as it was and links every harbour once', async () => {
    const { rows } = await query<{ harbours: string; linked: string }>(
      `SELECT (SELECT count(*) FROM coastal_features) AS harbours,
              (SELECT count(DISTINCT feature_id) FROM coastal_locations) AS linked`,
    );
    expect(rows[0]?.linked).toBe(rows[0]?.harbours);
  });

  it('marks nothing fit to leave from but a harbour two sources have', async () => {
    const { rows } = await query<{ n: string }>(
      `SELECT count(*) AS n FROM coastal_locations
        WHERE departure_eligible
          AND NOT (verification = 'cross_checked'
                   AND category IN ('fishing_harbour', 'fish_landing_centre'))`,
    );
    expect(rows[0]?.n).toBe('0');
    await expect(
      query(
        `UPDATE coastal_locations SET departure_eligible = true
          WHERE id = (SELECT id FROM coastal_locations WHERE category = 'coastal_village' LIMIT 1)`,
      ),
    ).rejects.toThrow();
  });

  it('does not call a village on the beach outside Indian waters, and still says it of a boat', async () => {
    const { checkGeofence } = await import('../src/services/zoneService');
    const village = { latitude: 13.6502, longitude: 74.6707 };
    const eez = async (point: typeof village) =>
      (await checkGeofence(point)).checks.find(({ zone }) => zone.kind === 'eez');
    expect((await eez(village))?.warning ?? null).toBeNull();
    // past 200 nautical miles: the same line, and a boat is told of it.
    const boat = await eez({ latitude: 13, longitude: 69.7 });
    expect(boat?.inside).toBe(false);
    expect(boat?.warning).toContain('approximate line for the limit of Indian waters');
  });

  it('finds what is near a point through the spatial index', async () => {
    const { rows } = await query<{ 'QUERY PLAN': string }>(
      `EXPLAIN SELECT id FROM coastal_locations
        WHERE ST_DWithin(geom, ST_SetSRID(ST_MakePoint(74.7, 13.35), 4326)::geography, 5000)`,
    );
    expect(rows.map((row) => row['QUERY PLAN']).join('\n')).toMatch(/Index/);
  });
});
