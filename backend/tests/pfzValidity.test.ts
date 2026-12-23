import type { CoastalFeature, PfzAdvisory } from '@saagardrishti/shared';
import { pfzAvailability, pfzUsable, pfzValidity, rankPfz, tripHours } from '@saagardrishti/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentContext } from '../src/agents/types';

/** Every advisory here is invented. Nothing is read from INCOIS or a database. */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const store: { rows: Array<{ payload: unknown; fetched_at: Date }> } = { rows: [] };

vi.mock('../src/db/pool', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/db/pool')>()),
  query: vi.fn(async (sql: string) => ({
    rows: /SELECT payload/.test(sql) ? store.rows : [],
    rowCount: 0,
  })),
}));
vi.mock('../src/services/zoneService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/zoneService')>()),
  checkGeofence: vi.fn(async () => ({ checks: [] })),
}));

const { env } = await import('../src/config/env');
const { clearMemoryCache } = await import('../src/datasources/cache');
const { deriveValidity, fetchPfzAdvisories } = await import('../src/datasources/incois');
const { pfzAgent } = await import('../src/agents/pfzAgent');
const { buildBrief, composeAnswer } = await import('../src/agents/responseAgent');
const { planWithRules } = await import('../src/llm/planner');
const { buildDirectives } = await import('../src/services/agentOrchestrator');
const { numberZones } = await import('../src/services/zoneComparison');

const HERE = { latitude: 12.87, longitude: 74.75 };
const NOW = new Date('2026-12-17T06:00:00Z');
const day = (offset: number, from = NOW): string =>
  new Date(from.getTime() + offset * DAY).toISOString().slice(0, 10);

const CHECKED = {
  windowLabel: 'today',
  maxWaveHeightM: 0.8,
  maxWindKmh: 15,
  level: 'low' as const,
  officialWarning: null,
  warningsChecked: true,
};

const advisory = (more: Partial<PfzAdvisory> = {}): PfzAdvisory => ({
  id: 'z',
  advisoryDate: day(0),
  lines: [],
  nearestPoint: { latitude: 12.9, longitude: 74.5 },
  distanceKm: 20,
  bearingDeg: 270,
  description: null,
  geofenceWarning: null,
  conditions: CHECKED,
  ...more,
});

describe('whether an advisory covers the trip', () => {
  const trip = { from: NOW, to: new Date(NOW.getTime() + 12 * HOUR) };
  it.each<[string, Partial<PfzAdvisory>, string, boolean]>([
    ['stated valid now', { validTo: '2026-12-18T18:29:59Z' }, 'valid', true],
    ['stated expired', { validTo: '2026-12-16T18:29:59Z' }, 'expired', false],
    ['stated for later', { validFrom: '2026-12-19T00:00:00Z' }, 'not_yet_valid', false],
    ['dated today, no validity given', {}, 'unknown', true],
    ['dated two days ago', { advisoryDate: day(-2) }, 'unknown', true],
    ['dated three days ago', { advisoryDate: day(-3) }, 'historical', false],
    ['undated', { advisoryDate: null }, 'unknown', false],
  ])('%s', (_name, more, validity, usable) => {
    expect(pfzValidity(advisory(more), trip)).toBe(validity);
    expect(pfzUsable(advisory(more), trip)).toBe(usable);
  });

  it('is judged against the fishing time asked about, not only against now', () => {
    const ends = advisory({ validTo: '2026-12-17T18:29:59Z' });
    expect(pfzValidity(ends, trip)).toBe('valid');
    expect(pfzValidity(ends, { from: new Date('2026-12-18T00:30:00Z') })).toBe('expired');
    const tomorrow = advisory({
      validFrom: '2026-12-17T18:30:00Z',
      validTo: '2026-12-18T18:29:59Z',
    });
    expect(pfzValidity(tomorrow, { from: new Date('2026-12-18T00:30:00Z') })).toBe('valid');
  });

  it('reads a stated validity, and never makes one up', () => {
    expect(deriveValidity({ valid_from: '2026-12-17', VALID_UPTO: '2026-12-18' })).toEqual({
      validFrom: '2026-12-16T18:30:00.000Z',
      validTo: '2026-12-18T18:29:59.000Z',
    });
    expect(deriveValidity({ Year: 2026, Julian_day: '350' })).toEqual({
      validFrom: null,
      validTo: null,
    });
  });
});

describe('ranking', () => {
  const none: CoastalFeature[] = [];

  it('never recommends an old advisory, however close, and puts it last', () => {
    const ranked = rankPfz(
      [
        advisory({ id: 'old', distanceKm: 2, advisoryDate: day(-9) }),
        advisory({ id: 'now', distanceKm: 90 }),
      ],
      HERE,
      none,
      NOW,
    );
    expect(ranked.map((zone) => zone.advisory.id)).toEqual(['now', 'old']);
    expect(ranked.map((zone) => zone.recommended)).toEqual([true, false]);
    expect(ranked[1]).toMatchObject({ usable: false, whyKind: 'old' });
  });

  it('recommends nothing when every advisory is old, undated or out of reach', () => {
    for (const more of [
      { advisoryDate: day(-4) },
      { advisoryDate: null },
      { distanceKm: 640 },
    ] as const) {
      expect(rankPfz([advisory(more)], HERE, none, NOW)[0]?.recommended).toBe(false);
    }
  });

  it('drops the recommendation when an answer is still on screen days later', () => {
    const checkedFor = { from: NOW.toISOString(), to: NOW.toISOString() };
    const kept = [advisory({ checkedFor })];
    expect(rankPfz(kept, HERE, none, NOW)[0]?.recommended).toBe(true);
    const later = new Date(NOW.getTime() + 4 * DAY);
    expect(rankPfz(kept, HERE, none, later)[0]).toMatchObject({
      recommended: false,
      whyKind: 'old',
    });
  });

  it.each([
    ['never looked at', undefined, 'unchecked'],
    ['without a wave forecast', { ...CHECKED, maxWaveHeightM: null }, 'unchecked'],
    ['without a wind forecast', { ...CHECKED, maxWindKmh: null }, 'unchecked'],
    // Waves and wind were read: "partly checked", not "nothing known".
    ['with warnings unread', { ...CHECKED, warningsChecked: false }, 'partial'],
  ])(
    'does not recommend a zone %s, and prefers one that was checked',
    (_name, conditions, kind) => {
      const { conditions: _dropped, ...bare } = advisory({ id: 'near', distanceKm: 5 });
      const near = conditions ? { ...bare, conditions } : bare;
      expect(rankPfz([near], HERE, none, NOW)[0]).toMatchObject({
        recommended: false,
        whyKind: kind,
      });
      const both = rankPfz([near, advisory({ id: 'far', distanceKm: 60 })], HERE, none, NOW);
      expect(both[0]).toMatchObject({ advisory: { id: 'far' }, recommended: true });
    },
  );

  // The Chennai answer of 2026-12-19: zone 1 at 113 km was "recommended" and
  // called "closest … likely quieter" while zone 2 was 102 km away. The
  // winner had been picked by a harbour-proximity crowding model.
  describe('the Chennai contradictions', () => {
    const chennai = [
      advisory({
        id: 'ne-102',
        distanceKm: 101.65,
        bearingDeg: 52,
        conditions: { ...CHECKED, maxWaveHeightM: 0.92, maxWindKmh: 32, level: 'moderate' },
      }),
      advisory({
        id: 'ne-111',
        distanceKm: 111.36,
        bearingDeg: 41,
        conditions: { ...CHECKED, maxWaveHeightM: 0.88, maxWindKmh: 29.2 },
      }),
      advisory({
        id: 'e-113',
        distanceKm: 112.61,
        bearingDeg: 87,
        conditions: { ...CHECKED, maxWaveHeightM: 1.06, maxWindKmh: 36.7, level: 'moderate' },
      }),
    ];
    // Many harbours near the coast: must not change anything any more.
    const harbours = Array.from({ length: 12 }, (_, i) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [80.3 + i * 0.02, 13.4] },
      properties: { id: `h${i}`, name: `H${i}`, kind: 'fishing_harbour', state: 'TN' },
    })) as unknown as CoastalFeature[];

    it('numbers fully checked zones by distance, so zone 1 is the nearest', () => {
      const ranked = rankPfz(chennai, HERE, harbours, NOW);
      expect(ranked.map((zone) => zone.advisory.id)).toEqual(['ne-102', 'ne-111', 'e-113']);
      expect(ranked[0]).toMatchObject({
        rank: 1,
        recommended: true,
        nearest: true,
        whyKind: 'nearest',
      });
      expect(ranked.filter((zone) => zone.nearest)).toHaveLength(1);
    });

    it('never says quieter, busy or crowded: no boat was counted', () => {
      for (const zone of rankPfz(chennai, HERE, harbours, NOW)) {
        expect(zone.why).not.toMatch(/quiet|busy|crowd|traffic/i);
        expect(zone).not.toHaveProperty('pressure');
      }
    });

    it('calls a zone "lower waves" only by a clear margin over every other one read', () => {
      const ranked = rankPfz(chennai, HERE, harbours, NOW);
      // 0.88 m against 0.92 m is not a clear difference.
      expect(ranked.some((zone) => zone.lowerWaves)).toBe(false);
      const calmer = rankPfz(
        [
          ...chennai.slice(0, 2),
          advisory({
            id: 'calm',
            distanceKm: 140,
            conditions: { ...CHECKED, maxWaveHeightM: 0.4 },
          }),
        ],
        HERE,
        harbours,
        NOW,
      );
      expect(calmer.find((zone) => zone.advisory.id === 'calm')).toMatchObject({
        lowerWaves: true,
        whyKind: 'lowerWaves',
        recommended: false,
      });
    });

    it('keeps the nearest label on the nearest zone even when it cannot be the pick', () => {
      const partial = {
        ...chennai[0]!,
        conditions: { ...chennai[0]!.conditions!, warningsChecked: false },
      };
      const ranked = rankPfz([partial, ...chennai.slice(1)], HERE, harbours, NOW);
      expect(ranked[0]).toMatchObject({
        advisory: { id: 'ne-111' },
        recommended: true,
        nearest: false,
        whyKind: 'nearestChecked',
      });
      expect(ranked.find((zone) => zone.advisory.id === 'ne-102')).toMatchObject({
        nearest: true,
        check: 'partial',
        whyKind: 'partial',
        recommended: false,
      });
    });

    it('recommends nothing when no zone was fully checked', () => {
      const unread = chennai.map((zone) => ({ ...zone, conditions: undefined }));
      expect(rankPfz(unread, HERE, harbours, NOW).some((zone) => zone.recommended)).toBe(false);
    });
  });

  it('works out the whole trip, and says when the speed is assumed', () => {
    expect(tripHours(112.5, null)).toMatchObject({
      outHours: 7.5,
      roundTripHours: 15,
      speedKmh: 15,
      assumed: true,
    });
    expect(tripHours(60, 20)).toMatchObject({ outHours: 3, roundTripHours: 6, assumed: false });
    expect(tripHours(null)).toBeNull();
  });

  it('does not call any zone safe', () => {
    for (const zone of rankPfz([advisory(), advisory({ id: 'b' })], HERE, none, NOW)) {
      expect(zone.why).not.toMatch(/safe/i);
    }
  });
});

describe('what INCOIS could and could not tell us', () => {
  const read = { available: true, stored: false, unreadable: 0, retrievedAt: null };
  const stateOf = (advisories: PfzAdvisory[], more = {}): string =>
    pfzAvailability({ ...read, advisories, ...more }, { from: NOW }).state;

  it('keeps every state apart', () => {
    expect(stateOf([], { available: false })).toBe('unavailable');
    expect(stateOf([])).toBe('none');
    // Everything it sent was unreadable: that is not "no zones".
    expect(stateOf([], { unreadable: 5 })).toBe('unavailable');
    expect(stateOf([advisory()])).toBe('validity_unknown');
    expect(stateOf([advisory({ validTo: '2026-12-18T00:00:00Z' })])).toBe('current');
    expect(stateOf([advisory({ advisoryDate: day(-8) })])).toBe('historical');
    expect(stateOf([advisory()], { stored: true })).toBe('cached');
    expect(stateOf([advisory({ advisoryDate: day(-8) })], { stored: true })).toBe('historical');
    expect(stateOf([advisory()], { unreadable: 1 })).toBe('partial');
    expect(stateOf([advisory({ distanceKm: 500 })])).toBe('none_nearby');
  });
});

// --- From the INCOIS response to the answer ---------------------------------

const feature = (uid: string | null, daysAgo: number, lon = 74.5, more = {}) => {
  const date = new Date(Date.now() - daysAgo * DAY);
  const doy = Math.floor((date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / DAY) + 1;
  return {
    type: 'Feature',
    geometry: {
      type: 'MultiLineString',
      coordinates: [
        [
          [lon, 12.9],
          [lon, 13],
        ],
      ],
    },
    properties: {
      ...(uid ? { UID: uid } : {}),
      Year: date.getUTCFullYear(),
      Julian_day: String(doy),
      ...more,
    },
  };
};
const collection = (...features: unknown[]) => ({ type: 'FeatureCollection', features });

function serve(body: unknown, status = 200): void {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status }));
}

async function answer(question = 'Where is the nearest fishing zone?', locale = 'en') {
  const context = {
    question,
    locale,
    location: HERE,
    plan: planWithRules(question),
    findings: {},
  } as unknown as AgentContext;
  const output = await pfzAgent.run(context);
  const { findings } = output;
  findings.pfz = findings.pfz?.map((zone) => ({ ...zone, conditions: CHECKED }));
  findings.zoneRanking = numberZones(findings.pfz ?? [], HERE).facts;
  const brief = buildBrief(context, findings);
  const text = brief.sections.flatMap((section) => section.lines).join('\n');
  return { context, output, findings, text };
}

describe('from the INCOIS reply to the answer', () => {
  const { incoisPfzWfsUrl } = env.sources;
  beforeEach(() => {
    clearMemoryCache();
    store.rows = [];
    (env.sources as { incoisPfzWfsUrl: string | null }).incoisPfzWfsUrl = 'https://incois.test/ows';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    (env.sources as { incoisPfzWfsUrl: string | null }).incoisPfzWfsUrl = incoisPfzWfsUrl;
  });

  it('gives a recent zone with its date, and says the validity is not stated', async () => {
    serve(collection(feature('2026350001', 1)));
    const { findings, text } = await answer();
    expect(findings.pfzAvailability?.state).toBe('validity_unknown');
    expect(findings.zoneRanking?.[0]?.recommended).toBe(true);
    expect(text).toMatch(/does not say how long/);
  });

  it('uses the identifier INCOIS gives, so a zone keeps its id between bulletins', async () => {
    serve(collection(feature('2026350007', 0), feature(null, 0)));
    const { advisories } = await fetchPfzAdvisories(HERE);
    expect(advisories.map(({ id }) => id)).toEqual(['2026350007', 'pfz-1']);
  });

  it('never offers an old advisory, live or stored', async () => {
    serve(collection(feature('a', 12)));
    const live = await answer();
    expect(live.findings.pfzAvailability?.state).toBe('historical');

    clearMemoryCache();
    serve('down', 503);
    store.rows = [
      { payload: collection(feature('a', 12)), fetched_at: new Date(Date.now() - 12 * DAY) },
    ];
    const stored = await answer();

    for (const { findings, text, context } of [live, stored]) {
      expect(findings.zoneRanking?.some((zone) => zone.recommended)).toBe(false);
      expect(text).toMatch(/no current INCOIS fishing-zone advisory/);
      expect(text).not.toMatch(/recommended\)|\d+ km to the/);
      const layers = { route: null, cyclones: [], alerts: [], zones: [], community: null };
      expect(
        buildDirectives(context.plan, findings, layers as never, null).selectedPfzId,
      ).toBeNull();
    }
  });

  it('opens the zone that the route of the answer goes to, not the first in the list', async () => {
    serve(collection(feature('near', 0, 74.7), feature('far', 0, 74.5)));
    const { findings, context } = await answer();
    const layers = { route: null, cyclones: [], alerts: [], zones: [], community: null };
    const opened = (more: object) =>
      buildDirectives(context.plan, { ...findings, ...more }, layers as never, null).selectedPfzId;
    const to = (id: string, type = 'fishing_zone') => ({
      routeAssessment: { options: [{ destination: { type, id } }] } as never,
    });
    expect(opened({})).toBe('near');
    expect(opened(to('far'))).toBe('far');
    expect(opened(to('far', 'harbour'))).toBe('near');
    expect(opened(to('gone'))).toBe('near');
    // Told to stay ashore: a route changes nothing about that.
    expect(opened({ ...to('far'), risk: { ...findings.risk, level: 'severe' } })).toBeNull();
  });

  it('puts a current zone before an old one that is closer', async () => {
    serve(collection(feature('old', 9, 74.7), feature('new', 0, 74.2)));
    const { findings } = await answer();
    expect(findings.pfz?.map(({ id }) => id)).toEqual(['new']);
  });

  it('says it could not look, and not that there are none, when INCOIS is down', async () => {
    serve('down', 503);
    const { findings, output, text } = await answer();
    expect(output.status).toBe('failed');
    expect(findings.pfzAvailability?.state).toBe('unavailable');
    expect(text).toMatch(/could not be read/);
    expect(text).toMatch(/does not mean there are no/);
  });

  it('does not let an empty stored bulletin stand for "no zones" during an outage', async () => {
    const { query } = await import('../src/db/pool');
    serve('down', 503);
    await fetchPfzAdvisories(HERE);
    const sql = vi.mocked(query).mock.calls.map(([text]) => String(text));
    expect(sql.find((text) => text.includes('FROM pfz_snapshots'))).toMatch(/feature_count > 0/);

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      serve(collection());
      await fetchPfzAdvisories(HERE);
      vi.setSystemTime(Date.now() + 4 * HOUR);
      serve('down', 503);
      const { findings } = await answer();
      expect(findings.pfzAvailability?.state).toBe('unavailable');
    } finally {
      vi.useRealTimers();
    }
  });

  it('labels a recent stored advisory as stored', async () => {
    serve('down', 503);
    store.rows = [{ payload: collection(feature('a', 1)), fetched_at: new Date(Date.now() - DAY) }];
    const { findings, text } = await answer();
    expect(findings.pfzAvailability?.state).toBe('cached');
    expect(text).toMatch(/INCOIS could not be reached/);
  });

  it('labels an expired cache entry as stored, not as freshly read', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      serve(collection(feature('a', 0)));
      expect((await answer()).findings.pfzAvailability?.state).toBe('validity_unknown');
      vi.setSystemTime(Date.now() + 4 * HOUR);
      serve('down', 503);
      expect((await answer()).findings.pfzAvailability?.state).toBe('cached');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says zones may be missing when part of the list is unreadable', async () => {
    serve(collection(feature('a', 0), { type: 'Feature', geometry: null, properties: {} }));
    const { text, findings } = await answer();
    expect(findings.pfzAvailability).toMatchObject({ state: 'partial', unreadable: 1 });
    expect(text).toMatch(/some zones may be missing/);
  });

  it('keeps "none listed" apart from "not read"', async () => {
    serve(collection());
    const { findings, text } = await answer();
    expect(findings.pfzAvailability?.state).toBe('none');
    expect(text).toMatch(/lists no fishing zones/);
  });

  it('lists no old zone in the short local-language version either', async () => {
    serve(collection(feature('a', 12)));
    const { context, findings } = await answer('Where is the nearest fishing zone?', 'kn');
    const { text } = await composeAnswer(context, findings, { allowModel: false });
    expect(text).toMatch(/[\u0c80-\u0cff]/);
    expect(text).not.toMatch(/ವಲಯ \d/);
  });
});
