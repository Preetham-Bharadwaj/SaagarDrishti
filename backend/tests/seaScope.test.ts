import type {
  AgentFindings,
  ChatClientContext,
  GeoPoint,
  PfzAdvisory,
} from '@saagardrishti/shared';
import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Phase 8B.3: which place, sea or nothing a question is about, decided before
 * any harbour is asked for. The graph runs whole, with every agent's data and
 * every model replaced: no network, no database. The outlook is IMD's real one
 * of 19 Dec 2026, read with the clock set to its day.
 */

const sql = vi.fn();
const nearestPort = vi.hoisted(() => vi.fn(async (): Promise<unknown> => null));
const nearbyHarbours = vi.hoisted(() => vi.fn(async (): Promise<unknown> => []));
vi.mock('../src/db/pool', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/db/pool')>();
  return {
    ...original,
    query: (...args: unknown[]) => sql(...args),
    withTransaction: (work: (client: unknown) => unknown) =>
      work({ query: (...args: unknown[]) => sql(...args) }),
  };
});

const invoke = vi.fn();
vi.mock('../src/llm/providers', () => ({
  providerChain: () => [
    { name: 'gemini', model: 'gemini-test', timeoutMs: 1_000, client: { invoke } },
  ],
  resetProviders: () => undefined,
}));

vi.mock('../src/services/geoService', async (importOriginal) => {
  const kochi = {
    type: 'Feature' as const,
    geometry: { type: 'Point' as const, coordinates: [76.26, 9.97] },
    properties: { id: 'h1', name: 'Kochi', state: 'Kerala', kind: 'fishing_harbour' },
  };
  return {
    ...(await importOriginal<typeof import('../src/services/geoService')>()),
    listFeatures: vi.fn(async () => [kochi]),
    findNearestFeature: nearestPort,
    findFeaturesNearby: nearbyHarbours,
  };
});

const whereIs = vi.fn();
vi.mock('../src/services/routeNetwork', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/routeNetwork')>()),
  placeFacts: (...args: unknown[]) => whereIs(...args),
}));

const crossings = vi.fn();
vi.mock('../src/services/zoneService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/zoneService')>()),
  listZoneGeometries: vi.fn(async () => []),
  restrictedAreasCrossed: () => crossings(),
}));

const zoneConditions = vi.fn();
vi.mock('../src/services/zoneComparison', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/zoneComparison')>()),
  attachZoneConditions: (...args: unknown[]) => zoneConditions(...args),
}));

const { weatherAgent } = await import('../src/agents/weatherAgent');
const { pfzAgent } = await import('../src/agents/pfzAgent');
const { oceanDataAgent } = await import('../src/agents/oceanDataAgent');
const { gisRiskAgent } = await import('../src/agents/gisRiskAgent');
const { communityAgent } = await import('../src/agents/communityAgent');
const { routeAgent } = await import('../src/agents/routeAgent');
const { parseTropicalOutlook } = await import('../src/datasources/imdOutlook');
const { graphOrchestrator } = await import('../src/services/agentOrchestrator');
type Memory = ReturnType<typeof import('../src/services/conversationContext').emptyContext>;

const OUTLOOK = parseTropicalOutlook(
  readFileSync(new URL('./fixtures/wtin20.dems.txt', import.meta.url), 'utf8'),
);
const OUTLOOK_DAY = new Date('2026-12-19T12:00:00Z');
const BENGALURU: GeoPoint = { latitude: 12.97, longitude: 77.59 };
const MANGALURU: GeoPoint = { latitude: 12.87, longitude: 74.75 };
const CHENNAI: GeoPoint = { latitude: 13.1, longitude: 80.3 };
const HARBOUR: ChatClientContext = { locationSource: 'manual', harbourName: 'Chennai Port' };

const SEA: AgentFindings = { outlook: OUTLOOK, cyclones: [], cycloneSource: 'gdacs-cyclone' };
const LOCAL: AgentFindings = {
  ...SEA,
  marine: {
    location: CHENNAI,
    timezone: 'Asia/Kolkata',
    hours: [],
    summary: { maxWaveHeightM: 0.9, maxSwellHeightM: 0.5, meanSeaSurfaceTemperatureC: 28 },
  },
  officialBulletin: { url: 'https://mausam.imd.gov.in/responsive/marine_forecast.php?id=6' },
} as AgentFindings;
const ZONE: PfzAdvisory = {
  id: 'z1',
  advisoryDate: '2026-12-19',
  lines: [
    [
      [80.5, 13.2],
      [80.6, 13.2],
    ],
  ],
  nearestPoint: { latitude: 13.2, longitude: 80.5 },
  distanceKm: 30,
  bearingDeg: 90,
  description: null,
  geofenceWarning: null,
};

const ran: string[] = [];
const weatherAt: (GeoPoint | null)[] = [];
const spies = {
  weather: vi.spyOn(weatherAgent, 'run'),
  pfz: vi.spyOn(pfzAgent, 'run'),
  ocean: vi.spyOn(oceanDataAgent, 'run'),
  risk: vi.spyOn(gisRiskAgent, 'run'),
  community: vi.spyOn(communityAgent, 'run'),
  route: vi.spyOn(routeAgent, 'run'),
};
function fake(name: keyof typeof spies, findings: (at: GeoPoint | null) => AgentFindings): void {
  spies[name].mockImplementation(async (context) => {
    ran.push(name);
    if (name === 'weather') weatherAt.push(context.location);
    return {
      findings: findings(context.location),
      evidence: [],
      sources: [],
      status: 'ok',
      summary: 'fake',
    };
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: OUTLOOK_DAY, toFake: ['Date'] });
  ran.length = 0;
  weatherAt.length = 0;
  invoke.mockReset().mockRejectedValue(new Error('429 quota exceeded'));
  sql.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  crossings.mockReset().mockResolvedValue([]);
  zoneConditions.mockReset().mockImplementation(async (advisories: PfzAdvisory[]) => ({
    advisories,
    sources: [],
    checked: 0,
  }));
  // Every place here is far inland unless the test says otherwise.
  whereIs.mockResolvedValue({ onLand: true, coastKm: 290, zones: [] });
  nearestPort.mockResolvedValue({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [74.8, 12.92] },
    properties: { id: 'p1', name: 'Test Port', state: 'Karnataka', kind: 'major_port' },
  });
  nearbyHarbours.mockResolvedValue([{ properties: { name: 'Kochi' } }]);
  fake('weather', (at) => (at ? LOCAL : SEA));
  fake('pfz', () => ({ pfz: [ZONE] }));
  fake('ocean', () => ({}));
  fake('risk', () => ({
    alertFeed: { status: 'checked', checkedAt: new Date().toISOString() },
    alerts: [],
  }));
  fake('community', () => ({}));
  fake('route', () => ({}));
});
afterEach(() => {
  vi.useRealTimers();
  whereIs.mockReset();
  nearestPort.mockReset().mockResolvedValue(null);
  nearbyHarbours.mockReset().mockResolvedValue([]);
});

const ask = (
  content: string,
  options: {
    conversation?: Memory;
    client?: ChatClientContext;
    location?: GeoPoint | null;
    locale?: string;
  } = {},
) => {
  // What each answer ran, on its own.
  ran.length = 0;
  weatherAt.length = 0;
  return graphOrchestrator.handle({
    content,
    location: options.location === undefined ? BENGALURU : options.location,
    locale: options.locale ?? 'en',
    ...(options.client ? { client: options.client } : {}),
    ...(options.conversation ? { conversation: options.conversation } : {}),
  });
};

type Reply = Awaited<ReturnType<typeof ask>>;

/** A whole-sea answer: no harbour asked, no position used, no trip attached. */
function expectSea(reply: Reply, seas: string[]): void {
  expect(reply.metadata.clarification).toBeUndefined();
  expect(reply.content).not.toMatch(/Which harbour/);
  expect(reply.metadata.region?.seas).toEqual(seas);
  expect(reply.metadata.layers?.focus ?? null).toBeNull();
  expect(reply.metadata.layers?.pfz ?? []).toEqual([]);
  expect(reply.metadata.officialBulletin).toBeUndefined();
  expect(reply.metadata.officialPages).toEqual(['cyclones']);
  expect(reply.metadata.trip ?? null).toBeNull();
  expect(weatherAt.at(-1)).toBeNull();
  expect(ran).not.toContain('pfz');
  expect(ran).not.toContain('route');
}

describe('a question about a whole sea, from a fresh session', () => {
  it('is answered for the Arabian Sea from inland, with no harbour asked for', async () => {
    const reply = await ask('Is there any low-pressure system in the Arabian Sea?');
    expectSea(reply, ['arabian_sea']);
    expect(reply.content).toMatch(/no low-pressure system in the Arabian Sea/);
    expect(reply.metadata.understanding?.place.source).toBe('none');
  });

  it('is answered for the Bay of Bengal from inland', async () => {
    const reply = await ask('What is the cyclone outlook for the Bay of Bengal?');
    expectSea(reply, ['bay_of_bengal']);
    expect(reply.content).toMatch(/low-pressure area in the Bay of Bengal/);
    expect(reply.metadata.region?.frame).toEqual({ south: 4, west: 78, north: 23, east: 95 });
    expect(reply.metadata.region?.outlook?.issuedAt).toBe(OUTLOOK.issuedAt);
  });

  it('is answered with GPS refused or not available', async () => {
    const reply = await ask('What is the cyclone outlook for the Bay of Bengal?', {
      location: null,
    });
    expectSea(reply, ['bay_of_bengal']);
  });

  it('is answered with no harbour chosen, for a low-pressure question', async () => {
    const reply = await ask('Any low pressure in the Arabian Sea?', { location: null });
    expectSea(reply, ['arabian_sea']);
  });

  it('answers both seas for "which sea has a cyclone risk?"', async () => {
    const reply = await ask('Which sea has a cyclone risk?');
    expectSea(reply, ['bay_of_bengal', 'arabian_sea']);
    expect(reply.content).toMatch(/Bay of Bengal/);
    expect(reply.content).toMatch(/Arabian Sea/);
  });

  it.each([
    ['kn', 'ಅರಬ್ಬೀ ಸಮುದ್ರದಲ್ಲಿ ವಾಯುಭಾರ ಕುಸಿತ ಇದೆಯೇ?', 'arabian_sea', /ಅರಬ್ಬೀ ಸಮುದ್ರ/],
    ['hi', 'बंगाल की खाड़ी में कम दबाव है क्या?', 'bay_of_bengal', /बंगाल की खाड़ी/],
    ['ta', 'வங்கக் கடலில் காற்றழுத்த தாழ்வு உள்ளதா?', 'bay_of_bengal', /வங்கக் கடல/],
  ])('is answered in %s, inland', async (locale, question, sea, said) => {
    const reply = await ask(question, { locale });
    expectSea(reply, [sea]);
    expect(reply.content).toMatch(said);
  });

  it('asks which sea for "the other sea" with no sea talked about, and no harbour', async () => {
    const reply = await ask('What about the other sea?');
    expect(reply.metadata.clarification?.missing).toBe('sea');
    expect(reply.metadata.clarification?.options).toEqual(['Arabian Sea', 'Bay of Bengal']);
    expect(reply.content).not.toMatch(/harbour/);
    expect(ran).toEqual([]);
    const picked = await ask('Arabian Sea', { conversation: reply.context! });
    expectSea(picked, ['arabian_sea']);
  });
});

describe('a sea asked about after a harbour', () => {
  const atChennai = { location: CHENNAI, client: HARBOUR };

  it('is not answered for Chennai, and Chennai is still the harbour afterwards', async () => {
    whereIs.mockResolvedValue({ onLand: false, coastKm: 0, zones: [] });
    const trip = await ask('Can I go fishing today?', atChennai);
    expect(trip.metadata.understanding?.place.source).toBe('manual');
    const bay = await ask('What is the cyclone outlook for the Bay of Bengal?', {
      ...atChennai,
      conversation: trip.context!,
    });
    expectSea(bay, ['bay_of_bengal']);
    expect(bay.content).not.toMatch(/Chennai/);
    const arabian = await ask('Is there any low-pressure system in the Arabian Sea?', {
      ...atChennai,
      conversation: bay.context!,
    });
    expectSea(arabian, ['arabian_sea']);
    expect(arabian.content).not.toMatch(/Chennai|Bay of Bengal/);
    // The stored trip is left alone: its harbour and its zones.
    expect(arabian.context?.location).toEqual(trip.context?.location);
    expect(arabian.context?.zonesFrom).toEqual(trip.context?.zonesFrom);
    expect(arabian.context?.sea).toBe('arabian_sea');

    const other = await ask('What about the other sea?', {
      ...atChennai,
      conversation: arabian.context!,
    });
    expectSea(other, ['bay_of_bengal']);
    const back = await ask('And the Arabian Sea?', { ...atChennai, conversation: other.context! });
    expectSea(back, ['arabian_sea']);
    const tomorrow = await ask('What about tomorrow?', {
      ...atChennai,
      conversation: back.context!,
    });
    expectSea(tomorrow, ['arabian_sea']);
    expect(tomorrow.metadata.understanding?.timeWindow.label).toMatch(/tomorrow/i);

    const mine = await ask('What about my harbour?', {
      ...atChennai,
      conversation: tomorrow.context!,
    });
    expect(mine.metadata.region ?? null).toBeNull();
    expect(mine.metadata.understanding?.place.source).toBe('manual');
    expect(mine.metadata.layers?.focus).toEqual(CHENNAI);
    expect(mine.metadata.officialBulletin).toBeDefined();
  });

  it('from Mangaluru: the Bay, then what it means for their own harbour', async () => {
    whereIs.mockResolvedValue({ onLand: false, coastKm: 0, zones: [] });
    const options = {
      location: MANGALURU,
      client: { ...HARBOUR, harbourName: 'New Mangalore Port' },
    };
    const bay = await ask('What is the cyclone outlook for the Bay of Bengal?', options);
    expectSea(bay, ['bay_of_bengal']);
    const effect = await ask('How will that affect my harbour?', {
      ...options,
      conversation: bay.context!,
    });
    expect(effect.metadata.understanding?.primary).toBe('CHECK_CYCLONE');
    expect(effect.metadata.region ?? null).toBeNull();
    expect(effect.metadata.understanding?.place.source).toBe('manual');
    // What is not known about the effect comes first, then the place's own sea and
    // the system that was talked of. Another sea is no reason for "no effect".
    expect(effect.content).toMatch(/^I can't confirm whether that system will affect the sea/);
    expect(effect.content).toMatch(/Bay of Bengal/);
    expect(effect.content).not.toMatch(/will not affect|no effect|not affected/i);
    expect(effect.content).not.toMatch(/safety watch/);
  });

  it('keeps an answer about a sea when the language changes', async () => {
    const english = await ask('What is the cyclone outlook for the Bay of Bengal?');
    const kannada = await ask('What about tomorrow?', {
      conversation: english.context!,
      locale: 'kn',
    });
    expectSea(kannada, ['bay_of_bengal']);
    expect(kannada.content).toMatch(/ಬಂಗಾಳ ಕೊಲ್ಲಿ/);
  });

  it('still asks for a harbour when a trip is asked about from inland', async () => {
    const reply = await ask('Can I go fishing in the Arabian Sea today?');
    expect(reply.metadata.clarification?.missing).toBe('location');
    expect(reply.metadata.region ?? null).toBeNull();
  });
});
