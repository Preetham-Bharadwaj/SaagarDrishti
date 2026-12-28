import {
  compareAssessments,
  distanceToPath,
  kmhToKnots,
  kmToNm,
  ROUTE_RULES,
  ROUTE_SENTENCES,
  routeSentence,
  routeTrigger,
  soundsLikeEmergency,
  SUPPORTED_LOCALES,
  type GeoPoint,
  type MarineForecast,
  type Position,
  type RouteAssessment,
  type RouteOption,
  type RouteSample,
  type RouteWarning,
  type SafetyAlert,
  type WeatherForecast,
} from '@saagardrishti/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ROUTING_EN, ROUTING_KEYS, ROUTING_TRANSLATIONS } from '../../frontend/src/lib/i18nRouting';

/**
 * Route assessment through its API with every source a fixture, and the parts
 * that are pure on their own. The language model must never be called.
 * Coastline and area checks against real geometry are in safetyPostgis.test.ts.
 */

const world = {
  place: vi.fn(),
  trace: vi.fn(),
  alerts: vi.fn(),
  feed: vi.fn(),
  reports: vi.fn(),
  bulletins: vi.fn(),
  cyclones: vi.fn(),
  marine: vi.fn(),
  weather: vi.fn(),
  pfz: vi.fn(),
};
const modelCall = vi.fn();
vi.mock('../src/llm/providers', () => ({
  providerChain: () => [
    { name: 'gemini', model: 'test', timeoutMs: 1_000, client: { invoke: modelCall } },
  ],
  resetProviders: () => undefined,
}));
vi.mock('../src/services/routeNetwork', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/routeNetwork')>()),
  placeFacts: (...args: unknown[]) => world.place(...args),
  tracePath: (...args: unknown[]) => world.trace(...args),
}));
vi.mock('../src/services/alertService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/alertService')>()),
  findAlertsNear: (...args: unknown[]) => world.alerts(...args),
  alertFeedStatus: () => world.feed(),
}));
vi.mock('../src/services/zoneService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/zoneService')>()),
  hasInternationalBoundary: async () => false,
}));
vi.mock('../src/services/communityService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/communityService')>()),
  findReportsNear: (...args: unknown[]) => world.reports(...args),
}));

const uuid = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`;
const harbour = (n: number, name: string, longitude: number, latitude: number) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [longitude, latitude] },
  properties: { id: uuid(n), name, state: 'Karnataka', kind: 'fishing_harbour' },
});
const HARBOURS = [
  harbour(1, 'Near Harbour', 74.8, 13),
  harbour(2, 'Middle Harbour', 74.7, 13.4),
  harbour(3, 'Far Harbour', 74.5, 14.2),
];
vi.mock('../src/services/geoService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/geoService')>()),
  listFeatures: async () => HARBOURS,
  findFeatureByName: async (name: string) =>
    HARBOURS.find((item) => item.properties.name === name) ?? null,
  findFeaturesNearby: async (input: { origin: GeoPoint; radiusKm: number; limit: number }) => {
    const { haversineKm } = await import('../src/utils/geo');
    return HARBOURS.map((item) => ({
      ...item,
      properties: {
        ...item.properties,
        distanceKm: haversineKm(input.origin, {
          longitude: item.geometry.coordinates[0] as number,
          latitude: item.geometry.coordinates[1] as number,
        }),
      },
    }))
      .filter((item) => item.properties.distanceKm <= input.radiusKm)
      .sort((a, b) => a.properties.distanceKm - b.properties.distanceKm)
      .slice(0, input.limit);
  },
}));
vi.mock('../src/datasources', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/datasources')>()),
  // Never the network. Its own tests are in providers.test.ts.
  fetchHighSeasForecast: async () => ({
    ok: false,
    error: 'not asked in this test',
    source: {
      id: 'imd-high-seas',
      name: 'IMD',
      url: '',
      status: 'unavailable',
      retrievedAt: null,
      ageSeconds: null,
    },
  }),
  fetchMarineForecasts: (...args: unknown[]) => world.marine(...args),
  fetchWeatherForecasts: (...args: unknown[]) => world.weather(...args),
  fetchSeaAreaBulletins: () => world.bulletins(),
  fetchCoastalBulletins: () => world.bulletins(),
  fetchPortWarnings: () => world.bulletins(),
  fetchCyclonesWithFallback: () => world.cyclones(),
  fetchPfzAdvisories: (...args: unknown[]) => world.pfz(...args),
}));

const { createApp } = await import('../src/app');
const { clearSharedReads } = await import('../src/services/safetyMonitor');
const { CoastlineUnavailable } = await import('../src/services/routeNetwork');
const { findPath, makeGrid, nearestOpenCells, straighten } =
  await import('../src/services/routeGraph');
const { judgeRoute, rankOptions, readSample, samplePoints, selectOption, tellsToStayAshore } =
  await import('../src/services/routeAssessment');
const { haversineKm } = await import('../src/utils/geo');

const { planWithRules } = await import('../src/llm/planner');

const app = createApp();
/** At sea, about 43 km off Near Harbour. */
const BOAT: GeoPoint = { latitude: 13, longitude: 74.4 };

const source = (id: string, status = 'live') => ({
  id,
  name: id,
  url: null,
  status,
  retrievedAt: new Date().toISOString(),
  ageSeconds: 0,
});
const hours = <T>(make: (index: number) => T): Array<T & { time: string }> =>
  Array.from({ length: 48 }, (_, index) => ({
    ...make(index),
    time: new Date(
      Math.floor(Date.now() / 3_600_000) * 3_600_000 + index * 3_600_000,
    ).toISOString(),
  }));
const sea = (wave: (index: number) => number | null) => ({
  ok: true,
  source: source('open-meteo-marine'),
  value: { hours: hours((i) => ({ waveHeightM: wave(i), swellWaveHeightM: 0.3 })) },
});
const air = (wind: number) => ({
  ok: true,
  source: source('open-meteo-forecast'),
  value: {
    hours: hours(() => ({
      windSpeedKmh: wind,
      windGustKmh: wind,
      visibilityM: 20_000,
      weatherCode: 0,
    })),
  },
});
const down = (id: string) => ({ ok: false, source: source(id, 'unavailable'), error: 'HTTP 500' });

const warning = (headline: string) => ({
  id: 'w1',
  kind: 'high_wave',
  severity: 'severe',
  headline,
  description: null,
  areas: ['Karnataka'],
  issuedBy: 'INCOIS',
  issuedAt: new Date().toISOString(),
  effectiveFrom: new Date(Date.now() - 3_600_000).toISOString(),
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  polygon: null,
  centroid: BOAT,
  sourceId: 'ndma-sachet',
  sourceUrl: 'https://sachet.ndma.gov.in/',
});

beforeEach(() => {
  clearSharedReads();
  modelCall.mockReset();
  world.place.mockReset().mockResolvedValue({ onLand: false, coastKm: 40, zones: [] });
  world.trace
    .mockReset()
    .mockImplementation(async (input: { origin: GeoPoint; destination: GeoPoint }) => ({
      ok: true,
      path: {
        points: [input.origin, input.destination],
        distanceKm: Math.round(haversineKm(input.origin, input.destination) * 11) / 10,
        areas: [],
        avoided: [],
        outsideWaters: false,
        startUncheckedKm: 0,
        endUncheckedKm: 4,
      },
    }));
  world.alerts.mockReset().mockResolvedValue([]);
  world.feed.mockReset().mockResolvedValue({
    status: 'checked',
    checkedAt: new Date().toISOString(),
  });
  world.reports.mockReset().mockResolvedValue([]);
  world.bulletins.mockReset().mockResolvedValue({
    ok: true,
    value: [],
    source: source('imd-marine-bulletin'),
  });
  const none = { ok: true, value: [], source: source('imd-cyclone') };
  world.cyclones.mockReset().mockResolvedValue({ used: none, primary: none });
  world.marine
    .mockReset()
    .mockImplementation(async (points: GeoPoint[]) => points.map(() => sea(() => 0.6)));
  world.weather
    .mockReset()
    .mockImplementation(async (points: GeoPoint[]) => points.map(() => air(10)));
  world.pfz.mockReset().mockResolvedValue({
    source: source('incois-pfz'),
    advisories: [
      {
        id: 'pfz-1',
        advisoryDate: new Date().toISOString().slice(0, 10),
        lines: [
          [
            [74, 13],
            [74, 13.4],
          ],
        ],
        nearestPoint: { latitude: 13, longitude: 74 },
      },
    ],
  });
});

const gps = (change: object = {}) => ({
  origin: BOAT,
  originSource: 'gps',
  locatedAt: new Date().toISOString(),
  accuracyM: 20,
  ...change,
});
const plan = (body: object) => request(app).post('/api/v1/route/plan').send(body);
async function assess(body: object): Promise<RouteAssessment> {
  const response = await plan(body);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body.assessment as RouteAssessment;
}
const names = (assessment: RouteAssessment) =>
  assessment.options.map((option) => option.destination.name);

describe('asking for a route', () => {
  it.each([
    ['no destination', gps()],
    ['a latitude off the globe', gps({ origin: { latitude: 99, longitude: 74 }, mode: 'return' })],
    ['a speed no boat makes', gps({ mode: 'return', speedKmh: 500 })],
    ['a departure last week', gps({ mode: 'return', departAt: '2020-01-01T00:00:00Z' })],
    ['a harbour id that is not one', gps({ mode: 'return', homeHarbourId: "'; DROP" })],
  ])('refuses %s', async (_, body) => {
    expect((await plan(body)).status).toBe(400);
  });

  it('does not swap an unknown destination for a known one', async () => {
    const response = await plan(gps({ destinationName: 'Atlantis' }));
    expect(response.status).toBe(404);
    expect(response.body.error.message).toContain('Near Harbour');
  });

  it('asks which harbour someone inland leaves from', async () => {
    world.place.mockResolvedValue({ onLand: true, coastKm: 300, zones: [] });
    const { body } = await plan(
      gps({
        origin: { latitude: 12.97, longitude: 77.59 },
        destinationType: 'fishing_zone',
        destinationId: 'pfz-1',
        destination: { latitude: 13, longitude: 74 },
      }),
    );
    expect(body.assessment).toBeNull();
    expect(body.route).toBeNull();
    expect(body.departureChoices[0].name).toBe('Near Harbour');
  });

  it('then starts there and says so', async () => {
    const result = await assess(
      gps({
        origin: { latitude: 12.97, longitude: 77.59 },
        departureHarbourId: uuid(1),
        destinationType: 'fishing_zone',
        destinationId: 'pfz-1',
        destination: { latitude: 13, longitude: 74 },
      }),
    );
    expect(result.departure?.name).toBe('Near Harbour');
    expect(result.limitations.map(({ code }) => code)).toContain('li_departure');
  });

  it('heads for a point on the advisory line, or nowhere', async () => {
    const zone = { destinationType: 'fishing_zone', destinationId: 'pfz-1' };
    const result = await assess(gps({ ...zone, destination: { latitude: 13.2, longitude: 74 } }));
    expect(result.options[0]?.destination.point.longitude).toBeCloseTo(74, 3);
    const gone = gps({ ...zone, destination: { latitude: 10, longitude: 72 } });
    expect((await plan(gone)).status).toBe(404);
    world.pfz.mockResolvedValue({ source: source('incois-pfz', 'unavailable'), advisories: [] });
    expect((await plan(gps(zone))).status).toBe(503);
  });

  it('plans nothing without a coastline', async () => {
    world.place.mockRejectedValue(new CoastlineUnavailable('empty'));
    expect((await plan(gps({ mode: 'return' }))).status).toBe(503);
  });
});

describe('returning to shore', () => {
  it('compares several harbours, and needs no model', async () => {
    const result = await assess(gps({ mode: 'return' }));
    expect(names(result).sort()).toEqual(['Far Harbour', 'Middle Harbour', 'Near Harbour']);
    expect(result.options.find(({ id }) => id === result.selectedId)?.destination.name).toBe(
      'Near Harbour',
    );
    expect(modelCall).not.toHaveBeenCalled();
    // One request each for waves and wind, however many harbours.
    expect(world.marine).toHaveBeenCalledTimes(1);
    expect(world.weather).toHaveBeenCalledTimes(1);
  });

  it('gives valid GeoJSON positions and keeps sailing and straight distance apart', async () => {
    const { options } = await assess(gps({ mode: 'return' }));
    for (const option of options) {
      const path = option.plan?.path as Position[];
      expect(path[0]).toEqual([BOAT.longitude, BOAT.latitude]);
      expect(option.plan?.totalDistanceKm).toBeGreaterThan(option.destination.straightLineKm);
    }
  });

  it('puts a farther harbour first when the sea is calmer on the way there', async () => {
    world.marine.mockImplementation(async (points: GeoPoint[]) =>
      points.map((point) => sea(() => (point.latitude > 13.03 ? 0.5 : 2.9))),
    );
    const result = await assess(gps({ mode: 'return' }));
    const first = result.options[0] as RouteOption;
    const near = result.options.find(({ destination }) => destination.name === 'Near Harbour');
    expect(first.destination.name).not.toBe('Near Harbour');
    expect(first.plan?.totalDistanceKm).toBeGreaterThan(near?.plan?.totalDistanceKm ?? 999);
  });

  it.each([
    [1.4, true],
    [1.6, false],
  ])('offers a calmer path %s times as long: %s', async (times, offered) => {
    // Rough on the straight line at 13° N, calm a little to the south of it.
    world.marine.mockImplementation(async (points: GeoPoint[]) =>
      points.map((point) => sea(() => (point.latitude < 12.95 ? 0.5 : 2.9))),
    );
    const direct = world.trace.getMockImplementation() as (input: unknown) => Promise<{
      ok: true;
      path: { points: GeoPoint[]; distanceKm: number };
    }>;
    world.trace.mockImplementation(async (input: { weight?: unknown }) => {
      const found = await direct(input);
      if (!input.weight) return found;
      const points = found.path.points.map((point) => ({ ...point, latitude: 12.8 }));
      return {
        ...found,
        path: { ...found.path, points, distanceKm: found.path.distanceKm * times },
      };
    });
    const { options } = await assess(gps({ mode: 'return', preferCalm: true }));
    expect(options.some(({ strategy }) => strategy === 'calmer')).toBe(offered);
  });

  it('rules out a harbour it cannot reach over water, and draws no line to it', async () => {
    const straight = world.trace.getMockImplementation() as (input: unknown) => Promise<unknown>;
    world.trace.mockImplementation(async (input: { destination: GeoPoint }) =>
      input.destination.latitude === 13
        ? { ok: false, code: 'ex_restricted', name: 'Test firing range' }
        : straight(input),
    );
    const result = await assess(gps({ mode: 'return' }));
    const near = result.options.at(-1) as RouteOption;
    expect(near).toMatchObject({ status: 'excluded', plan: null });
    expect(routeSentence(near.reasons[0] as never, 'en')).toContain('Test firing range');
    expect(result.selectedId).not.toBe(near.id);
  });

  it('offers the harbour the boat left from', async () => {
    const result = await assess(gps({ mode: 'return', homeHarbourId: uuid(3) }));
    expect(result.options.find(({ destination }) => destination.home)?.destination.name).toBe(
      'Far Harbour',
    );
  });

  it('suggests nothing when the forecast is missing', async () => {
    world.weather.mockImplementation(async (points: GeoPoint[]) =>
      points.map(() => down('open-meteo-forecast')),
    );
    const result = await assess(gps({ mode: 'return' }));
    expect(result.selectedId).toBeNull();
    expect(result.options.every(({ status }) => status === 'insufficient_evidence')).toBe(true);
  });

  it('suggests nothing when no official warning source was read', async () => {
    world.feed.mockResolvedValue({ status: 'unavailable', checkedAt: null });
    world.bulletins.mockResolvedValue(down('imd-marine-bulletin'));
    const result = await assess(gps({ mode: 'return' }));
    expect(result.selectedId).toBeNull();
    expect(result.options[0]?.reasons.map(({ code }) => code)).toContain('warnings_unverified');
  });

  it('does not start from an old or a very rough position', async () => {
    const old = new Date(Date.now() - 3_600_000).toISOString();
    for (const bad of [{ locatedAt: old }, { accuracyM: 50_000 }]) {
      const result = await assess(gps({ mode: 'return', ...bad }));
      expect(result.selectedId).toBeNull();
      expect(result.options[0]?.reasons.map(({ code }) => code)).toContain('in_position');
    }
  });

  it('shows a commercial port that is nearer, and never suggests it', async () => {
    const [near] = HARBOURS;
    if (!near) throw new Error('no harbour');
    near.properties.kind = 'major_port';
    try {
      const result = await assess(gps({ mode: 'return' }));
      const port = result.options.find(({ destination }) => destination.id === uuid(1));
      expect(port?.status).toBe('insufficient_evidence');
      expect(port?.reasons.map(({ code }) => code)).toContain('in_commercial');
      expect(result.options.find(({ id }) => id === result.selectedId)?.destination.id).toBe(
        uuid(2),
      );
      // Theirs by their own choice: the harbour they left from.
      const home = await assess(gps({ mode: 'return', homeHarbourId: uuid(1) }));
      const own = home.options.find(({ destination }) => destination.id === uuid(1));
      expect(own?.reasons.map(({ code }) => code)).not.toContain('in_commercial');
    } finally {
      near.properties.kind = 'fishing_harbour';
    }
  });

  it('still brings a boat home under a stay-ashore warning', async () => {
    world.alerts.mockResolvedValue([
      warning('High waves. Fishermen are advised not to venture into the sea'),
    ]);
    const home = await assess(gps({ mode: 'return' }));
    expect(home.selectedId).not.toBeNull();
    expect(home.options[0]).toMatchObject({ status: 'caution' });
    const out = await assess(
      gps({
        destinationType: 'fishing_zone',
        destinationId: 'pfz-1',
        destination: { latitude: 13, longitude: 74 },
      }),
    );
    expect(out.options[0]).toMatchObject({ status: 'excluded', plan: null });
    expect(out.selectedId).toBeNull();
  });

  it('states the speed, and whose it is', async () => {
    expect((await assess(gps({ mode: 'return' }))).speed).toEqual({ kmh: 15, assumed: true });
    const fast = await assess(gps({ mode: 'return', speedKmh: 30 }));
    expect(fast.speed).toEqual({ kmh: 30, assumed: false });
    const first = fast.options[0]?.plan;
    expect(first?.estimatedHours).toBeCloseTo((first?.totalDistanceKm ?? 0) / 30, 1);
  });

  it('never says a route is safe', async () => {
    const result = await assess(gps({ mode: 'return' }));
    expect(JSON.stringify(result)).not.toMatch(/\b(is|are|completely|guaranteed) safe\b/i);
    expect(result.limitations.map(({ code }) => code)).toEqual(
      expect.arrayContaining(['li_grid', 'li_depth', 'li_speed']),
    );
  });
});

describe('finding a way', () => {
  const a = { latitude: 10, longitude: 70 };
  const b = { latitude: 10, longitude: 72 };
  /** A wall at 71°E, open only in the north or not at all. */
  const walled = (gap: boolean) => {
    const grid = makeGrid(a, b);
    const col = Math.round((71 - grid.minLon) / grid.lonStep);
    grid.blocked.forEach((row, index) => {
      if (!gap || index < grid.rows - 4) row[col] = row[col + 1] = true;
    });
    const link = (point: GeoPoint) =>
      nearestOpenCells(grid, point, 1, 20).map((cell) => ({ cell, costKm: 1 }));
    const cells = findPath({ grid, starts: link(a), goals: link(b), target: b });
    return { grid, cells };
  };

  it('goes round a wall, also after straightening', () => {
    const { grid, cells } = walled(true);
    expect(cells).not.toBeNull();
    const line = straighten(grid, cells ?? []);
    expect(line.length).toBeLessThan((cells ?? []).length);
    expect(Math.max(...line.map((cell) => cell.row))).toBeGreaterThanOrEqual(grid.rows - 4);
    expect(line.every((cell) => !grid.blocked[cell.row]?.[cell.col])).toBe(true);
  });

  it('finds none through a closed wall', () => {
    expect(walled(false).cells).toBeNull();
  });
});

describe('judging a way', () => {
  const start = new Date('2026-12-16T00:00:00Z');
  const path = [
    { latitude: 13, longitude: 74 },
    { latitude: 13, longitude: 75 },
  ];
  const forecast = (wave: (hour: number) => number | null) =>
    ({
      hours: Array.from({ length: 24 }, (_, i) => ({
        time: new Date(start.getTime() + i * 3_600_000).toISOString(),
        waveHeightM: wave(i),
      })),
    }) as unknown as MarineForecast;
  const wind = {
    hours: forecast(() => 0).hours.map(({ time }) => ({ time, windSpeedKmh: 10 })),
  } as unknown as WeatherForecast;
  const samplesOf = (marine: MarineForecast | null, departs = start): RouteSample[] =>
    samplePoints(path, departs, 15).map((place) => readSample(place, marine, wind));
  const judge = (change: object) =>
    judgeRoute({
      samples: samplesOf(forecast(() => 0.5)),
      warnings: [],
      areas: [],
      outsideWaters: false,
      communityReports: 0,
      warningsRead: true,
      positionUsable: true,
      maxWaveHeightM: null,
      returning: false,
      ...change,
    });

  it('reads the forecast for the hour the boat gets there', () => {
    const samples = samplesOf(forecast((hour) => hour / 10));
    expect(samples[0]?.waveM).toBe(0);
    // 108 km at 15 km/h: a little over seven hours.
    expect(samples.at(-1)?.waveM).toBeCloseTo(0.7, 5);
    expect(
      samplesOf(
        forecast(() => 1),
        new Date('2026-12-20T00:00:00Z'),
      )[0]?.waveM,
    ).toBeNull();
  });

  it('never counts a missing forecast in a route’s favour', () => {
    const full = judge({ samples: samplesOf(forecast(() => 0.5)) });
    const partial = judge({ samples: samplesOf(forecast((hour) => (hour === 4 ? null : 0.5))) });
    expect(partial.exposure ?? Infinity).toBeGreaterThanOrEqual(full.exposure ?? 0);
    expect(judge({ samples: samplesOf(null) })).toMatchObject({
      status: 'insufficient_evidence',
      exposure: null,
    });
  });

  it('keeps reports by fishermen a caution, apart from official warnings', () => {
    expect(judge({ communityReports: 2 })).toMatchObject({
      status: 'caution',
      reasons: [{ code: 'ca_community', params: { n: 2 } }],
    });
  });

  it('says only "may pass through" an area whose outline is approximate', () => {
    // Found in Phase 8C.1: a route was said to pass through Gulf of Mannar Marine
    // National Park, drawn here as a circle round its published centre.
    const park = 'Gulf of Mannar Marine National Park';
    expect(judge({ areas: [park], approximateAreas: [park] }).reasons).toEqual([
      { code: 'ca_zone_approx', params: { name: park } },
    ]);
    expect(judge({ areas: [park] }).reasons).toEqual([{ code: 'ca_zone', params: { name: park } }]);
    for (const locale of SUPPORTED_LOCALES) {
      const said = routeSentence({ code: 'ca_zone_approx', params: { name: park } }, locale);
      expect(said, locale).toContain(park);
      expect(said, locale).not.toBe(
        routeSentence({ code: 'ca_zone', params: { name: park } }, locale),
      );
    }
  });

  it('keeps to the user’s own wave limit', () => {
    expect(judge({ samples: samplesOf(forecast(() => 1.8)), maxWaveHeightM: 1.5 }).status).toBe(
      'excluded',
    );
  });

  it('never lets a short way buy back an exclusion', () => {
    const make = (id: string, status: string, km: number) =>
      ({
        id,
        status,
        strategy: 'shortest',
        exposure: km / 100,
        worst: { level: 'low', waveM: 0.5 },
        warnings: [] as RouteWarning[],
        destination: { id },
        plan: { totalDistanceKm: km },
      }) as unknown as RouteOption;
    const ranked = rankOptions([make('near', 'excluded', 1), make('far', 'caution', 90)]);
    expect(ranked.map(({ id }) => id)).toEqual(['far', 'near']);
    expect(selectOption(ranked, true).selected?.id).toBe('far');
    expect(selectOption([ranked[1] as RouteOption], true).selected).toBeNull();
  });

  it('knows an order to stay ashore from a mention of fishing', () => {
    expect(tellsToStayAshore('Fishermen are advised not to venture into the sea')).toBe(true);
    expect(tellsToStayAshore('Total suspension of fishing operations')).toBe(true);
    expect(tellsToStayAshore('Fishing harbours should watch for swell')).toBe(false);
  });
});

describe('noticing that a route no longer holds', () => {
  const now = Date.parse('2026-12-16T06:00:00Z');
  const path: Position[] = [
    [74, 13],
    [75, 13],
  ];
  const fix = (latitude: number, longitude: number, change: object = {}) => ({
    point: { latitude, longitude },
    accuracyM: 20,
    at: new Date(now).toISOString(),
    ...change,
  });
  const look = (change: object) =>
    routeTrigger({
      assessment: {
        origin: { latitude: 13, longitude: 74 },
        expiresAt: new Date(now + 1_000).toISOString(),
        mode: 'return',
      },
      path,
      fix: fix(13, 74.02),
      alerts: [],
      known: {},
      nowMs: now,
      ...change,
    })?.code ?? null;
  const alert = {
    id: 'a',
    severity: 'severe',
    hazardClass: 'official_warning',
    status: 'active',
  } as unknown as SafetyAlert;

  it.each([
    ['on the way', {}, null],
    ['moved on', { fix: fix(13, 74.3) }, 'moved'],
    ['off the way', { fix: fix(13.05, 74.02) }, 'deviated'],
    ['within the GPS error', { fix: fix(13.05, 74.02, { accuracyM: 4_000 }) }, null],
    ['an old fix', { fix: fix(13.5, 74, { at: new Date(now - 3_600_000).toISOString() }) }, null],
    ['a new warning', { alerts: [alert] }, 'new_warning'],
    ['a known warning', { alerts: [alert], known: { a: 'severe' } }, null],
    ['a warning grown worse', { alerts: [alert], known: { a: 'moderate' } }, 'new_warning'],
    ['too old', { nowMs: now + 2_000 }, 'expired'],
  ])('%s', (_, change, expected) => {
    expect(look(change)).toBe(expected);
  });

  it('says what changed, and when the old choice is gone', () => {
    const option = (id: string, waveM: number) =>
      ({
        id,
        strategy: 'shortest',
        status: 'caution',
        destination: { type: 'harbour', id, name: id, point: BOAT },
        plan: {},
        worst: { waveM, windKmh: 10, gustKmh: null },
        warnings: [],
      }) as unknown as RouteOption;
    const next = {
      selectedId: 'b',
      options: [option('b', 0.5), option('a', 2)],
    } as unknown as RouteAssessment;
    const codes = compareAssessments(option('a', 0.8), next).changes.map(({ code }) => code);
    expect(codes).toEqual(['waves', 'other_first']);
    expect(compareAssessments(option('z', 1), next)).toEqual({
      current: null,
      changes: [{ code: 'gone', params: {} }],
    });
  });

  it('measures in kilometres, not degrees', () => {
    expect(distanceToPath({ latitude: 13.1, longitude: 74.5 }, path)?.km).toBeCloseTo(11.06, 1);
    expect(kmToNm(18.52)).toBeCloseTo(10);
    expect(kmhToKnots(18.52)).toBeCloseTo(10);
    expect(ROUTE_RULES.cooldownMs).toBeGreaterThanOrEqual(60_000);
  });
});

describe('reading a question about a trip', () => {
  it.each([
    'Take me to the nearest fishing zone',
    'Show me the route to the best fishing zone',
    'Is there another route to the fishing zone?',
    'मुझे सबसे नज़दीकी मछली क्षेत्र तक ले चलो',
  ])('goes to a zone, not a harbour: %s', (question) => {
    const read = planWithRules(question);
    expect(read.agents).toEqual(expect.arrayContaining(['route_agent', 'pfz_agent']));
    expect(read.destinationHint).toBeNull();
    expect(read.capabilities).not.toContain('RETURN_TO_SHORE');
  });

  it('does not take "why this route" for "why has the catch fallen"', () => {
    expect(planWithRules('Why did you choose this route?')).toMatchObject({
      intent: 'navigation',
      capabilities: ['EXPLAIN_ROUTE'],
    });
  });

  it('still reads a fishing harbour as a harbour', () => {
    expect(planWithRules('Take me back to the fishing harbour').agents).not.toContain('pfz_agent');
  });
});

describe('words', () => {
  it('hears an emergency in plain words', () => {
    for (const text of ['Mayday! taking water', 'नाव डूब रही है', 'ದೋಣಿ ಮುಳುಗುತ್ತಿದೆ']) {
      expect(soundsLikeEmergency(text), text).toBe(true);
    }
    for (const text of ['Help me return to shore', 'Where is the nearest fishing zone?']) {
      expect(soundsLikeEmergency(text), text).toBe(false);
    }
  });

  it('says the same figures in every language', () => {
    const holes = (text: string): string[] => [...(text.match(/\{\w+\}/g) ?? [])].sort();
    const locales = ['hi', 'mr', 'bn', 'ta', 'te', 'ml', 'kn', 'gu', 'or'];
    const english = ROUTE_SENTENCES.en as Record<string, string>;
    for (const locale of locales) {
      const table = ROUTE_SENTENCES[locale as keyof typeof ROUTE_SENTENCES] as Record<
        string,
        string
      >;
      for (const [key, text] of Object.entries(english)) {
        expect(holes(table[key] ?? ''), `${locale} ${key}`).toEqual(holes(text));
      }
      for (const key of ROUTING_KEYS) {
        expect(holes(ROUTING_TRANSLATIONS[locale]?.[key] ?? 'missing'), `${locale} ${key}`).toEqual(
          holes(ROUTING_EN[key]),
        );
        expect(ROUTING_TRANSLATIONS[locale]?.[key], `${locale} ${key}`).toBeTruthy();
      }
    }
  });
});
