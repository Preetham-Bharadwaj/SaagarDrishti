import type { PfzAdvisory } from '@saagardrishti/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { testDatabaseUrl } from './helpers/testDatabase';

/**
 * The spatial half of the safety watch, on a real PostGIS. Test shapes are
 * added inside one transaction that is always rolled back, so nothing here
 * ever reaches the data the app serves. Opt-in, because the normal test run
 * must not need a database: set TEST_DATABASE_URL to a migrated, seeded one.
 */

const holder = vi.hoisted(() => ({ client: null as null | import('pg').Client }));
vi.mock('../src/db/pool', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/db/pool')>()),
  query: (text: string, args?: unknown[]) => holder.client?.query(text, args as unknown[]),
}));

const { hasInternationalBoundary, restrictedAreasCrossed, surveyZones } =
  await import('../src/services/zoneService');
const { tracePath, placeFacts } = await import('../src/services/routeNetwork');

const { withSeaDistance } = await import('../src/services/seaReach');

const url = testDatabaseUrl('safetyPostgis');
// Asked for but unreachable is a failure, not a skip.
const client = url ? new pg.Client({ connectionString: url }) : null;
await client?.connect();

/** A 0.2° square in the open Arabian Sea, far from every real zone. */
const SQUARE = 'POLYGON((69 14, 69.2 14, 69.2 14.2, 69 14.2, 69 14))';

describe.skipIf(client === null)('on PostGIS', () => {
  beforeAll(async () => {
    holder.client = client;
    await client?.query('BEGIN');
    await client?.query(
      `INSERT INTO maritime_zones (name, kind, authority, official, geom, source, source_version,
                                   source_updated_at, restrictions)
       VALUES ('TEST restricted square', 'restricted_area', 'Test authority', true,
               ST_Multi(ST_GeomFromText($1, 4326))::geography, 'Test notice 7', 'v3',
               '2026-01-02', 'No entry')`,
      [SQUARE],
    );
  });
  afterAll(async () => {
    await client?.query('ROLLBACK');
    await client?.end();
  });

  const square = async (latitude: number, longitude: number) =>
    (await surveyZones({ latitude, longitude })).zones.find(
      (zone) => zone.name === 'TEST restricted square',
    );

  it('measures the distance to the edge in kilometres on the globe', async () => {
    const zone = await square(14.1, 68.9);
    expect(zone?.inside).toBe(false);
    // 0.1° of longitude at 14.1°N.
    expect(zone?.distanceKm).toBeCloseTo(10.8, 0);
    expect(zone?.nearestPoint?.longitude).toBeCloseTo(69, 3);
  });

  it('knows inside from outside, and finds nothing far away', async () => {
    expect((await square(14.1, 69.1))?.inside).toBe(true);
    expect(await square(14.1, 67)).toBeUndefined();
  });

  it('keeps where the boundary came from', async () => {
    expect((await square(14.1, 69.1))?.provenance).toEqual({
      official: true,
      authority: 'Test authority',
      source: 'Test notice 7',
      version: 'v3',
      updatedAt: '2026-01-02',
      restrictions: 'No entry',
      usageNote: null,
    });
  });

  it('does not count a derived line as a real international boundary', async () => {
    // Since migration 015 a boundary is an official area or a line some source
    // published (a treaty, an award, research data); never one this app derived.
    const count = async (): Promise<number> =>
      Number(
        (
          await client?.query(
            `SELECT (SELECT count(*) FROM maritime_zones
                      WHERE kind = 'international_boundary' AND official)
                  + (SELECT count(*) FROM maritime_lines l JOIN geo_datasets d ON d.id = l.dataset_id
                      WHERE l.kind = 'international_boundary' AND d.can_warn_proximity
                        AND d.authority <> 'derived_approximation') AS count`,
          )
        )?.rows[0].count,
      );
    expect(await hasInternationalBoundary()).toBe((await count()) > 0);
    // Only the derived bands of the coastline: they alone are never a boundary.
    const derived = await client?.query(
      `SELECT count(*) FROM maritime_zones WHERE dataset_id = 'derived-coastline' AND official`,
    );
    expect(Number(derived?.rows[0].count)).toBe(0);
  });

  it('sees a route cross the area between its points', async () => {
    const through: Array<[number, number]> = [
      [68.8, 14.1],
      [69.4, 14.1],
    ];
    const past: Array<[number, number]> = [
      [68.8, 13.8],
      [69.4, 13.8],
    ];
    expect(await restrictedAreasCrossed(through)).toContain('TEST restricted square');
    expect(await restrictedAreasCrossed(past)).not.toContain('TEST restricted square');
  });

  it('tells a zone in open water from one behind land, on the real coastline', async () => {
    const zoneAt = (id: string, latitude: number, longitude: number): PfzAdvisory => ({
      id,
      advisoryDate: new Date().toISOString().slice(0, 10),
      lines: [],
      nearestPoint: { latitude, longitude },
      distanceKm: 100,
      bearingDeg: null,
      description: null,
      geofenceWarning: null,
    });
    const from = async (latitude: number, longitude: number, zones: PfzAdvisory[]) =>
      new Map(
        (await withSeaDistance({ latitude, longitude }, zones, { from: new Date() }, 200)).map(
          ({ id, seaDistanceKm }) => [id, seaDistanceKm],
        ),
      );
    const chennai = await from(13.1, 80.3, [
      zoneAt('off Chennai', 13.3, 80.6),
      zoneAt('off Mangaluru', 12.9, 74.4),
    ]);
    expect(chennai.get('off Chennai')).toBeUndefined();
    expect(chennai.get('off Mangaluru')).toBeNull();
    // Around the end of an island, further than it looks.
    const andaman = await from(11.67, 92.78, [
      zoneAt('east', 11.7, 93.1),
      zoneAt('west', 11.7, 92.4),
    ]);
    expect(andaman.get('east')).toBeUndefined();
    expect(andaman.get('west')).not.toBeUndefined();
    const west = andaman.get('west');
    if (west !== null) expect(west).toBeGreaterThan(50);
    // A real search round the real coastline: about a second alone, far more when
    // every database suite runs at once on a small CI machine.
  }, 30_000);

  it('plans around the area, and still lets a boat inside it leave', async () => {
    const at = (latitude: number, longitude: number) => ({ latitude, longitude });
    const goal = at(14.1, 69.5);
    const past = await tracePath({ origin: at(14.1, 68.7), destination: goal, insideZones: [] });
    expect(past.ok).toBe(true);
    if (past.ok) {
      const line = past.path.points.map((p): [number, number] => [p.longitude, p.latitude]);
      expect(await restrictedAreasCrossed(line)).not.toContain('TEST restricted square');
      expect(past.path.distanceKm).toBeGreaterThan(86);
    }
    const start = at(14.1, 69.1);
    const { zones } = await placeFacts(start);
    expect((await tracePath({ origin: start, destination: goal, insideZones: zones })).ok).toBe(
      true,
    );
  }, 120_000);

  it('refuses a path into the area', async () => {
    const into = await tracePath({
      origin: { latitude: 14.1, longitude: 68.7 },
      destination: { latitude: 14.1, longitude: 69.1 },
      insideZones: [],
    });
    expect(into).toMatchObject({ ok: false, code: 'ex_restricted' });
  }, 120_000);

  it('goes round land, and starts inland nowhere', async () => {
    // Kochi side to the Gulf of Mannar: a straight line would cross India.
    const origin = { latitude: 8.4, longitude: 76.5 };
    const destination = { latitude: 8.4, longitude: 78.6 };
    const round = await tracePath({ origin, destination, insideZones: [] });
    expect(round.ok).toBe(true);
    if (round.ok) {
      expect(Math.min(...round.path.points.map((p) => p.latitude))).toBeLessThan(8.1);
      expect(round.path.distanceKm).toBeGreaterThan(231);
    }
    expect((await placeFacts({ latitude: 12.97, longitude: 77.59 })).onLand).toBe(true);
  }, 120_000);
});
