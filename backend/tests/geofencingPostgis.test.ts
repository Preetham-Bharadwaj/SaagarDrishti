import { SIMULATION_SCENARIOS, type SimulationScenarioId } from '@saagardrishti/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { testDatabaseUrl } from './helpers/testDatabase';

/**
 * Boundary lines, their import and the demonstration, on real PostGIS.
 * Writes, so it runs only on a database named for tests. The treaty lines are
 * the published ones; every area and boat is invented.
 */
const url = testDatabaseUrl('geofencingPostgis');
const usable = url !== null;
if (usable) process.env.DATABASE_URL = url;

const { createApp } = await import('../src/app');
const { pool, query } = await import('../src/db/pool');
const { DATASET_SOURCES } = await import('../src/db/boundarySources');
const { importBuiltIn, importDataset, ImportRefused, rollbackDataset } =
  await import('../src/db/importBoundaries');
const { simulateGeofence } = await import('../src/services/geofenceSimulation');
const { checkGeofence, listZoneGeometries } = await import('../src/services/zoneService');
const { pfzRestrictions } = await import('../src/services/pfzRestrictions');
const { tracePath } = await import('../src/services/routeNetwork');
const { inSandbox } = await import('../src/db/sandbox');

const treaties = DATASET_SOURCES.find(({ definition }) => definition.id === 'un-treaty-lines');
// After every block in this file, not only the first.
afterAll(() => pool.end());

const PALK_STRAIT = { latitude: 9.7, longitude: 79.4 };

describe.skipIf(!usable)('boundary data on PostGIS', () => {
  // A dataset of this test's own: the real ones are left as they are.
  const definition = { ...treaties!.definition, id: 'test-lines', name: 'TEST lines' };
  const line = (latitude: number, key = 'one') => ({
    type: 'Feature' as const,
    properties: {
      key,
      name: `TEST ${key}`,
      kind: 'international_boundary' as const,
      neighbour: 'LK',
      legalStatus: 'agreed' as const,
    },
    geometry: {
      type: 'LineString' as const,
      coordinates: [
        [60, latitude],
        [61, latitude],
      ],
    },
  });
  const clear = () => query("DELETE FROM geo_datasets WHERE id = 'test-lines'");
  // The lines near a point are in the report's `boundary`, measured to the line itself.
  const near = async () =>
    ((await checkGeofence({ latitude: 5.1, longitude: 60.5 }, 60)).boundary?.lines ?? []).filter(
      ({ name }) => name.startsWith('TEST'),
    );

  beforeAll(async () => {
    await clear();
    await importBuiltIn();
  });
  afterAll(clear);

  it('imports once, keeps versions, and goes back to the one before', async () => {
    const first = await importDataset(definition, [line(5)]);
    expect(first).toMatchObject({ revision: 1, lines: 1, unchanged: false });
    expect(await importDataset(definition, [line(5)])).toMatchObject({
      revision: 1,
      unchanged: true,
    });
    const before = (await near())[0]?.distanceKm;
    expect(before).toBeCloseTo(11.1, 0);

    await importDataset(definition, [line(5.05)]);
    expect((await near())[0]?.distanceKm).toBeCloseTo(5.5, 0);
    expect(await rollbackDataset('test-lines')).toBe(1);
    expect((await near())[0]?.distanceKm).toBeCloseTo(11.1, 0);
  });

  it('a trial run changes nothing, and half a download is refused', async () => {
    await importDataset(definition, [line(5), line(6, 'two')]);
    await importDataset(definition, [line(5.09), line(6, 'two')], { dryRun: true });
    expect((await near())[0]?.distanceKm).toBeCloseTo(11.1, 0);
    await expect(importDataset(definition, [line(5)])).rejects.toThrow(ImportRefused);
    expect((await near()).length).toBeGreaterThan(0);
  });

  it('measures to the line itself, and calls an agreement’s line a reference', async () => {
    const report = await checkGeofence(PALK_STRAIT, 60);
    const lines = report.boundary?.lines ?? [];
    const border = lines.find(
      ({ kind, dataClass }) =>
        kind === 'international_boundary' && dataClass === 'official_documentary',
    );
    expect(border?.distanceKm).toBeLessThan(40);
    expect(border?.legalStatus).toBe('agreed');
    // An agreement's text is a reference, never an operational line.
    expect(lines.some(({ dataClass }) => dataClass === 'authoritative_operational')).toBe(false);
    // A line has no inside: nobody is ever "in" it.
    expect(report.checks.filter(({ zone }) => zone.id === border?.id).some((c) => c.inside)).toBe(
      false,
    );
  });

  it('sends lines to the map as lines, never as closed outlines', async () => {
    const shown = await listZoneGeometries(['international_boundary']);
    expect(shown.length).toBeGreaterThan(0);
    for (const zone of shown) {
      expect(zone.rings).toEqual([]);
      expect(zone.paths.length).toBeGreaterThan(0);
      expect(zone.official).toBe(false);
    }
  });

  it('does not offer a fishing line that lies across the boundary', async () => {
    // INCOIS gives a line; this one runs across the 1976 Bay of Bengal line near
    // 10.3 N 80.4 E, well away from any protected area, so only the line decides.
    const advisory = {
      id: 'TEST',
      lines: [
        [
          [80.2, 10.3],
          [80.8, 10.3],
        ],
      ],
      nearestPoint: { latitude: 10.3, longitude: 80.2 },
    };
    // Its Indian end alone would look clear: the whole line is what is judged.
    const found = await pfzRestrictions([advisory] as never, { latitude: 10.3, longitude: 79.95 });
    const restriction = found.get('TEST');
    expect(restriction?.code).toMatch(/^(at_boundary|beyond)$/);
    expect(restriction?.effect).toBe('withheld');
    expect(restriction?.neighbour).toBe('LK');
  });
});

describe.skipIf(!usable)('the geofencing demonstration', () => {
  const run = (id: SimulationScenarioId) => simulateGeofence(id);
  const count = async () =>
    (
      await query<{ n: string }>(
        `SELECT (SELECT count(*) FROM maritime_zones) || '/' || (SELECT count(*) FROM maritime_lines)
             || '/' || (SELECT count(*) FROM safety_monitors) AS n`,
      )
    ).rows[0]?.n;

  it('leaves nothing behind, whichever scenario is run', async () => {
    const before = await count();
    for (const id of SIMULATION_SCENARIOS) {
      const simulation = await run(id);
      expect(simulation.label).toBe('SIMULATION — NOT LIVE MARINE DATA');
      expect(
        simulation.shapes.every(
          ({ name, simulated }) => !simulated || /TEST|simulated/i.test(name),
        ),
      ).toBe(true);
    }
    expect(await count()).toBe(before);
  }, 60_000);

  it('warns on the way in, and says a possible crossing only as possible', async () => {
    const { frames } = await run('possible_crossing');
    expect(frames[0]?.nearest?.possibleCrossing).toBe(false);
    expect(frames.some(({ nearest }) => nearest?.possibleCrossing)).toBe(true);
    expect((await run('far_from_boundary')).frames.every(({ alerts }) => alerts.length === 0)).toBe(
      true,
    );
  });

  it('claims no crossing on a poor GPS, and no area once its notice has ended', async () => {
    const poor = await run('gps_uncertain');
    expect(poor.frames.some(({ nearest }) => nearest?.possibleCrossing)).toBe(false);
    const ended = await run('expired_restriction');
    expect(ended.frames.at(-1)?.alerts).toEqual([]);
  });

  it('goes round a closed area, and offers nothing when there is no way', async () => {
    const round = (await run('route_around')).route;
    expect(round?.path?.length).toBeGreaterThan(2);
    expect(round?.straightCrosses.length).toBeGreaterThan(0);
    expect((await run('no_route')).route?.path).toBeNull();
  }, 30_000);

  it.each([100, 250, 500] as const)(
    'keeps a %i m margin, measured again on the line that is drawn',
    async (metres) => {
      const { route, shapes } = await simulateGeofence('route_around', metres);
      expect(route?.clearanceM).toBe(metres);
      expect(route?.path).not.toBeNull();
      expect(route?.closestM ?? Infinity).toBeGreaterThanOrEqual(metres);
      if (route?.planned?.tooClose) {
        // A way that comes too close is never the one drawn.
        expect(route.outcome).toBe('rerouted');
        expect(route.path).not.toEqual(route.planned.path);
        expect(route.planned.closestM ?? Infinity).toBeLessThan(metres);
      } else {
        expect(route?.outcome).toBe('kept');
        expect(route?.planned?.closestM ?? Infinity).toBeGreaterThanOrEqual(metres);
      }
      // The margin is drawn, and is larger than the area it surrounds.
      const area = shapes.find(({ simulated }) => simulated);
      expect(area?.margin.length).toBeGreaterThan(0);
      const lons = (rings: number[][][]) => rings.flat().map(([lon]) => lon as number);
      expect(Math.min(...lons(area?.margin ?? []))).toBeLessThan(
        Math.min(...lons(area?.rings ?? [])),
      );
      const none = (await simulateGeofence('no_route', metres)).route;
      expect(none?.outcome).toBe('none');
      expect(none?.path).toBeNull();
      expect(none?.closestM).toBeNull();
    },
    30_000,
  );

  it.each([
    [100, 300],
    [250, 300],
    [250, 600],
    [500, 600],
  ] as const)(
    'with a %i m margin and GPS error of %i m, the line keeps it but the boat is not confirmed to',
    async (metres, gps) => {
      const weak = (await simulateGeofence('route_around', metres, gps)).route;
      const good = (await simulateGeofence('route_around', metres, 15)).route;
      // Planned from the geometry alone: GPS error changes nothing about the line.
      expect(weak?.path).toEqual(good?.path);
      expect(weak?.closestM).toBe(good?.closestM);
      expect(weak?.closestM ?? 0).toBeGreaterThanOrEqual(metres);
      expect(weak?.gpsAccuracyM).toBe(gps);
      expect(weak?.gpsBeyondMargin).toBe(true);
      expect(good?.gpsBeyondMargin).toBe(false);
    },
    60_000,
  );

  it('confirms nothing about the boat only when its GPS error is smaller than the margin', async () => {
    const route = (await simulateGeofence('route_around', 500, 300)).route;
    expect(route?.gpsBeyondMargin).toBe(false);
    const none = (await simulateGeofence('no_route', 100, 600)).route;
    expect(none?.path).toBeNull();
  }, 30_000);

  it('draws no margin where no trip is planned', async () => {
    const { shapes } = await simulateGeofence('approaching_restriction', 500);
    expect(shapes.every(({ margin }) => margin.length === 0)).toBe(true);
  });

  it('keeps a margin only from an area a verified source closes', async () => {
    // Two points 8 km apart, 200 m south of a 4 km square: the straight way is
    // short enough to be taken as it is.
    const from = { latitude: 9.678, longitude: 75.76 };
    const to = { latitude: 9.678, longitude: 75.84 };
    const square = (official: boolean) =>
      query(
        `INSERT INTO maritime_zones (name, kind, official, transit_rule, fishing_rule, geom)
         VALUES ('TEST square', 'restricted_area', $1, 'prohibited', 'prohibited',
                 ST_Multi(ST_MakeEnvelope(75.78, 9.68, 75.82, 9.72, 4326))::geography)`,
        [official],
      );
    const traced = (official: boolean) =>
      inSandbox(
        () => pool.connect(),
        async () => {
          await square(official);
          return tracePath({ origin: from, destination: to, insideZones: [], clearanceM: 500 });
        },
      );
    // Unverified: drawn, but it decides nothing about a route.
    const loose = await traced(false);
    expect(loose.ok && loose.path.points.length).toBe(2);
    expect(loose.ok && loose.path.closest).toBeNull();
    const kept = await traced(true);
    expect(kept.ok).toBe(true);
    if (kept.ok) {
      expect(kept.path.points.length).toBeGreaterThan(2);
      expect(kept.path.closest?.metres).toBeGreaterThanOrEqual(500);
    }
    expect((await query("SELECT 1 FROM maritime_zones WHERE name = 'TEST square'")).rowCount).toBe(
      0,
    );
  }, 30_000);
});

describe.skipIf(!usable)('the demonstration over HTTP', () => {
  const app = createApp();
  it('takes a scenario by name and nothing else', async () => {
    const post = (body: object) => request(app).post('/api/v1/simulation/geofence').send(body);
    expect((await post({ scenario: 'moving_away' })).status).toBe(200);
    expect((await post({ scenario: 'anything' })).status).toBe(400);
    expect((await post({ scenario: 'moving_away', latitude: 9, longitude: 79 })).status).toBe(400);
    // A margin is one of the demonstration settings, never a number of the caller's own.
    expect((await post({ scenario: 'route_around', clearanceM: 250 })).status).toBe(200);
    expect((await post({ scenario: 'route_around', clearanceM: 300 })).status).toBe(400);
    expect((await post({ scenario: 'route_around', clearanceM: '250' })).status).toBe(400);
    // So is the boat's GPS error.
    expect((await post({ scenario: 'route_around', gpsAccuracyM: 300 })).status).toBe(200);
    expect((await post({ scenario: 'route_around', gpsAccuracyM: 250 })).status).toBe(400);
  });
  it('lists the datasets with what each is worth', async () => {
    const { body, status } = await request(app).get('/api/v1/geo/datasets');
    expect(status).toBe(200);
    expect(JSON.stringify(body)).toContain('official_documentary');
  });
});
