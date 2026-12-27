import {
  rankPfz,
  type AgentFindings,
  type ChatClientContext,
  type GeoPoint,
  type PfzAdvisory,
  type RouteRequest,
} from '@saagardrishti/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Trips from one harbour after another in the same conversation. The coast, the
 * advisories, the sea and the route service are fixtures; the planning, the
 * place, the PFZ agent, the ranking, the route agent and the answer are real.
 * The land between the seas on a real coastline is in safetyPostgis.test.ts.
 */

vi.mock('../src/db/pool', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/db/pool')>()),
  query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
}));
vi.mock('../src/llm/providers', () => ({
  providerChain: () => [],
  resetProviders: () => undefined,
}));

type Sea = 'west' | 'east' | 'andaman';
const HARBOURS: Record<string, { at: GeoPoint; state: string; sea: Sea }> = {
  'Chennai Port': { at: { latitude: 13.1, longitude: 80.3 }, state: 'Tamil Nadu', sea: 'east' },
  'New Mangalore Port': {
    at: { latitude: 12.93, longitude: 74.81 },
    state: 'Karnataka',
    sea: 'west',
  },
  'Kochi Port': { at: { latitude: 9.97, longitude: 76.24 }, state: 'Kerala', sea: 'west' },
  'Visakhapatnam Port': {
    at: { latitude: 17.69, longitude: 83.3 },
    state: 'Andhra Pradesh',
    sea: 'east',
  },
  'Mormugao Port': { at: { latitude: 15.41, longitude: 73.8 }, state: 'Goa', sea: 'west' },
  'Kolkata Port': { at: { latitude: 21.6, longitude: 88.2 }, state: 'West Bengal', sea: 'east' },
  'Mumbai Port': { at: { latitude: 18.94, longitude: 72.84 }, state: 'Maharashtra', sea: 'west' },
  'Port Blair Harbour': {
    at: { latitude: 11.67, longitude: 92.76 },
    state: 'Andaman and Nicobar Islands',
    sea: 'andaman',
  },
};
type Port = keyof typeof HARBOURS & string;
const at = (port: Port): GeoPoint => (HARBOURS[port] as { at: GeoPoint }).at;

vi.mock('../src/services/geoService', async (importOriginal) => {
  const list = () =>
    Object.entries(HARBOURS).map(([name, { at: point, state }]) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [point.longitude, point.latitude] },
      properties: { id: name, name, state, kind: 'major_port' },
    }));
  return {
    ...(await importOriginal<typeof import('../src/services/geoService')>()),
    listFeatures: vi.fn(async () => list()),
    findFeatureByName: vi.fn(
      async (name: string) =>
        list().find((entry) => entry.properties.name.toLowerCase().includes(name.toLowerCase())) ??
        null,
    ),
    findNearestFeature: vi.fn(async () => null),
    findFeaturesNearby: vi.fn(async () => []),
  };
});

/** Which water a point of these fixtures is in: theirs alone, not the app's. */
const seaOf = (point: GeoPoint): Sea => {
  const near = Object.values(HARBOURS)
    .map(({ at: harbour, sea }) => ({ sea, km: haversineKm(point, harbour) }))
    .sort((a, b) => a.km - b.km);
  return (near[0] as { sea: Sea }).sea;
};
const landBetween = vi.fn();
const trace = vi.fn();
vi.mock('../src/services/routeNetwork', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/routeNetwork')>()),
  placeFacts: async () => ({ onLand: false, coastKm: 0, zones: [] }),
  landPastHarbour: (...args: unknown[]) => landBetween(...args),
  tracePath: (...args: unknown[]) => trace(...args),
}));
vi.mock('../src/services/zoneService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/zoneService')>()),
  listZoneGeometries: vi.fn(async () => []),
  restrictedAreasCrossed: vi.fn(async () => []),
  checkGeofence: vi.fn(async () => ({ checks: [] })),
}));

const advisories = vi.fn();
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
  fetchPfzAdvisories: (...args: unknown[]) => advisories(...args),
}));
const zoneConditions = vi.fn();
vi.mock('../src/services/zoneComparison', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/zoneComparison')>()),
  attachZoneConditions: (...args: unknown[]) => zoneConditions(...args),
}));
const assess = vi.fn();
vi.mock('../src/services/routeService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/routeService')>()),
  assessRoutes: (...args: unknown[]) => assess(...args),
}));

const { bearingDeg, haversineKm } = await import('../src/utils/geo');
const { weatherAgent } = await import('../src/agents/weatherAgent');
const { oceanDataAgent } = await import('../src/agents/oceanDataAgent');
const { gisRiskAgent } = await import('../src/agents/gisRiskAgent');
const { communityAgent } = await import('../src/agents/communityAgent');
const { graphOrchestrator } = await import('../src/services/agentOrchestrator');
const { emptyContext, parseContext } = await import('../src/services/conversationContext');
const { talk } = await import('../src/llm/talkText');

type Memory = ReturnType<typeof emptyContext>;
const today = new Date().toISOString().slice(0, 10);

/** Three zones off every harbour, the nearest first, named after it. */
const OFF: ReadonlyArray<readonly [km: number, waveM: number]> = [
  [30, 1.1],
  [60, 1],
  [75, 0.9],
];
const SEAWARD: Record<Sea, number> = { west: -1, east: 1, andaman: 1 };
const zoneId = (port: Port, n: number): string => `${port}#${n}`;
const ZONES = Object.entries(HARBOURS).flatMap(([port, { at: harbour, sea }]) =>
  OFF.map(([km, waveM], index) => {
    const perDegree = 111.2 * Math.cos((harbour.latitude * Math.PI) / 180);
    const point = {
      latitude: harbour.latitude,
      longitude: harbour.longitude + (SEAWARD[sea] * km) / perDegree,
    };
    return { id: zoneId(port, index + 1), point, waveM };
  }),
);
const advisoriesFrom = (origin: GeoPoint): PfzAdvisory[] =>
  ZONES.map(({ id, point }) => ({
    id,
    advisoryDate: today,
    lines: [
      [
        [point.longitude, point.latitude - 0.01],
        [point.longitude, point.latitude + 0.01],
      ],
    ],
    nearestPoint: point,
    distanceKm: haversineKm(origin, point),
    bearingDeg: bearingDeg(origin, point),
    description: null,
    geofenceWarning: null,
  }));

/** What the route service gives: a checked line, or none over land. */
const routeTo = (request: RouteRequest, sailable: boolean) => {
  const destination = request.destination as GeoPoint;
  const straightLineKm = haversineKm(request.origin, destination);
  const km = straightLineKm * 1.1;
  return {
    assessment: {
      requestId: 'r',
      assessedAt: new Date().toISOString(),
      expiresAt: new Date().toISOString(),
      mode: 'outbound',
      origin: request.origin,
      departure: null,
      departAt: request.departAt ?? new Date().toISOString(),
      speed: { kmh: 15, assumed: true },
      options: [
        {
          id: 'o1',
          destination: {
            type: 'fishing_zone',
            id: request.destinationId ?? null,
            name: request.destinationName ?? null,
            point: destination,
            straightLineKm,
            source: 'INCOIS',
          },
          strategy: 'shortest',
          status: sailable ? 'candidate_for_comparison' : 'excluded',
          plan: sailable
            ? {
                origin: request.origin,
                destination,
                destinationName: request.destinationName ?? null,
                legs: [],
                path: [
                  [request.origin.longitude, request.origin.latitude],
                  [destination.longitude, destination.latitude],
                ],
                totalDistanceKm: km,
                estimatedHours: km / 15,
                assumedSpeedKmh: 15,
                risk: 'low',
                avoided: ['land'],
                caveats: [],
              }
            : null,
          reasons: sailable ? [] : [{ code: 'ex_no_path' }],
          limitations: [],
          samples: [],
          coverage: 1,
          worst: { level: 'low', waveM: 1, swellM: 0.5, windKmh: 12, gustKmh: 15 },
          exposure: 1,
          warnings: [],
        },
      ],
      selectedId: sailable ? 'o1' : null,
      selection: { code: sailable ? 'se_only' : 'se_none' },
      limitations: [],
      sources: [],
      datasets: [],
    },
  };
};

beforeEach(() => {
  advisories.mockReset().mockImplementation(async (origin: GeoPoint) => ({
    advisories: advisoriesFrom(origin),
    stored: false,
    unreadable: 0,
    source: {
      id: 'incois-pfz',
      name: 'INCOIS',
      status: 'live',
      retrievedAt: new Date().toISOString(),
    },
  }));
  landBetween
    .mockReset()
    .mockImplementation(async (origin: GeoPoint, ends: GeoPoint[]) =>
      ends.map((end) => (seaOf(origin) === seaOf(end) ? 0 : 400)),
    );
  trace.mockReset().mockResolvedValue({ ok: false, code: 'ex_no_path' });
  zoneConditions.mockReset().mockImplementation(async (list: PfzAdvisory[]) => ({
    advisories: list.map((advisory) => ({
      ...advisory,
      conditions: {
        windowLabel: 'the trip',
        maxWaveHeightM: ZONES.find(({ id }) => id === advisory.id)?.waveM ?? null,
        maxWindKmh: 15,
        level: 'low',
        officialWarning: null,
        warningsChecked: true,
      },
    })),
    sources: [],
    checked: list.length,
  }));
  assess
    .mockReset()
    .mockImplementation(async (request: RouteRequest) =>
      routeTo(
        request,
        seaOf(request.origin) === seaOf(request.destination as GeoPoint) &&
          haversineKm(request.origin, request.destination as GeoPoint) < 400,
      ),
    );
  const fake = (agent: typeof weatherAgent, findings: AgentFindings): void => {
    vi.spyOn(agent, 'run').mockResolvedValue({
      findings,
      evidence: [],
      sources: [],
      status: 'ok',
      summary: 'fixture',
    });
  };
  fake(weatherAgent, {
    marine: {
      location: at('Chennai Port'),
      timezone: 'Asia/Kolkata',
      hours: [],
      summary: { maxWaveHeightM: 0.9, maxSwellHeightM: 0.5, meanSeaSurfaceTemperatureC: 28 },
    },
  });
  fake(oceanDataAgent, {});
  fake(gisRiskAgent, {
    alertFeed: { status: 'checked', checkedAt: new Date().toISOString() },
    alerts: [],
    bulletinsRead: true,
    bulletins: [],
  });
  fake(communityAgent, {});
});

const ZONE_AND_ROUTE = (port: string, when = 'today') =>
  `Can I go fishing ${when} from ${port}? Show me the nearest zone and route.`;

/** One phone, with a harbour picked on it, asking one thing after another. */
function conversationAt(own: Port) {
  let conversation: Memory = emptyContext();
  return async (content: string, extra: ChatClientContext = {}) => {
    const result = await graphOrchestrator.handle({
      content,
      location: at(own),
      locale: 'en',
      client: { locationSource: 'manual', harbourName: own, ...extra },
      conversation,
    });
    // As it is stored and read back.
    if (result.context) conversation = parseContext(JSON.parse(JSON.stringify(result.context)));
    return result;
  };
}
type Answer = Awaited<ReturnType<ReturnType<typeof conversationAt>>>;

/** Everything one answer says about its trip has to be about one harbour. */
function expectTripFrom({ content, metadata }: Answer, port: Port, n = 1): void {
  const own = (id: string | null | undefined): boolean => id?.startsWith(`${port}#`) === true;
  const ids = (metadata.layers?.pfz ?? []).map(({ id }) => id);
  expect(ids.length).toBeGreaterThan(0);
  expect(ids.filter((id) => !own(id))).toEqual([]);
  expect(metadata.map?.highlightPfzIds.filter((id) => !own(id))).toEqual([]);
  expect(metadata.map?.selectedPfzId).toBe(zoneId(port, n));
  expect(metadata.trip?.zone?.id).toBe(zoneId(port, n));
  const routed = metadata.layers?.routeAssessment?.options[0]?.destination.id;
  expect(routed).toBe(zoneId(port, n));
  expect(metadata.layers?.route).not.toBeNull();
  expect(content).not.toMatch(/\b([4-9]\d|\d{3}) hours\b/);
  for (const [, km] of content.matchAll(/(\d+) km\b(?!\/)/g)) {
    expect(Number(km)).toBeLessThan(200);
  }
}

describe('another harbour in the same conversation', () => {
  it('forgets the zone off Mangaluru once the trip is from Chennai', async () => {
    const ask = conversationAt('Chennai Port');
    const first =
      'Can I go fishing today from Mangaluru? Show me the closest fishing zone and route.';
    expectTripFrom(await ask(first), 'New Mangalore Port');
    expectTripFrom(await ask(first), 'New Mangalore Port');
    const after = await ask(ZONE_AND_ROUTE('Chennai Port', 'tomorrow'));
    expectTripFrom(after, 'Chennai Port');
    expect(after.metadata.understanding?.inherited).not.toContain('zone');
    // The same question in a new conversation says the same.
    const fresh = await conversationAt('Chennai Port')(ZONE_AND_ROUTE('Chennai Port', 'tomorrow'));
    expect(after.content).toBe(fresh.content);
    expect(after.metadata.map).toEqual(fresh.metadata.map);
  });

  it.each<[Port, ...Array<[string, Port]>]>([
    [
      'New Mangalore Port',
      ['Mangaluru', 'New Mangalore Port'],
      ['Chennai Port', 'Chennai Port'],
      ['Mangaluru', 'New Mangalore Port'],
    ],
    ['Kochi Port', ['Kochi', 'Kochi Port'], ['Visakhapatnam', 'Visakhapatnam Port']],
    ['Mormugao Port', ['Mormugao Port', 'Mormugao Port'], ['Chennai', 'Chennai Port']],
    ['Kolkata Port', ['Kolkata Port', 'Kolkata Port'], ['Mumbai', 'Mumbai Port']],
    ['Chennai Port', ['Chennai', 'Chennai Port'], ['Port Blair', 'Port Blair Harbour']],
  ])('keeps each trip to its own water, starting at %s', async (own, ...turns) => {
    const ask = conversationAt(own);
    for (const [name, port] of turns) {
      expectTripFrom(await ask(ZONE_AND_ROUTE(name)), port);
      expectTripFrom(await ask(ZONE_AND_ROUTE(name, 'tomorrow')), port);
    }
  });

  it('does not take the zone or the route still open on the phone along', async () => {
    const ask = conversationAt('Chennai Port');
    await ask(ZONE_AND_ROUTE('Mangaluru'));
    const zone = ZONES.find(({ id }) => id === zoneId('New Mangalore Port', 2))!;
    const left: ChatClientContext = {
      selectedPfzId: zone.id,
      route: {
        destinationType: 'fishing_zone',
        destinationId: zone.id,
        destination: zone.point,
        mode: 'outbound',
        assessedAt: new Date().toISOString(),
        waveM: 1,
        windKmh: 10,
      },
    };
    expectTripFrom(await ask(ZONE_AND_ROUTE('Chennai Port'), left), 'Chennai Port');
    const compared = await ask('Compare the routes from Chennai Port', left);
    const routed = compared.metadata.layers?.routeAssessment?.options[0]?.destination.id;
    expect(routed ?? zoneId('Chennai Port', 1)).toMatch(/^Chennai Port#/);
  });

  it('says so when an earlier zone is asked for from another harbour', async () => {
    const ask = conversationAt('Chennai Port');
    await ask(ZONE_AND_ROUTE('Mangaluru'));
    const answer = await ask('Show me the route to zone 2 from Chennai Port');
    const ids = (answer.metadata.layers?.pfz ?? []).map(({ id }) => id);
    expect(ids.every((id) => id.startsWith('Chennai Port#'))).toBe(true);
    expect(answer.content).toContain(talk('en', 'zonesElsewhere'));
    expect(answer.content).toContain('Zone 1 is about 33 km by sea');
  });

  it('still follows the zone that was shown for the same harbour', async () => {
    const ask = conversationAt('Chennai Port');
    await ask(ZONE_AND_ROUTE('Chennai Port'));
    expectTripFrom(await ask('Show me the route to zone 2'), 'Chennai Port', 2);
    // Asked for the nearest again, for another day: the nearest, not the last one.
    expectTripFrom(await ask(ZONE_AND_ROUTE('Chennai Port', 'tomorrow')), 'Chennai Port', 1);
  });

  it.each(['How far is it?', 'How long will it take?', 'Show me the route.'])(
    'answers "%s" for the zone that is open, whichever route is still on the phone',
    async (question) => {
      const ask = conversationAt('Chennai Port');
      await ask('Where are the closest fishing zones?');
      await ask('Show me the second one.');
      const [first, second] = [1, 2].map((n) =>
        ZONES.find(({ id }) => id === zoneId('Chennai Port', n))!,
      ) as [(typeof ZONES)[number], (typeof ZONES)[number]];
      const routeTo = (zone: (typeof ZONES)[number]): ChatClientContext['route'] => ({
        destinationType: 'fishing_zone',
        destinationId: zone.id,
        destination: zone.point,
        origin: at('Chennai Port'),
        mode: 'outbound',
        assessedAt: new Date().toISOString(),
        waveM: 1,
        windKmh: 10,
      });
      for (const onPhone of [first, second]) {
        const answer = await ask(question, {
          selectedPfzId: second.id,
          route: routeTo(onPhone),
        });
        expect(answer.metadata.layers?.routeAssessment?.options[0]?.destination.id).toBe(second.id);
        expect(answer.metadata.map?.selectedPfzId).toBe(second.id);
      }
    },
  );

  it('is the same from a stored advisory list', async () => {
    const read = advisories.getMockImplementation() as (origin: GeoPoint) => Promise<object>;
    advisories.mockImplementation(async (origin: GeoPoint) => ({
      ...(await read(origin)),
      stored: true,
    }));
    const ask = conversationAt('Chennai Port');
    expectTripFrom(await ask(ZONE_AND_ROUTE('Mangaluru')), 'New Mangalore Port');
    expectTripFrom(await ask(ZONE_AND_ROUTE('Chennai Port')), 'Chennai Port');
  });
});

describe('which zones are in question at all', () => {
  const only = (...ids: string[]) =>
    advisories.mockImplementation(async (origin: GeoPoint) => ({
      advisories: advisoriesFrom(origin).filter(({ id }) => ids.includes(id)),
      stored: false,
      unreadable: 0,
      source: { id: 'incois-pfz', name: 'INCOIS', status: 'live', retrievedAt: null },
    }));

  it('leaves out a zone within reach as the crow flies but behind land', async () => {
    const own = zoneId('Chennai Port', 2);
    const behind = zoneId('Chennai Port', 1);
    only(own, behind);
    landBetween.mockImplementation(async (_origin: GeoPoint, ends: GeoPoint[]) =>
      ends.map((end) => (end === ends[0] ? 25 : 0)),
    );
    const { metadata } = await conversationAt('Chennai Port')(ZONE_AND_ROUTE('Chennai Port'));
    expect((metadata.layers?.pfz ?? []).map(({ id }) => id)).toEqual([own]);
    expect(metadata.map?.selectedPfzId).toBe(own);
  });

  it('keeps one that a boat can reach around the land, by its distance at sea', async () => {
    const [around, open] = [zoneId('Port Blair Harbour', 1), zoneId('Port Blair Harbour', 2)];
    only(around, open);
    landBetween.mockImplementation(async (_origin: GeoPoint, ends: GeoPoint[]) =>
      ends.map((end) => (end === ends[0] ? 6 : 0)),
    );
    trace.mockResolvedValue({ ok: true, path: { distanceKm: 95 } });
    const { metadata } = await conversationAt('Port Blair Harbour')(ZONE_AND_ROUTE('Port Blair'));
    const zones = metadata.layers?.pfz ?? [];
    expect(zones.find(({ id }) => id === around)).toMatchObject({ seaDistanceKm: 95 });
    expect(Math.round(zones.find(({ id }) => id === around)?.distanceKm ?? 0)).toBe(30);
    expect(metadata.map?.highlightPfzIds).toEqual([open, around]);
    expect(rankPfz(zones, at('Port Blair Harbour'))[0]).toMatchObject({ nearest: true });
  });

  it('offers none rather than one on another coast', async () => {
    only(zoneId('New Mangalore Port', 1), zoneId('New Mangalore Port', 2));
    const { metadata, content } = await conversationAt('Chennai Port')(
      ZONE_AND_ROUTE('Chennai Port'),
    );
    expect(metadata.layers?.pfz ?? []).toEqual([]);
    expect(metadata.map?.selectedPfzId).toBeNull();
    expect(assess).not.toHaveBeenCalled();
    expect(content).toMatch(/No fishing zone is listed within reach/);
  });

  it('keeps the zones when the coastline cannot be read, and leaves the route to say so', async () => {
    landBetween.mockRejectedValue(new Error('database away'));
    const { metadata } = await conversationAt('Chennai Port')(ZONE_AND_ROUTE('Chennai Port'));
    expect(metadata.layers?.pfz).toHaveLength(3);
  });
});

describe('what was asked for', () => {
  const rough = (id: string) => {
    const read = zoneConditions.getMockImplementation() as (
      list: PfzAdvisory[],
    ) => Promise<{ advisories: PfzAdvisory[] }>;
    zoneConditions.mockImplementation(async (list: PfzAdvisory[]) => {
      const result = await read(list);
      return {
        ...result,
        advisories: result.advisories.map((zone) =>
          zone.id === id
            ? { ...zone, conditions: { ...zone.conditions!, maxWaveHeightM: 3.6, level: 'high' } }
            : zone,
        ),
      };
    });
  };

  it('gives the nearest zone, not a farther one with lower waves', async () => {
    const { metadata } = await conversationAt('Kochi Port')(ZONE_AND_ROUTE('Kochi'));
    expect(metadata.map?.selectedPfzId).toBe(zoneId('Kochi Port', 1));
  });

  it('says why when the nearest one cannot be suggested', async () => {
    rough(zoneId('Kochi Port', 1));
    const answer = await conversationAt('Kochi Port')(ZONE_AND_ROUTE('Kochi'));
    expectTripFrom(answer, 'Kochi Port', 2);
    expect(answer.content).toMatch(/closest is zone 3, about 30 km/);
    expect(answer.content).toMatch(/Stay away from zone 3: rough water/);
  });
});

describe('no checked way there', () => {
  beforeEach(() => {
    assess.mockImplementation(async (request: RouteRequest) => routeTo(request, false));
    // Far enough out that the trip would be a long one.
    advisories.mockImplementation(async (origin: GeoPoint) => ({
      advisories: advisoriesFrom(origin).filter(({ id }) => id === zoneId('Chennai Port', 3)),
      stored: false,
      unreadable: 0,
      source: { id: 'incois-pfz', name: 'INCOIS', status: 'live', retrievedAt: null },
    }));
  });

  it.each([
    ['for a trip', ZONE_AND_ROUTE('Chennai Port')],
    ['for the zone alone', 'Show me the route to the nearest fishing zone'],
  ])('gives no hours, round trip, fuel or directions %s', async (_label, question) => {
    const ask = conversationAt('Chennai Port');
    const { content, metadata } = await ask(question);
    expect(metadata.layers?.route ?? null).toBeNull();
    expect(content).toContain(talk('en', 'routeNone'));
    expect(content).not.toMatch(/each way|there and back|fuel|channel you know|\d+ hours?\b/);
    expect(JSON.stringify(metadata.details)).not.toMatch(/channel you know/);
  });
});
