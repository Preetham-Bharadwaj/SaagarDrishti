import type { AgentFindings, PfzAdvisory, ZoneConditions } from '@saagardrishti/shared';
import { describe, expect, it } from 'vitest';

import { describeComparison, rankSurvey, tideLines } from '../src/agents/oceanDataAgent';
import { avoidLines, buildBrief, renderBrief } from '../src/agents/responseAgent';
import { forecastDaysFor, type AgentContext } from '../src/agents/types';
import { gridBox, parseGridField, parseSatelliteField } from '../src/datasources/satelliteOcean';
import { parseSeaLevel, tideEvents } from '../src/datasources/tide';
import { detectCapabilities } from '../src/llm/capabilities';
import { checkGrounding, foreignWords, respellMixedWords } from '../src/llm/grounding';
import {
  applyFollowUp,
  extractDestination,
  extractOrigin,
  planWithRules,
} from '../src/llm/planner';
import { dayExpression, parseTimeExpression } from '../src/llm/timeExpressions';

/** Wed 16 Dec 2026, 15:00 in India. */
const NOW = new Date('2026-12-16T09:30:00Z');

describe('"the day after" is counted from the day being talked about', () => {
  const ask = (text: string, before: ReturnType<typeof dayExpression>) =>
    applyFollowUp(
      planWithRules(text, NOW),
      text,
      { capabilities: ['CHECK_WAVES'], ...before, zonesShown: 0 },
      NOW,
    ).plan;

  it.each([
    'What about the day after?',
    'and the next day?',
    'अगले दिन?',
    'ಮರುದಿನ?',
    'மறுநாள்?',
    'পরের দিন?',
  ])('moves from tomorrow to the day after tomorrow: %s', (text) => {
    const plan = ask(text, { timeframe: 'tomorrow', window: null, explicit: true });
    expect(plan.window?.label).toBe('the day after tomorrow');
    expect(plan.window?.fromIso).toBe('2026-12-17T18:30:00.000Z');
    expect(plan.capabilities).toContain('CHECK_WAVES');
  });

  it('keeps moving on, and names the date once there is no word for the day', () => {
    const plan = ask('And the day after?', dayExpression(2, null, NOW));
    expect(plan.window?.fromIso).toBe('2026-12-18T18:30:00.000Z');
    expect(plan.window?.label).toContain('19 December');
    expect(forecastDaysFor(plan.window!, NOW)).toBeGreaterThanOrEqual(4);
  });

  it('moves from today to tomorrow', () => {
    const plan = ask('And the next day?', { timeframe: 'today', window: null, explicit: true });
    expect(plan.window?.label).toBe('tomorrow');
  });

  it('still reads "day after tomorrow" on its own', () => {
    const read = parseTimeExpression('waves the day after tomorrow', NOW);
    expect(read.relativeDay).toBeUndefined();
    expect(read.window?.label).toBe('the day after tomorrow');
    expect(parseTimeExpression('நாளை மறுநாள்', NOW).relativeDay).toBeUndefined();
    expect(parseTimeExpression('waves over the next three days', NOW).timeframe).toBe(
      'coming_days',
    );
  });
});

describe('where a trip starts and ends', () => {
  it.each([
    ['Plan the safest route from Mangalore to Malpe harbour', 'Mangalore', 'Malpe harbour'],
    ['Show the route to Malpe from Mangalore tomorrow', 'Mangalore', 'Malpe'],
    ['Route from here to Malpe', null, 'Malpe'],
    ['route from my location to Karwar', null, 'Karwar'],
    ['Route from Kochi to the nearest fishing zone', 'Kochi', null],
  ])('%s', (text, origin, destination) => {
    expect(extractOrigin(text)).toBe(origin);
    expect(extractDestination(text)).toBe(destination);
  });
});

describe('which zones to avoid', () => {
  it.each([
    'Which fishing zones should be avoided due to hazardous marine conditions or geofencing restrictions?',
    'Which fishing zones should I avoid?',
    'Which areas should I not go to?',
    'ಯಾವ ಮೀನುಗಾರಿಕೆ ವಲಯ ತಪ್ಪಿಸಬೇಕು?',
    'मछली पकड़ने के किस क्षेत्र से बचना चाहिए?',
  ])('is its own question: %s', (text) => {
    const found = detectCapabilities(text);
    expect(found).toContain('FIND_ZONES_TO_AVOID');
    expect(found).not.toContain('FIND_PFZ');
    expect(found).not.toContain('COMPARE_PFZ');
  });

  it('leaves other uses of the word alone', () => {
    expect(detectCapabilities('Is there a route that avoids rough sea?')).not.toContain(
      'FIND_ZONES_TO_AVOID',
    );
    expect(detectCapabilities('Where is the nearest fishing zone?')).toContain('FIND_PFZ');
    expect(
      detectCapabilities(
        'What are the tide, weather, and sea conditions near my fishing location?',
      ),
    ).toEqual(expect.not.arrayContaining(['FIND_PFZ']));
  });

  const question = 'Which fishing zones should I avoid?';
  const context: AgentContext = {
    question,
    location: { latitude: 13, longitude: 74.5 },
    locale: 'en',
    plan: planWithRules(question),
    history: [],
    findings: {},
    assumedPlace: null,
  };
  const CALM: ZoneConditions = {
    windowLabel: 'the next 12 hours',
    maxWaveHeightM: 0.9,
    maxWindKmh: 14,
    level: 'low',
    officialWarning: null,
    warningsChecked: true,
  };
  const zone = (id: string, km: number, over: Partial<PfzAdvisory> = {}): PfzAdvisory => ({
    id,
    advisoryDate: new Date().toISOString().slice(0, 10),
    lines: [],
    nearestPoint: { latitude: 13, longitude: 74 },
    distanceKm: km,
    bearingDeg: 270,
    description: null,
    geofenceWarning: null,
    conditions: CALM,
    ...over,
  });
  const ranked = (...pfz: PfzAdvisory[]): AgentFindings => ({
    pfz,
    zoneRanking: pfz.map(({ id }, index) => ({
      id,
      rank: index + 1,
      recommended: index === 0,
    })),
  });

  it('names each zone with its own checked reason', () => {
    const lines = avoidLines(
      context,
      ranked(
        zone('a', 12),
        zone('b', 20, { geofenceWarning: 'Inside the Malvan Marine Sanctuary.' }),
        zone('c', 30, {
          conditions: { ...CALM, level: 'high', maxWaveHeightM: 3.1 },
        }),
      ),
      null,
    ).join('\n');
    expect(lines).toContain('Avoid Zone 2');
    expect(lines).toContain('Malvan Marine Sanctuary');
    expect(lines).toMatch(/Avoid Zone 3.*rough water, waves up to 3\.1 m/);
    expect(lines).not.toContain('Avoid Zone 1');
  });

  it('says what "nothing marked" rests on, and leads with no recommendation', () => {
    const text = renderBrief(buildBrief(context, ranked(zone('a', 12))));
    expect(text).toContain('None of the 1 INCOIS fishing zone nearest you was marked to avoid');
    expect(text).toContain('Only what is listed here was checked');
    expect(text).not.toMatch(/\bsafe\b/);
    expect(text).not.toContain('recommended');
  });

  it('says when a zone could not be checked, or none could be read', () => {
    const unread = { ...CALM, maxWaveHeightM: null, warningsChecked: false };
    expect(
      avoidLines(context, ranked(zone('a', 12, { conditions: unread })), null).join(),
    ).toContain('not everything could be checked');
    const none = renderBrief(buildBrief(context, {}));
    expect(none).toContain('could not be read');
    expect(none).not.toContain('marked to avoid');
  });
});

describe('letters from another script', () => {
  it.each([
    ['ta', 'வானிலை புলেட்டின்களை படிக்கவும்'],
    ['hi', 'उत्तर طرف जाएँ'],
    ['kn', 'ಅಲೆಗಳు ಹೆಚ್ಚು'],
    ['en', 'Waves are ऊँची today'],
  ])('are caught in a %s answer', (locale, text) => {
    expect(foreignWords(text, '', locale)).toHaveLength(1);
  });

  it('respells a word that mixes two Indian scripts', () => {
    // Seen live: "bulletin" begun in Bengali letters and ended in Tamil ones.
    expect(respellMixedWords('INCOIS বுলেটின்களைப் 2.5 m', 'ta')).toBe('INCOIS புலேடின்களைப் 2.5 m');
    expect(respellMixedWords('বುলెটಿನ್', 'kn')).toBe('ಬುಲೆಟಿನ್');
    // A whole foreign word stays, to be rejected.
    expect(respellMixedWords('उत्तर طرف বাংলা', 'hi')).toBe('उत्तर طرف বাংলা');
    expect(respellMixedWords('Waves 2 m', 'en')).toBe('Waves 2 m');
  });

  it('puts the Tamil words that slip into Malayalam wind lines into Malayalam', () => {
    const said = respellMixedWords('WSW திசையில் இருந்து 16 km/h', 'ml');
    expect(said).toBe('WSW ദിശയിൽ നിന്ന് 16 km/h');
    expect(foreignWords(said, '', 'ml')).toEqual([]);
    expect(respellMixedWords('W திசையிலிருந்து', 'ml')).toBe('W ദിശയിൽ നിന്ന്');
    // Any other Tamil word is still rejected, and Tamil answers are untouched.
    expect(foreignWords(respellMixedWords('பாதுகாப்பானது', 'ml'), '', 'ml')).toHaveLength(1);
    expect(respellMixedWords('W திசையில் இருந்து', 'ta')).toBe('W திசையில் இருந்து');
  });

  it('leaves clean text, Latin terms and quoted words alone', () => {
    expect(foreignWords('INCOIS: ಅಲೆಗಳು 1.2 m, ಗಾಳಿ 20 km/h NNW। ⚠', '', 'kn')).toEqual([]);
    expect(foreignWords('समुद्र में 28.4 °C', '', 'mr')).toEqual([]);
    expect(foreignWords('IMD says: தமிழ்', 'தமிழ்', 'en')).toEqual([]);
  });
});

describe('a speed said in words', () => {
  const brief = 'Wind peaks near 17 km/h from the W. Zone 1 is 13 km away.';

  it.each([
    'W ദിശയിൽ നിന്ന് മണിക്കൂറിൽ 17 km വേഗതയിൽ കാറ്റ്',
    'காற்று மணிக்கு 17 km வேகத்தில் வீசும்',
    'గాలి గంటకు 17 km వేగం',
    'ಗಾಳಿ ಗಂಟೆಗೆ 17 km ವೇಗ',
    'हवा 17 km प्रति घंटा',
    'বাতাস ঘণ্টায় ১৭ km',
    'पवन ताशी 17 km',
  ])('is the same speed: %s', (reply) => {
    expect(checkGrounding(reply, brief).problems).toEqual([]);
  });

  it('does not excuse a speed given as a distance, or a distance as a speed', () => {
    expect(checkGrounding('കാറ്റ് 17 km', brief).ok).toBe(false);
    expect(checkGrounding('മണിക്കൂറിൽ 13 km', brief).ok).toBe(false);
  });
});

describe('satellite chlorophyll', () => {
  const table = (rows: unknown[][]) => ({
    table: { columnNames: ['time', 'altitude', 'latitude', 'longitude', 'chlor_a'], rows },
  });
  const at = (day: string, lat: number, value: unknown) => [`${day}T12:00:00Z`, 0, lat, 74, value];
  const range = { min: 0.001, max: 100 };

  it('takes the middle of the clear readings and keeps their dates', () => {
    const field = parseSatelliteField(
      table([
        at('2026-12-10', 13, 0.2),
        at('2026-12-11', 13, null),
        at('2026-12-12', 13, 0.4),
        at('2026-12-13', 13, 9),
        at('2026-12-13', 14, -999),
      ]),
      'chlor_a',
      range,
    );
    expect(field).toMatchObject({ from: '2026-12-10', to: '2026-12-13', images: 3 });
    expect(field.cells).toEqual([{ point: { latitude: 13, longitude: 74 }, value: 0.4 }]);
  });

  it('drops images outside the days asked for, and refuses another shape', () => {
    const days = { from: '2025-12-05', to: '2025-12-19' };
    const field = parseSatelliteField(table([at('2025-11-30', 13, 0.2)]), 'chlor_a', range, days);
    expect(field.cells).toEqual([]);
    expect(() => parseSatelliteField({ error: 'x' }, 'chlor_a', range)).toThrow();
  });

  // The shape of a real reply of CoastWatch's THREDDS server, cut down to a few cells.
  const gridReply = (rows: string[]) =>
    `Dataset {
} CoastWatch/VIIRS/n20/chlora/DailyGlobal/WW00;
---------------------------------------------
chlor_a.chlor_a[2][1][2][2]
${rows.join('\n')}

chlor_a.time_baseline[2]
1.7983728E9, 1.7984592E9

chlor_a.altitude[1]
0.0

chlor_a.rows[2]
15.056249999999997, 14.981249999999998

chlor_a.cols[2]
73.48124999999997, 73.55624999999998
`;
  const gridRows = [
    '[0][0][0], NaN, NaN',
    '[0][0][1], NaN, 0.4',
    '[1][0][0], 0.8254339, NaN',
    '[1][0][1], NaN, 0.8',
  ];

  it("reads the other server's grid with its own dates and places", () => {
    const field = parseGridField(gridReply(gridRows), 'chlorophyll');
    expect(field).toMatchObject({ from: '2026-12-27', to: '2026-12-28', images: 2 });
    expect(field.cells).toHaveLength(2);
    expect(field.cells[0]?.point).toEqual({ latitude: 14.98125, longitude: 73.55625 });
    expect(field.cells[0]?.value).toBeCloseTo(0.6);
    expect(field.cells[1]).toEqual({
      point: { latitude: 15.05625, longitude: 73.48125 },
      value: 0.82543,
    });
    const days = { from: '2026-12-28', to: '2026-12-30' };
    expect(parseGridField(gridReply(gridRows), 'chlorophyll', days).images).toBe(1);
  });

  it('refuses a grid that is not whole, and an error page', () => {
    expect(() => parseGridField(gridReply(gridRows.slice(1)), 'chlorophyll')).toThrow('whole');
    expect(() => parseGridField('<html>Bad request</html>', 'chlorophyll')).toThrow();
  });

  it('asks for the right part of each grid, whichever way it runs', () => {
    const box = { south: 14.55, north: 15.05, west: 73.85, east: 74.35, stride: 2 };
    expect(gridBox('chlorophyll', box)).toBe('[0][1992:2:2006][6770:2:6783]');
    const beside = { south: 14.57, north: 15.07, west: 73.87, east: 74.37, stride: 2 };
    expect(gridBox('sst', beside)).toBe('[2091:2:2101][5077:2:5087]');
  });

  it('states a comparison with earlier years without a cause', () => {
    const current = { from: '2026-12-04', to: '2026-12-16', images: 6, value: 0.2 };
    const past = [
      { year: 2025, value: 0.5 },
      { year: 2024, value: 0.4 },
    ];
    const line = describeComparison({ measure: 'chlorophyll', unit: 'mg/m³', current, past });
    expect(line).toContain('lower than in the same weeks of earlier years');
    expect(line).toContain('2025: 0.50 mg/m³');
    expect(
      describeComparison({ measure: 'chlorophyll', unit: 'mg/m³', current, past: [past[0]!] }),
    ).toContain('too little to compare');
    expect(line).not.toMatch(/because|caused|reason/i);
    expect(
      describeComparison({
        measure: 'sst',
        unit: '°C',
        current: { ...current, value: 28 },
        past: [],
      }),
    ).toContain('could not be read');
  });

  it('puts greener water first in a survey, but not muddier water', () => {
    const point = (longitude: number, chlorophyllMgM3: number | null, waveHeightM = 0.8) => ({
      point: { latitude: 13, longitude },
      sstC: 28,
      currentKmh: null,
      currentDirectionDeg: null,
      waveHeightM,
      chlorophyllMgM3,
    });
    const order = rankSurvey({
      center: { latitude: 13, longitude: 74 },
      radiusKm: 100,
      generatedAt: NOW.toISOString(),
      points: [point(1, 0.1), point(2, 12, 1.2), point(3, 1.1), point(4, null)],
    }).map((entry) => entry.point.longitude);
    expect(order).toEqual([3, 2, 1]);
  });
});

describe('"why are there fewer fish" in any language', () => {
  it('compares with earlier years and denies knowing the cause', () => {
    const question = 'என் பகுதியில் மீன் ஏன் குறைந்துள்ளது?';
    const text = renderBrief(
      buildBrief(
        {
          question,
          location: { latitude: 13, longitude: 74.5 },
          locale: 'en',
          plan: planWithRules(question),
          history: [],
          findings: {},
          assumedPlace: null,
        },
        {
          oceanHistory: [
            {
              measure: 'chlorophyll',
              unit: 'mg/m³',
              current: { from: '2026-12-04', to: '2026-12-16', images: 6, value: 0.2 },
              past: [
                { year: 2025, value: 0.5 },
                { year: 2024, value: 0.4 },
              ],
            },
          ],
        },
      ),
    );
    expect(text).toContain('lower than in the same weeks of earlier years');
    expect(text).toContain('These are observations, not a cause');
  });
});

describe('tide estimate', () => {
  /** A 12.42-hour tide of one metre either way, high at 05:00 UTC. */
  const raw = {
    hourly: {
      time: Array.from({ length: 48 }, (_, hour) =>
        new Date(Date.UTC(2026, 11, 16, hour)).toISOString().slice(0, 16),
      ),
      sea_level_height_msl: Array.from({ length: 48 }, (_, hour) =>
        Math.cos(((hour - 5) / 12.42) * 2 * Math.PI),
      ),
    },
  };

  it('finds each turn within a few minutes', () => {
    const events = tideEvents(parseSeaLevel(raw));
    expect(events.map((event) => event.kind).slice(0, 4)).toEqual(['high', 'low', 'high', 'low']);
    expect(Math.abs(Date.parse(events[0]!.time) - Date.UTC(2026, 11, 16, 5))).toBeLessThan(300_000);
    expect(Math.abs(Date.parse(events[2]!.time) - Date.UTC(2026, 11, 16, 17, 25))).toBeLessThan(
      300_000,
    );
    expect(events[0]!.heightM).toBeCloseTo(1, 1);
  });

  it('answers for the day asked about and calls itself an estimate', () => {
    const tide = {
      location: { latitude: 13, longitude: 74 },
      status: 'live' as const,
      events: tideEvents(parseSeaLevel(raw)),
      nextHigh: null,
      nextLow: null,
      note: '',
    };
    const tomorrow = dayExpression(1, null, NOW).window!;
    const lines = tideLines(tide, tomorrow, NOW);
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines.every((line) => line.includes('Thu'))).toBe(true);

    const question = 'When is high tide tomorrow?';
    const text = renderBrief(
      buildBrief(
        {
          question,
          location: tide.location,
          locale: 'en',
          plan: planWithRules(question),
          history: [],
          findings: {},
          assumedPlace: null,
        },
        { tide: { ...tide, events: [] } },
      ),
    );
    expect(text).toContain('could not be estimated');
  });

  it('gives nothing for a flat or missing series', () => {
    expect(
      tideEvents(
        parseSeaLevel({ hourly: { time: ['2026-12-16T00:00'], sea_level_height_msl: [null] } }),
      ),
    ).toEqual([]);
    expect(() => parseSeaLevel({ error: true })).toThrow();
  });
});
