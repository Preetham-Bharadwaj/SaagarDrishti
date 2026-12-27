import { readFileSync } from 'node:fs';

import { SUPPORTED_LOCALES, type AgentFindings, type CycloneTrack } from '@saagardrishti/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nearest = vi.hoisted(() => ({ state: 'Tamil Nadu' as string | null }));
vi.mock('../src/services/geoService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/geoService')>()),
  findNearestFeature: async () =>
    nearest.state ? { properties: { state: nearest.state, name: 'Test harbour' } } : null,
}));
// No database here: nothing is stored between reads.
vi.mock('../src/db/pool', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/db/pool')>()),
  query: async () => ({ rows: [], rowCount: 0 }),
}));
vi.mock('../src/llm/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/llm/client')>()),
  isLlmEnabled: () => false,
}));

const { weatherAgent } = await import('../src/agents/weatherAgent');
const { composeAnswer } = await import('../src/agents/responseAgent');
const { env } = await import('../src/config/env');
const { clearMemoryCache } = await import('../src/datasources/cache');
const { parseEonetStorms } = await import('../src/datasources/eonet');
const { parseStormBulletin, stormBulletinInForce } = await import('../src/datasources/highSeas');
const { genesisAhead, outlookInUse, outlookWarningFor, parseTropicalOutlook } =
  await import('../src/datasources/imdOutlook');
const { jtwcCurrent, parseJtwcWarning } = await import('../src/datasources/jtwc');
const { PROVIDERS, provides } = await import('../src/datasources/providers');
const { fetchJtwcWarnings } = await import('../src/datasources/jtwc');
const { datedFreshness, jtwcFreshness, listFreshness } =
  await import('../src/services/sourceFreshness');
const { talk } = await import('../src/llm/talkText');
const { regionAnswer } = await import('../src/services/agentOrchestrator');
const { planWithRules } = await import('../src/llm/planner');
const { bulletinsFor, coastalBulletinCovers } = await import('../src/services/bulletinStanding');
const { mergeCyclones, sameStorm } = await import('../src/services/cycloneIntelligence');
const { assessRisk } = await import('../src/services/riskService');
const { validateSafety } = await import('../src/services/safetyValidation');

/**
 * Phase 8B.2: the cyclone reports beyond IMD's track and GDACS. The text files
 * are real, saved on 20 Dec 2026 from the US NWS server: IMD's outlook of 19
 * Dec (WTIN20), IMD's storm bulletin of 11 Dec (WTIN01, Cyclone KAANI, expired
 * by then), JTWC's warnings of 10 Dec 2026 (WTIO31) and 29 Nov 2025 (WTIO32),
 * and an emptied JTWC file (WTPS22). The EONET lists are real too. Every storm
 * that is "current" in a test here is so only because the clock is set back to
 * its day: no live storm is claimed.
 */

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const OUTLOOK = fixture('wtin20.dems.txt');
/** IMD's layouts of 24 Dec 2026: the table by columns, and no time of issue. */
const OUTLOOK_COLUMNS = fixture('wtin20.columns.txt');
const SEAS_UNDATED = fixture('imd-high-seas.no-issue-time.txt');
const STORM_BULLETIN = fixture('wtin01.dems.txt');
const JTWC_KAANI = fixture('wtio31.pgtw.txt');
const JTWC_DITWAH_2025 = fixture('wtio32.pgtw.txt');
const JTWC_EMPTY = fixture('wtps22.pgtw.txt');
const EONET_OPEN = JSON.parse(fixture('eonet-open.json')) as unknown;
const EONET_CLOSED = JSON.parse(fixture('eonet-closed.json')) as unknown;

/** The outlook's own day: issued 06 UTC on the 19th. */
const OUTLOOK_DAY = new Date('2026-12-19T12:00:00Z');
/** Kaani's JTWC warning was issued 03 UTC on the 10th. */
const KAANI_DAY = new Date('2026-12-10T06:00:00Z');
const CHENNAI = { latitude: 13.1, longitude: 80.3 };
const THOOTHUKUDI = { latitude: 8.8, longitude: 78.15 };
const KOCHI = { latitude: 9.97, longitude: 76.25 };

describe('IMD tropical weather outlook (WTIN20)', () => {
  const outlook = parseTropicalOutlook(OUTLOOK);

  it('reads the issue time, both seas and the chance of a depression by day', () => {
    expect(outlook.id).toBe('WTIN20 DEMS 190850');
    expect(outlook.issuedAt).toBe('2026-12-19T06:00:00.000Z');
    expect(outlook.basedOn).toBe('2026-12-19T03:00:00.000Z');
    const bay = outlook.basins.find((entry) => entry.basin === 'bay_of_bengal');
    const arabian = outlook.basins.find((entry) => entry.basin === 'arabian_sea');
    expect(bay?.strongest).toBe('well marked low pressure area');
    expect(bay?.genesis.map(({ chance }) => chance)).toEqual([
      'nil',
      'low',
      'moderate',
      'moderate',
      // "-": IMD's sign that a depression would by then have formed.
      null,
      null,
      null,
    ]);
    // Each day runs from 03 UTC (08:30 IST), as the bulletin says.
    expect(bay?.genesis[2]).toMatchObject({
      from: '2026-12-21T03:00:00.000Z',
      to: '2026-12-22T03:00:00.000Z',
    });
    expect(arabian?.strongest).toBeNull();
    expect(arabian?.systems).toBeNull();
    expect(arabian?.genesis.every(({ chance }) => chance === 'nil')).toBe(true);
    expect(outlook.windWarning).toMatch(/SOUTH TAMIL NADU/);
  });

  it('is used while current, and only the days still ahead are given', () => {
    expect(outlookInUse(outlook, OUTLOOK_DAY)).not.toBeNull();
    const bay = outlook.basins[0]!;
    expect(genesisAhead(bay, new Date('2026-12-21T06:00:00Z'))).toHaveLength(5);
  });

  it('is not used once it is over 36 hours old, though the server still has it', () => {
    expect(outlookInUse(outlook, new Date('2026-12-21T00:00:00Z'))).toBeNull();
  });

  it('refuses a date that does not exist, and a time that does not fit', () => {
    expect(() => parseTropicalOutlook(OUTLOOK.replace(/19\.12\.2026/g, '31.02.2026'))).toThrow(
      /date/,
    );
    expect(() =>
      parseTropicalOutlook(OUTLOOK.replace('BASED ON 0300 UTC', 'BASED ON 2300 UTC')),
    ).toThrow(/do not fit/);
    expect(() => parseTropicalOutlook('WTIN20 DEMS 190850\nSOMETHING ELSE')).toThrow();
  });

  it('gives its coast warning to the part of a state it names, and to no other coast', () => {
    expect(outlookWarningFor(outlook, 'Tamil Nadu', THOOTHUKUDI)).toMatch(/SQUALLY/);
    // "South Tamil Nadu" is not Chennai.
    expect(outlookWarningFor(outlook, 'Tamil Nadu', CHENNAI)).toBeNull();
    expect(outlookWarningFor(outlook, 'Kerala', KOCHI)).toBeNull();
    expect(outlookWarningFor(outlook, null, THOOTHUKUDI)).toBeNull();
  });

  it('is never a coastal bulletin and never an all-clear for a coast', () => {
    expect(provides('imd-outlook', 'official_coastal_bulletin')).toBe(false);
    expect(provides('imd-outlook', 'official_port_warning')).toBe(false);
    expect(coastalBulletinCovers([], 'Tamil Nadu', OUTLOOK_DAY)).toBe(false);
    expect(bulletinsFor([], 'Tamil Nadu', OUTLOOK_DAY)).toEqual([]);
  });
});

describe('IMD storm bulletin (WTIN01)', () => {
  const bulletin = parseStormBulletin(STORM_BULLETIN);

  it('reads the storm, its table in IST and IMD’s own wind', () => {
    expect(bulletin.issuedAt).toBe('2026-12-11T17:00:00.000Z');
    expect(bulletin.validTo).toBe('2026-12-13T00:00:00.000Z');
    const [track] = bulletin.tracks;
    expect(track?.name).toBe('Kaani');
    // 11.12.26/1730 IST is 12 UTC.
    expect(track?.observed[0]).toMatchObject({
      observedAt: '2026-12-11T12:00:00.000Z',
      position: { latitude: 2.5, longitude: 72 },
      category: 'Cyclonic storm',
      meanWindKmh: null,
      wind: { value: 60, upTo: 70, gust: 80, unit: 'km/h', averagingMinutes: 3 },
    });
    expect(track?.forecast.at(-1)?.category).toBe('Well marked low pressure area');
  });

  it('is not used after its validity, though the file is still served', () => {
    expect(stormBulletinInForce(bulletin, new Date('2026-12-12T06:00:00Z'))).toBe(true);
    expect(stormBulletinInForce(bulletin, new Date('2026-12-20T06:00:00Z'))).toBe(false);
  });
});

describe('JTWC warnings (WTIO31-33)', () => {
  it('reads the position, movement, accuracy and 1-minute wind as JTWC gave them', () => {
    const track = parseJtwcWarning(JTWC_KAANI);
    expect(track).toMatchObject({
      name: 'Kaani',
      stormId: '06B',
      issuedAt: '2026-12-10T03:00:00.000Z',
      movement: { towardDeg: 275, speed: 8, unit: 'kt' },
      positionAccuracyKm: 56,
      issuedBy: 'Joint Typhoon Warning Center',
    });
    expect(track.observed[0]?.position).toEqual({ latitude: 1.5, longitude: 76.5 });
    // Never turned into IMD's km/h or its 3-minute average.
    expect(track.observed[0]?.meanWindKmh).toBeNull();
    expect(track.observed[0]?.wind).toEqual({
      value: 65,
      gust: 80,
      unit: 'kt',
      averagingMinutes: 1,
    });
    expect(track.forecast).toHaveLength(6);
    expect(track.forecast[0]?.observedAt).toBe('2026-12-10T12:00:00.000Z');
  });

  it('takes the month and year from the remarks, and refuses a warning without them', () => {
    expect(parseJtwcWarning(JTWC_DITWAH_2025).issuedAt).toBe('2025-11-29T21:00:00.000Z');
    expect(() => parseJtwcWarning(JTWC_KAANI.replace('10DEC26.', ''))).toThrow(/month and year/);
    expect(() => parseJtwcWarning(JTWC_KAANI.replace('10DEC26.', '10FOO26.'))).toThrow(
      /month and year/,
    );
  });

  it('refuses times that do not fit and a file that holds no warning', () => {
    expect(() =>
      parseJtwcWarning(JTWC_KAANI.replace('100000Z --- NEAR', '102500Z --- NEAR')),
    ).toThrow();
    expect(() => parseJtwcWarning(JTWC_EMPTY)).toThrow(/Not a JTWC/);
  });

  it('counts an old file still served over HTTP as not current', () => {
    const kaani = parseJtwcWarning(JTWC_KAANI);
    expect(jtwcCurrent(kaani, KAANI_DAY)).toBe(true);
    expect(jtwcCurrent(kaani, new Date('2026-12-20T06:00:00Z'))).toBe(false);
    expect(jtwcCurrent(parseJtwcWarning(JTWC_DITWAH_2025), KAANI_DAY)).toBe(false);
  });
});

describe('NASA EONET', () => {
  it('keeps only open storms in reach of India, and names JTWC as their issuer', () => {
    // Both of the saved open events were in the South Pacific and south of Madagascar.
    expect(parseEonetStorms(EONET_OPEN, new Date('2026-12-16T20:00:00Z'))).toEqual([]);
    // Closed events are not current, whatever their region.
    expect(parseEonetStorms(EONET_CLOSED, new Date('2025-11-29T20:00:00Z'))).toEqual([]);
    const reopened = {
      events: [{ ...(EONET_CLOSED as { events: object[] }).events[0], closed: null }],
    };
    const [kaani] = parseEonetStorms(reopened, new Date('2026-12-11T12:00:00Z'));
    expect(kaani).toMatchObject({ name: 'Kaani', issuedBy: 'Joint Typhoon Warning Center' });
    expect(kaani?.observed.at(-1)?.wind).toEqual({ value: 25, unit: 'kt', averagingMinutes: 1 });
  });

  it('refuses a reply that is not an event list', () => {
    expect(() => parseEonetStorms({ error: 'down' })).toThrow();
  });
});

// --- One storm, many reports --------------------------------------------------------

const report = (change: Partial<CycloneTrack> & { at?: string; lat?: number; lon?: number }) => {
  const { at = '2026-12-10T00:00:00Z', lat = 1.5, lon = 76.5, ...rest } = change;
  return {
    name: 'Unnamed system',
    observed: [
      {
        name: rest.name ?? 'Unnamed system',
        observedAt: at,
        position: { latitude: lat, longitude: lon },
        category: 'x',
        meanWindKmh: null,
      },
    ],
    forecast: [],
    nearestDistanceKm: null,
    ...rest,
  } as CycloneTrack;
};

describe('merging cyclone reports', () => {
  it('joins one storm reported by JTWC, GDACS and NASA, and keeps who said what', () => {
    const jtwc = { ...parseJtwcWarning(JTWC_KAANI), nearestDistanceKm: 900 };
    const gdacs = report({
      sourceId: 'gdacs-cyclone',
      lat: 1.6,
      lon: 76.2,
      nearestDistanceKm: 880,
    });
    const nasa = report({
      sourceId: 'nasa-eonet',
      name: 'Kaani',
      issuedBy: 'Joint Typhoon Warning Center',
      lat: 1.7,
      lon: 76.0,
    });
    const [storm, ...more] = mergeCyclones([nasa, gdacs, jtwc]);
    expect(more).toEqual([]);
    expect(storm?.sourceId).toBe('jtwc-warning');
    expect(storm?.reportedBy?.map(({ sourceId }) => sourceId)).toEqual([
      'jtwc-warning',
      'gdacs-cyclone',
      'nasa-eonet',
    ]);
    // NASA's copy is JTWC's, and is said to be.
    expect(storm?.reportedBy?.[2]?.issuedBy).toBe('Joint Typhoon Warning Center');
    // The nearest report decides the distance.
    expect(storm?.nearestDistanceKm).toBe(880);
    expect(storm?.spreadKm).toBeGreaterThan(0);
  });

  it('keeps two storms apart, and never joins by name alone', () => {
    const bay = report({ sourceId: 'gdacs-cyclone', name: 'Akvan', lat: 15, lon: 88 });
    const arabian = report({ sourceId: 'jtwc-warning', name: 'Arnab', lat: 15, lon: 65 });
    expect(mergeCyclones([bay, arabian])).toHaveLength(2);
    // Same name, other side of India: two storms.
    const sameNameFar = report({ sourceId: 'nasa-eonet', name: 'Akvan', lat: 15, lon: 62 });
    expect(sameStorm(bay, sameNameFar)).toBe(false);
    // Different JTWC numbers are different storms, however close.
    expect(sameStorm(report({ stormId: '05B' }), report({ stormId: '06B' }))).toBe(false);
  });

  it('says when reports disagree on where a storm is', async () => {
    const first = report({ sourceId: 'jtwc-warning', name: 'Kaani', lat: 10, lon: 85 });
    const second = report({ sourceId: 'gdacs-cyclone', lat: 11.5, lon: 85.8 });
    const [storm] = mergeCyclones([first, second]);
    expect(storm?.spreadKm).toBeGreaterThanOrEqual(150);
    const text = await say('Is any cyclone near?', {
      cyclones: [storm!],
      cycloneSource: 'gdacs-cyclone',
    });
    expect(text).toMatch(/up to \d+ km apart/);
    expect(text).toMatch(/foreign storm centre, not the official Indian one/);
  });

  it('keeps each agency’s wind as it was given', () => {
    const imd = parseStormBulletin(STORM_BULLETIN).tracks[0]!;
    const jtwc = parseJtwcWarning(JTWC_KAANI);
    const [storm] = mergeCyclones([jtwc, imd]);
    expect(storm?.sourceId).toBe('imd-storm-bulletin');
    expect(storm?.observed[0]?.wind).toMatchObject({ unit: 'km/h', averagingMinutes: 3 });
    expect(jtwc.observed[0]?.wind).toMatchObject({ unit: 'kt', averagingMinutes: 1 });
  });
});

// --- The whole way through the agent -------------------------------------------------

type Reply = unknown | Error;

function serve(replies: Record<string, Reply>): ReturnType<typeof vi.fn> {
  const fetched = vi.fn(async (url: string) => {
    const key = Object.keys(replies).find((part) => String(url).includes(part));
    const reply = key === undefined ? new Error('connect ECONNREFUSED') : replies[key];
    if (reply instanceof Error) throw reply;
    return new Response(typeof reply === 'string' ? reply : JSON.stringify(reply));
  });
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

function hours(now: Date, wave: number): Record<string, unknown> {
  const time = Array.from({ length: 96 }, (_, index) =>
    new Date(now.getTime() - 12 * 3_600_000 + index * 3_600_000).toISOString().slice(0, 16),
  );
  const all = (value: number) => time.map(() => value);
  return {
    ...THOOTHUKUDI,
    utc_offset_seconds: 0,
    hourly: {
      time,
      wave_height: all(wave),
      wave_direction: all(200),
      wave_period: all(7),
      swell_wave_height: all(wave / 2),
      wind_speed_10m: all(10),
      wind_gusts_10m: all(14),
      wind_direction_10m: all(20),
      precipitation: all(0),
      visibility: all(20_000),
      weather_code: all(1),
    },
  };
}

const NO_STORMS = { type: 'FeatureCollection', features: [] };

async function look(location: { latitude: number; longitude: number } | null, question: string) {
  const plan = planWithRules(question);
  const { findings, sources } = await weatherAgent.run({
    question,
    location,
    locale: 'en',
    plan,
    history: [],
    findings: {},
    assumedPlace: null,
  });
  const all: AgentFindings = {
    ...findings,
    alerts: [],
    alertFeed: { status: 'checked', checkedAt: new Date().toISOString() },
  };
  all.risk = assessRisk(all);
  const safety = validateSafety({
    plan,
    findings: all,
    sources,
    ran: new Set(['weather_agent', 'gis_risk_agent']),
    locationNote: null,
    routeCrossings: null,
    now: new Date(),
  });
  return { findings: all, sources, safety, plan };
}

async function say(question: string, findings: AgentFindings, location: object | null = CHENNAI) {
  const plan = planWithRules(question);
  const { text } = await composeAnswer(
    {
      question,
      locale: 'en',
      location,
      assumedPlace: location ? 'Chennai, Tamil Nadu' : null,
      placeIsNamed: true,
      history: [],
      plan: { ...plan, agents: ['weather_agent', 'gis_risk_agent'] },
      findings,
    } as never,
    findings,
  );
  return text;
}

describe('cyclone questions when sources fail or disagree (simulated)', () => {
  const at = (now: Date) => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
  };
  beforeEach(() => {
    nearest.state = 'Tamil Nadu';
    clearMemoryCache();
    vi.spyOn(env.sources, 'imdApiKey', 'get').mockReturnValue(null);
    vi.spyOn(env.sources, 'imdAuthToken', 'get').mockReturnValue(null);
    vi.spyOn(env.fetching, 'retries', 'get').mockReturnValue(0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('without IMD credentials still reads the outlook, and never asks IMD', async () => {
    at(OUTLOOK_DAY);
    const fetched = serve({
      'open-meteo': hours(OUTLOOK_DAY, 0.4),
      gdacsapi: NO_STORMS,
      wtin20: OUTLOOK,
    });
    const { findings } = await look(CHENNAI, 'Is any cyclone coming towards Chennai?');
    expect(fetched.mock.calls.filter(([url]) => String(url).includes('imd.gov.in'))).toEqual([]);
    expect(findings.outlook?.id).toBe('WTIN20 DEMS 190850');
    // GDACS was read and lists none; JTWC and NASA were not: still "[]", from GDACS.
    expect(findings.cyclones).toEqual([]);
    expect(findings.cycloneSource).toBe('gdacs-cyclone');
  });

  it('finds a storm only JTWC reports while GDACS and NASA are down, and says whose it is', async () => {
    at(KAANI_DAY);
    serve({ 'open-meteo': hours(KAANI_DAY, 0.4), wtio31: JTWC_KAANI });
    const { findings } = await look(KOCHI, 'Is any cyclone coming towards Kochi?');
    expect(findings.cycloneSource).toBe('supplementary');
    expect(findings.cyclones?.map(({ name, sourceId }) => [name, sourceId])).toEqual([
      ['Kaani', 'jtwc-warning'],
    ]);
    const text = await say('Is any cyclone coming towards Kochi?', findings, KOCHI);
    expect(text).toMatch(/Kaani/);
    expect(text).toMatch(/couldn't check the official cyclone warnings/);
    expect(text).toMatch(/foreign storm centre, not the official Indian one/);
  });

  it('never says "no cyclone" when IMD and GDACS fail, whatever JTWC and NASA hold', async () => {
    at(OUTLOOK_DAY);
    // JTWC's files are old and NASA lists nothing near: neither is "none".
    serve({
      'open-meteo': hours(OUTLOOK_DAY, 0.4),
      wtio31: JTWC_KAANI,
      wtio32: JTWC_DITWAH_2025,
      eonet: EONET_OPEN,
    });
    const { findings } = await look(CHENNAI, 'Are there cyclone warnings near Chennai tomorrow?');
    expect(findings.cyclones).toBeUndefined();
    const text = await say('Are there cyclone warnings near Chennai tomorrow?', findings);
    expect(text).toMatch(/couldn't check (for cyclones|the cyclone warning lists)/);
    expect(text).not.toMatch(/No cyclone/);
  });

  it('gives no all-clear when every provider fails', async () => {
    at(OUTLOOK_DAY);
    serve({});
    const { findings, safety } = await look(CHENNAI, 'Can I go fishing tomorrow from Chennai?');
    expect(findings.cyclones).toBeUndefined();
    expect(findings.outlook).toBeUndefined();
    expect(findings.bulletinsRead).toBe(false);
    expect(safety.officialWarnings).not.toBe('checked');
    const text = await say('Can I go fishing tomorrow from Chennai?', findings);
    expect(text).not.toMatch(/you can plan to go/i);
    expect(text).toMatch(/couldn't/);
  });

  it('lets the outlook’s coast warning outrank a calm forecast, without counting as the bulletin', async () => {
    at(OUTLOOK_DAY);
    serve({ 'open-meteo': hours(OUTLOOK_DAY, 0.3), gdacsapi: NO_STORMS, wtin20: OUTLOOK });
    const { findings, safety } = await look(THOOTHUKUDI, 'Can I go fishing tomorrow?');
    expect(findings.marine?.summary.maxWaveHeightM).toBe(0.3);
    expect(findings.outlookWarning).toMatch(/SOUTH TAMIL NADU/);
    expect(findings.risk?.level).toBe('high');
    expect(findings.bulletinsRead).toBe(false);
    expect(safety.officialWarnings).not.toBe('checked');
    const text = await say('Can I go fishing tomorrow?', findings, THOOTHUKUDI);
    expect(text).toMatch(/Official storm outlook: “/);
    expect(text).not.toMatch(/you can plan to go/i);
  });

  it('uses IMD’s storm bulletin only while it is in force', async () => {
    at(new Date('2026-12-12T03:00:00Z'));
    serve({ 'open-meteo': hours(new Date('2026-12-12T03:00:00Z'), 0.4), wtin01: STORM_BULLETIN });
    const inForce = await look(KOCHI, 'Is any cyclone coming towards Kochi?');
    expect(inForce.findings.cycloneSource).toBe('imd-storm-bulletin');
    expect(inForce.findings.cyclones?.[0]?.name).toBe('Kaani');

    clearMemoryCache();
    vi.useRealTimers();
    at(new Date('2026-12-20T06:00:00Z'));
    serve({ 'open-meteo': hours(new Date('2026-12-20T06:00:00Z'), 0.4), wtin01: STORM_BULLETIN });
    const expired = await look(KOCHI, 'Is any cyclone coming towards Kochi?');
    expect(expired.findings.cyclones).toBeUndefined();
  });

  it('does not read the extra cyclone sources for a question about waves', async () => {
    at(OUTLOOK_DAY);
    const fetched = serve({ 'open-meteo': hours(OUTLOOK_DAY, 0.4), gdacsapi: NO_STORMS });
    await look(CHENNAI, 'How high are the waves near Chennai?');
    const asked = fetched.mock.calls.map(([url]) => String(url));
    expect(asked.some((url) => /wtin20|wtio3|eonet/.test(url))).toBe(false);
  });
});

describe('questions about a whole sea', () => {
  it('reads the sea, not a harbour, from the question', () => {
    expect(planWithRules('Is there any low-pressure system in the Arabian Sea?')).toMatchObject({
      seaBasin: 'arabian_sea',
    });
    expect(
      planWithRules('What is the cyclone outlook for the Bay of Bengal?').capabilities,
    ).toContain('CHECK_CYCLONE');
    expect(planWithRules('What is the cyclone outlook for the Bay of Bengal?').seaBasin).toBe(
      'bay_of_bengal',
    );
    expect(planWithRules('Are there cyclone warnings near Chennai tomorrow?').seaBasin).toBeNull();
    expect(planWithRules('बंगाल की खाड़ी में कम दबाव है क्या?').seaBasin).toBe('bay_of_bengal');
  });

  it('answers from IMD’s outlook, with the days still ahead, and no harbour verdict', async () => {
    vi.useFakeTimers({ now: OUTLOOK_DAY, toFake: ['Date'] });
    try {
      const outlook = parseTropicalOutlook(OUTLOOK);
      const findings: AgentFindings = { outlook, cyclones: [], cycloneSource: 'gdacs-cyclone' };
      const bay = await say('What is the cyclone outlook for the Bay of Bengal?', findings, null);
      // What is there first, in plain words, then what to do next.
      expect(bay).toMatch(
        /^The weather department reports a low-pressure area in the Bay of Bengal\./,
      );
      expect(bay).toMatch(/A depression may form around Mon, 21 Dec \(moderate chance\)\./);
      expect(bay).toMatch(
        /I couldn't check the official cyclone warnings\. Tell me your harbour to check local conditions\./,
      );
      expect(bay).toMatch(/couldn't check the official cyclone warnings/);
      expect(bay).not.toMatch(/you can plan to go|Better not to go/i);
      const arabian = await say(
        'Is there any low-pressure system in the Arabian Sea?',
        findings,
        null,
      );
      expect(arabian).toMatch(/shows no low-pressure system in the Arabian Sea/);
      // IMD's NIL is "not shown up to" the end of what it covers, never "no chance".
      expect(arabian).toMatch(
        /does not show a depression forming there up to Sat, 26 Dec, 8:30 am\. Conditions can change\./,
      );
      expect(arabian).not.toMatch(/no chance/);
      // The dates are said once; when it was issued is on the map and in Details.
      expect(arabian.match(/26 Dec/g)).toHaveLength(1);
      expect(arabian).not.toMatch(/issued this outlook/);
      const unread = await say(
        'Is there any low-pressure system in the Arabian Sea?',
        { cyclones: [], cycloneSource: 'gdacs-cyclone' },
        null,
      );
      expect(unread).toMatch(
        /couldn't read the weather department's storm forecast for the Arabian Sea/,
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a storm over the other sea', () => {
  it('is not given as the answer about this one, and its distance is the path’s nearest point', async () => {
    const bay = report({ sourceId: 'jtwc-warning', name: 'Test storm', lat: 12, lon: 86.5 });
    const findings: AgentFindings = { cyclones: [bay], cycloneSource: 'supplementary' };
    const arabian = await say(
      'Is there any low-pressure system in the Arabian Sea?',
      findings,
      null,
    );
    expect(arabian).not.toMatch(/Test storm/);
    const bayText = await say('What is the cyclone outlook for the Bay of Bengal?', findings, null);
    expect(bayText).toMatch(/Test storm/);
    const near = await say('Is any cyclone near?', {
      cyclones: [{ ...bay, nearestDistanceKm: 33 }],
      cycloneSource: 'supplementary',
    });
    expect(near).toMatch(/path, with where it may go, comes within about 33 km/);
  });
});

describe('the provider matrix for 8B.2', () => {
  it('declares every new source, and none of them may clear a trip', () => {
    for (const id of ['imd-outlook', 'imd-storm-bulletin', 'jtwc-warning', 'nasa-eonet']) {
      const provider = PROVIDERS.find((entry) => entry.id === id);
      expect(provider, id).toBeDefined();
      expect(provides(id, 'official_coastal_bulletin')).toBe(false);
      expect(provides(id, 'official_cyclone_warning')).toBe(false);
    }
    expect(PROVIDERS.find(({ id }) => id === 'jtwc-warning')?.officialWarnings).toBe(false);
    expect(PROVIDERS.find(({ id }) => id === 'nasa-eonet')?.officialWarnings).toBe(false);
    expect(PROVIDERS.find(({ id }) => id === 'mosdac-cyclone')?.integration).toBe('link_only');
    expect(PROVIDERS.find(({ id }) => id === 'imd-forecast-programme')?.integration).toBe(
      'unavailable',
    );
  });
});

// --- Phase 8B.3 ------------------------------------------------------------------------

const live = (id: string, retrievedAt = new Date().toISOString()) => ({
  id,
  name: id,
  url: 'https://example.org',
  status: 'live' as const,
  retrievedAt,
  ageSeconds: 60,
});

describe('NIL, a dash and nothing read are three different things', () => {
  const at = () => vi.useFakeTimers({ now: OUTLOOK_DAY, toFake: ['Date'] });
  afterEach(() => vi.useRealTimers());

  it('never reads a dash as NIL, nor a day already past as an outlook', async () => {
    at();
    const outlook = parseTropicalOutlook(OUTLOOK);
    const dashes = {
      ...outlook,
      basins: outlook.basins.map((basin) => ({
        ...basin,
        genesis: basin.genesis.map((period) => ({ ...period, chance: null })),
      })),
    };
    const text = await say(
      'Is there any low-pressure system in the Arabian Sea?',
      { outlook: dashes, cyclones: [], cycloneSource: 'gdacs-cyclone' },
      null,
    );
    expect(text).toMatch(/gives no chance figure for these days/);
    expect(text).not.toMatch(/does not show a depression|no chance of/);
    const past = genesisAhead(outlook.basins[0]!, new Date('2026-12-30T00:00:00Z'));
    expect(past).toEqual([]);
  });

  it('keeps LOW, MODERATE, HIGH and NIL as IMD gave them in Details', async () => {
    at();
    const outlook = parseTropicalOutlook(OUTLOOK);
    const { brief } = await composeAnswer(
      {
        question: 'What is the cyclone outlook for the Bay of Bengal?',
        locale: 'en',
        location: null,
        assumedPlace: null,
        history: [],
        plan: planWithRules('What is the cyclone outlook for the Bay of Bengal?'),
        findings: {},
      } as never,
      { outlook, cyclones: [], cycloneSource: 'gdacs-cyclone' },
    );
    const lines = JSON.stringify(brief);
    expect(lines).toMatch(/MODERATE/);
    expect(lines).toMatch(/NIL/);
    expect(lines).toMatch(/not given/);
    expect(lines).toMatch(/not a guarantee/);
  });

  it('counts the outlook to 03 UTC of its last day, said in India time', () => {
    const outlook = parseTropicalOutlook(OUTLOOK);
    const region = regionAnswer('arabian_sea', { outlook });
    expect(region.outlook?.coversUntil).toBe('2026-12-26T03:00:00.000Z');
    expect(region.seas).toEqual(['arabian_sea']);
  });

  it('says when no cyclone source at all could be read, for a whole sea', async () => {
    const text = await say('What is the cyclone outlook for the Bay of Bengal?', {}, null);
    expect(text).toMatch(/couldn't check the cyclone warning lists/);
    expect(text).toMatch(
      /couldn't read the weather department's storm forecast for the Bay of Bengal/,
    );
    expect(text).not.toMatch(/No cyclone|does not show/);
  });
});

describe('two storms over two seas at once (simulated)', () => {
  const bay = report({ sourceId: 'jtwc-warning', name: 'Bay storm', lat: 12, lon: 86.5 });
  const arabian = report({ sourceId: 'jtwc-warning', name: 'Arabian storm', lat: 15, lon: 66 });
  const findings: AgentFindings = { cyclones: [bay, arabian], cycloneSource: 'supplementary' };

  it('gives each sea its own storm, and both for both seas', async () => {
    const arabianText = await say('Any low pressure in the Arabian Sea?', findings, null);
    expect(arabianText).toMatch(/Arabian storm/);
    expect(arabianText).not.toMatch(/Bay storm/);
    const bayText = await say('What is the cyclone outlook for the Bay of Bengal?', findings, null);
    expect(bayText).toMatch(/Bay storm/);
    expect(bayText).not.toMatch(/Arabian storm/);
    const both = await say('Which sea has a cyclone risk?', findings, null);
    expect(both).toMatch(/Bay storm/);
    expect(both).toMatch(/Arabian storm/);
  });
});

describe('when a source published, apart from when we read it', () => {
  it('calls a bulletin read a minute ago but issued on 11 Dec expired, with its own date', () => {
    const bulletin = parseStormBulletin(STORM_BULLETIN);
    const source = datedFreshness(
      { ok: true, value: bulletin, source: live('imd-storm-bulletin') },
      ({ issuedAt, validFrom, validTo }) => ({
        publishedAt: issuedAt,
        validFrom,
        validUntil: validTo,
      }),
      (value) => stormBulletinInForce(value, new Date('2026-12-20T06:00:00Z')),
      'expired',
    );
    expect(source.freshness?.standing).toBe('expired');
    expect(source.freshness?.publishedAt?.slice(0, 10)).toBe('2026-12-11');
    expect(source.retrievedAt?.slice(0, 10)).not.toBe('2026-12-11');
  });

  it('calls JTWC not current when its only files are old, dated by the newest file', () => {
    const now = new Date('2026-12-20T06:00:00Z');
    const kaani = parseJtwcWarning(JTWC_KAANI);
    const ditwah = parseJtwcWarning(JTWC_DITWAH_2025);
    const source = jtwcFreshness(
      [
        { ok: true, value: kaani, source: live('jtwc-warning') },
        { ok: true, value: ditwah, source: live('jtwc-warning') },
        { ok: true, value: null, source: live('jtwc-warning') },
      ],
      (track) => jtwcCurrent(track, now),
    );
    expect(source?.freshness?.standing).toBe('not_current');
    expect(source?.freshness?.publishedAt?.slice(0, 10)).toBe('2026-12-10');
  });

  it('keeps a warning still in its time when a refresh fails, and says it is an earlier read', () => {
    const kaani = parseJtwcWarning(JTWC_KAANI);
    const kept = {
      ...live('jtwc-warning'),
      status: 'cached' as const,
      reason: 'unreachable' as const,
    };
    const source = jtwcFreshness(
      [
        { ok: true, value: kaani, source: kept },
        { ok: true, value: null, source: live('jtwc-warning') },
        { ok: true, value: null, source: live('jtwc-warning') },
      ],
      (track) => jtwcCurrent(track, KAANI_DAY),
    );
    expect(source?.freshness?.standing).toBe('kept');
  });

  it('says partial when one JTWC file is missing beside a current warning', () => {
    const kaani = parseJtwcWarning(JTWC_KAANI);
    const source = jtwcFreshness(
      [
        { ok: true, value: kaani, source: live('jtwc-warning') },
        {
          ok: false,
          error: 'HTTP 503',
          source: { ...live('jtwc-warning'), status: 'unavailable' },
        },
      ],
      (track) => jtwcCurrent(track, KAANI_DAY),
    );
    expect(source?.freshness?.standing).toBe('partial');
  });

  it('keeps "no storm listed", "needs an account", "not understood" and "not read" apart', () => {
    const down = { ...live('x'), status: 'unavailable' as const };
    expect(
      listFreshness({ ok: true, value: [], source: live('gdacs-cyclone') }).freshness?.standing,
    ).toBe('no_event');
    expect(
      listFreshness({ ok: false, error: 'no credentials are configured', source: down }).freshness
        ?.standing,
    ).toBe('credentials');
    expect(
      listFreshness({ ok: false, error: 'Unreadable data: not a list', source: down }).freshness
        ?.standing,
    ).toBe('malformed');
    expect(listFreshness({ ok: false, error: 'timed out', source: down }).freshness?.standing).toBe(
      'unavailable',
    );
  });
});

describe('cyclone sources through the agent (simulated)', () => {
  beforeEach(() => {
    clearMemoryCache();
    vi.spyOn(env.sources, 'imdApiKey', 'get').mockReturnValue(null);
    vi.spyOn(env.sources, 'imdAuthToken', 'get').mockReturnValue(null);
    vi.spyOn(env.fetching, 'retries', 'get').mockReturnValue(0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('labels a broken outlook as not understood, not as no system', async () => {
    vi.useFakeTimers({ now: OUTLOOK_DAY, toFake: ['Date'] });
    serve({ gdacsapi: NO_STORMS, wtin20: 'THIS IS NOT AN OUTLOOK' });
    const { findings, sources } = await look(null, 'Any low pressure in the Arabian Sea?');
    expect(findings.outlook).toBeUndefined();
    expect(sources.find(({ id }) => id === 'imd-outlook')?.freshness?.standing).toBe('malformed');
    const text = await say('Any low pressure in the Arabian Sea?', findings, null);
    expect(text).toMatch(/couldn't read the weather department's storm forecast/);
  });

  it('answers from the layouts IMD sent on 24 December, and dates them', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-24T19:00:00Z'), toFake: ['Date'] });
    serve({ gdacsapi: NO_STORMS, wtin20: OUTLOOK_COLUMNS, fqin01: SEAS_UNDATED });
    const wide = await look(null, 'Any low pressure in the Bay of Bengal?');
    const outlook = wide.sources.find(({ id }) => id === 'imd-outlook')?.freshness;
    expect(outlook).toMatchObject({ standing: 'current', publishedAt: '2026-12-24T06:00:00.000Z' });
    const text = await say('Any low pressure in the Bay of Bengal?', wide.findings, null);
    expect(text).toMatch(/no low-pressure system/);
    expect(text).not.toMatch(/couldn't read/);
    // "Not shown up to" a day, never "no chance".
    expect(text).toMatch(/does not show a depression forming there up to/);

    const near = await look(CHENNAI, 'Is any cyclone coming towards Chennai?');
    const seas = near.sources.find(({ id }) => id === 'imd-high-seas')?.freshness;
    expect(seas).toMatchObject({ standing: 'current', validUntil: '2026-12-26T12:00:00.000Z' });
    // It did not say when it was issued, so nobody is told a time.
    expect(seas).not.toHaveProperty('publishedAt');
    expect(near.findings.highSeas).toMatchObject({ issuedAt: null, stormWarning: null });
    // Neither of them is the coastal bulletin.
    expect(near.findings.bulletinsRead).toBe(false);
  });

  it('calls an open-sea bulletin past its validity expired, and takes nothing from it', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-28T06:00:00Z'), toFake: ['Date'] });
    serve({ gdacsapi: NO_STORMS, fqin01: SEAS_UNDATED });
    const { findings, sources } = await look(CHENNAI, 'Is any cyclone coming towards Chennai?');
    expect(findings.highSeas).toBeUndefined();
    expect(sources.find(({ id }) => id === 'imd-high-seas')?.freshness?.standing).toBe('expired');
  });

  it('says it could not read a sea, and that this is not "no storm", in ten languages', async () => {
    vi.useFakeTimers({ now: OUTLOOK_DAY, toFake: ['Date'] });
    serve({ gdacsapi: NO_STORMS });
    const { findings, sources } = await look(null, 'Any low pressure in the Bay of Bengal?');
    expect(sources.find(({ id }) => id === 'imd-outlook')?.freshness?.standing).toBe('unavailable');
    const text = await say('Any low pressure in the Bay of Bengal?', findings, null);
    expect(text).toContain(
      "couldn't read the weather department's storm forecast for the Bay of Bengal",
    );
    expect(text).toContain(talk('en', 'outlookUnreadMeans'));
    expect(text).not.toMatch(/no low-pressure system|tropical outlook|WTIN|http/i);
    for (const { code } of SUPPORTED_LOCALES) {
      if (code === 'en') continue;
      for (const key of ['outlookUnread', 'outlookUnreadMeans'] as const) {
        expect(talk(code, key, { sea: 'X' })).not.toBe(talk('en', key, { sea: 'X' }));
      }
    }
  });

  it('names an outlook past its 36 hours as old, and does not use it', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-22T06:00:00Z'), toFake: ['Date'] });
    serve({ gdacsapi: NO_STORMS, wtin20: OUTLOOK });
    const { findings, sources } = await look(null, 'Any low pressure in the Arabian Sea?');
    expect(findings.outlook).toBeUndefined();
    expect(findings.outlookStale?.issuedAt).toBe(parseTropicalOutlook(OUTLOOK).issuedAt);
    expect(sources.find(({ id }) => id === 'imd-outlook')?.freshness?.standing).toBe('not_current');
    const text = await say('Any low pressure in the Arabian Sea?', findings, null);
    expect(text).toMatch(/newest official outlook I found is out of date/);
  });

  it('reads a West Pacific file left in a North Indian Ocean slot as no warning', async () => {
    const westPac = JTWC_KAANI.replace('NORTHIO', 'NORTHWESTPAC');
    serve({ wtio31: westPac });
    const reading = await fetchJtwcWarnings(null);
    expect(reading.outcomes[0]).toMatchObject({ ok: true, value: null });
  });

  it('asks JTWC nothing when it is turned off, and lists no JTWC source', async () => {
    vi.spyOn(env.sources, 'jtwcEnabled', 'get').mockReturnValue(false);
    const fetched = serve({ wtio31: JTWC_KAANI });
    const reading = await fetchJtwcWarnings(null);
    expect(reading).toEqual({ tracks: [], complete: false, outcomes: [] });
    expect(fetched.mock.calls.some(([url]) => /wtio3/.test(String(url)))).toBe(false);
    expect(jtwcFreshness(reading.outcomes, () => true)).toBeNull();
  });
});
