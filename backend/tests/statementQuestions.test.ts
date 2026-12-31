import { SUPPORTED_LOCALES, type AgentFindings, type SupportedLocale } from '@saagardrishti/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentContext } from '../src/agents/types';

/**
 * The questions of the problem statement that went wrong when all eight were
 * asked on 26 December 2026: the wind of the land given for the sea, a question
 * about the tide, the weather and the sea answered with the tide alone, a
 * satellite server that did not answer costing the whole answer, and "today"
 * taken for the name of a town. Every figure here is invented.
 */
vi.mock('../src/db/pool', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/db/pool')>()),
  query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
}));
/** What the model answers; null is no model at all. */
const model = vi.hoisted(() => ({ says: null as string | null }));
vi.mock('../src/llm/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/llm/client')>()),
  isLlmEnabled: () => model.says !== null,
  generateText: () =>
    Promise.resolve({
      ok: true,
      value: { text: model.says ?? '', provider: 'gemini', model: 'test', truncated: false },
    }),
}));

const { oceanDataAgent } = await import('../src/agents/oceanDataAgent');
const { buildBrief, composeAnswer, renderBrief } = await import('../src/agents/responseAgent');
const { clearMemoryCache } = await import('../src/datasources/cache');
const { fetchWeatherForecast, fetchWeatherForecasts } =
  await import('../src/datasources/openMeteo');
const { detectCapabilities } = await import('../src/llm/capabilities');
const { planWithRules } = await import('../src/llm/planner');
const { talk } = await import('../src/llm/talkText');
const { mentionedPlace } = await import('../src/services/placeService');

const HARBOUR = { latitude: 13.3487, longitude: 74.704 };
// From today on, so that the forecast is never one of a day gone by.
const START = Math.floor(Date.now() / 86_400_000) * 86_400_000;
const HOURS = Array.from({ length: 48 }, (_, i) => new Date(START + i * 3_600_000).toISOString());
const every = (value: number): number[] => HOURS.map(() => value);
const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const forecast = (hourly: Record<string, number[]>): Response =>
  json({ ...HARBOUR, utc_offset_seconds: 0, hourly: { time: HOURS, ...hourly } });

let asked: URL[] = [];
beforeEach(() => {
  asked = [];
  clearMemoryCache();
  model.says = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the wind is read over the sea', () => {
  // A harbour stands on the shore, and the service answers for the land beside
  // it unless told otherwise: 6 km/h at Malpe with 13 km/h on the water.
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        asked.push(new URL(url));
        return forecast({ wind_speed_10m: every(13), wind_gusts_10m: every(20) });
      }),
    );
  });

  it('for one place, and for the many along a route or on the map', async () => {
    await fetchWeatherForecast(HARBOUR, 2);
    await fetchWeatherForecasts([HARBOUR], 2);
    expect(asked).toHaveLength(2);
    for (const url of asked) expect(url.searchParams.get('cell_selection')).toBe('sea');
  });
});

const THREE_THINGS: Record<SupportedLocale, string> = {
  en: 'What are the tide, weather, and sea conditions near my fishing location?',
  hi: 'मेरे मछली पकड़ने की जगह के पास ज्वार, मौसम और समुद्र की स्थिति कैसी है?',
  mr: 'माझ्या मासेमारीच्या जागेजवळ भरती-ओहोटी, हवामान आणि समुद्राची स्थिती कशी आहे?',
  bn: 'আমার মাছ ধরার জায়গার কাছে জোয়ার-ভাটা, আবহাওয়া আর সমুদ্রের অবস্থা কেমন?',
  ta: 'என் மீன்பிடி இடத்திற்கு அருகில் அலை ஏற்ற இறக்கம், வானிலை மற்றும் கடல் நிலை எப்படி உள்ளது?',
  te: 'నా చేపల వేట ప్రదేశం దగ్గర ఆటుపోట్లు, వాతావరణం, సముద్ర పరిస్థితి ఎలా ఉంది?',
  ml: 'എന്റെ മീൻപിടിത്ത സ്ഥലത്തിന് അടുത്ത് വേലിയേറ്റം, കാലാവസ്ഥ, കടലിന്റെ അവസ്ഥ എങ്ങനെയുണ്ട്?',
  kn: 'ನನ್ನ ಮೀನುಗಾರಿಕೆ ಸ್ಥಳದ ಹತ್ತಿರ ಉಬ್ಬರವಿಳಿತ, ಹವಾಮಾನ ಮತ್ತು ಸಮುದ್ರದ ಸ್ಥಿತಿ ಹೇಗಿದೆ?',
  gu: 'મારી માછીમારીની જગ્યા પાસે ભરતી-ઓટ, હવામાન અને દરિયાની સ્થિતિ કેવી છે?',
  or: 'ମୋର ମାଛ ଧରିବା ସ୍ଥାନ ପାଖରେ ଜୁଆର ଭଟ୍ଟା, ପାଣିପାଗ ଏବଂ ସମୁଦ୍ର ଅବସ୍ଥା କେମିତି ଅଛି?',
};

describe('the tide, the weather and the sea in one question', () => {
  it.each(Object.entries(THREE_THINGS))(
    '%s: hears all of it, and no search for zones',
    (_, text) => {
      const found = detectCapabilities(text);
      expect(found).toContain('CHECK_TIDES');
      expect(found).toContain('CHECK_WEATHER');
      expect(found).not.toContain('FIND_PFZ');
      expect(mentionedPlace(text)).toBeNull();
    },
  );

  it.each([
    ['What is the tide and the weather like?', true],
    ['How are the tide and sea conditions?', true],
    ['high tide and sea state tomorrow', true],
    ['What are the tide conditions today?', false],
    ['tide forecast for tomorrow', false],
    ['When is the next high tide?', false],
  ])('%s', (text, sea) => {
    const found = detectCapabilities(text);
    expect(found).toContain('CHECK_TIDES');
    expect(found.some((name) => name === 'CHECK_WEATHER' || name === 'CHECK_WAVES')).toBe(sea);
  });

  it.each([
    ['ପାରାଦୀପ ପାଖରେ ଢେଉ କେମିତି?', 'CHECK_WAVES'],
    ['ஓதமும் வானிலையும் சொல்லு', 'CHECK_TIDES'],
  ] as const)('knows the everyday word in "%s"', (text, wanted) => {
    expect(detectCapabilities(text)).toContain(wanted);
  });

  it('answers with the waves, the wind and the tide', async () => {
    const soon = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    const text = await answer(THREE_THINGS.en, {
      marine: { hours: [], summary: { maxWaveHeightM: 0.8, maxSwellHeightM: 0.5 } },
      weather: {
        hours: [],
        summary: { maxWindSpeedKmh: 13, maxWindGustKmh: 20, totalPrecipitationMm: 0 },
      },
      tide: { status: 'live', note: '', events: [{ kind: 'low', time: soon(3), heightM: -0.4 }] },
    });
    expect(text).toMatch(/0\.8 m/);
    expect(text).toMatch(/13 km\/h/);
    expect(text).toMatch(/Low tide/);
  });
});

/** The answer as said, with no model. */
async function answer(question: string, findings: unknown): Promise<string> {
  const context = {
    question,
    locale: 'en',
    plan: planWithRules(question),
    location: HARBOUR,
    assumedPlace: 'Malpe Fishing Harbour',
    placeIsNamed: true,
    history: [],
    findings,
  } as unknown as AgentContext;
  return (await composeAnswer(context, findings as AgentFindings)).text;
}

const REGIONS =
  'Which regions show high chlorophyll concentration and favourable sea surface temperature?';

describe('a satellite server that does not answer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new Error('timed out')), ms);
      return controller.signal;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (/marine/.test(url)) {
          return forecast({ sea_surface_temperature: every(28.4), wave_height: every(0.6) });
        }
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
        });
      }),
    );
  });

  it.each([REGIONS, 'Why has fish productivity declined in a particular coastal region?'])(
    'costs the plankton and nothing else, well inside the time the agent has: %s',
    async (question) => {
      const done = vi.fn();
      const run = oceanDataAgent.run({
        question,
        plan: planWithRules(question),
        location: HARBOUR,
        findings: {},
      } as unknown as AgentContext);
      void run.then(done);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(done).toHaveBeenCalled();
      const { findings, status } = await run;
      expect(status).toBe('degraded');
      expect(findings.ocean?.seaSurfaceTemperatureC).toBeCloseTo(28.4, 1);
      expect(findings.ocean?.chlorophyllMgM3).toBeNull();
      expect(findings.ocean?.chlorophyllUnread).toBe(true);
    },
  );

  it('is not blamed on clouds', async () => {
    vi.useRealTimers();
    const ocean = {
      location: HARBOUR,
      seaSurfaceTemperatureC: 28.4,
      chlorophyllMgM3: null,
      sstGradientCPerDeg: null,
      interpretation: '',
    };
    const unread = await answer(REGIONS, { ocean: { ...ocean, chlorophyllUnread: true } });
    expect(unread).toContain('28.4');
    expect(unread).toContain(talk('en', 'planktonUnread'));
    expect(unread).not.toMatch(/cloud/i);
    const hidden = await answer(REGIONS, { ocean });
    expect(hidden).toContain(talk('en', 'planktonNone'));
  });

  it('has one reason in the details too, for the place and for the waters around it', () => {
    const oceanSurvey = {
      center: HARBOUR,
      radiusKm: 100,
      generatedAt: new Date().toISOString(),
      points: [
        {
          point: HARBOUR,
          sstC: 28.4,
          currentKmh: null,
          currentDirectionDeg: null,
          waveHeightM: 0.8,
          chlorophyllMgM3: null,
        },
      ],
      chlorophyllUnread: true,
    };
    const ocean = {
      location: HARBOUR,
      seaSurfaceTemperatureC: 28.4,
      chlorophyllMgM3: null,
      sstGradientCPerDeg: null,
      interpretation: 'The sea surface temperature is 28.4 °C.',
      chlorophyllUnread: true,
    };
    const findings = { ocean, oceanSurvey } as unknown as AgentFindings;
    const context = {
      question: REGIONS,
      locale: 'en',
      plan: planWithRules(REGIONS),
      location: HARBOUR,
      findings,
    } as unknown as AgentContext;
    const brief = renderBrief(buildBrief(context, findings));
    expect(brief).toContain('could not be reached');
    expect(brief).toContain('28.4 °C');
    expect(brief).not.toMatch(/cloud/i);
  });

  it('is said in all ten languages', () => {
    const said = SUPPORTED_LOCALES.map(({ code }) => talk(code, 'planktonUnread'));
    expect(new Set(said).size).toBe(SUPPORTED_LOCALES.length);
  });
});

describe('the plankton at the harbour itself', () => {
  /** Its own waters: the tests above leave requests that are never answered. */
  const PLACE = { latitude: 15.5, longitude: 73.2 };
  /** Cells of 4 km: the close pictures say 1.7 at the harbour, the wide ones 4.6. */
  const cells = (url: string): Response => {
    const wide = !/\):2:\(/.test(decodeURIComponent(url));
    const rows = [-0.1, 0, 0.1, 0.45].flatMap((dLat) =>
      [-0.1, 0, 0.1].map((dLon) => [
        '2026-12-20T12:00:00Z',
        0,
        PLACE.latitude + dLat,
        PLACE.longitude + dLon,
        dLat > 0.2 ? 0.7 : wide ? 4.6 : 1.7,
      ]),
    );
    return json({
      table: { columnNames: ['time', 'altitude', 'latitude', 'longitude', 'chlor_a'], rows },
    });
  };
  const run = async (near: 'read' | 'unread') => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (!/griddap/.test(url)) {
          return Promise.resolve(
            forecast({ sea_surface_temperature: every(28.4), wave_height: every(0.6) }),
          );
        }
        const close = /\):2:\(/.test(decodeURIComponent(url));
        return close && near === 'unread'
          ? Promise.reject(new Error('refused'))
          : Promise.resolve(cells(url));
      }),
    );
    const { findings } = await oceanDataAgent.run({
      question: REGIONS,
      plan: planWithRules(REGIONS),
      location: PLACE,
      findings: {},
    } as unknown as AgentContext);
    const here = findings.oceanSurvey?.points.find(
      ({ point }) =>
        Math.hypot(point.latitude - PLACE.latitude, point.longitude - PLACE.longitude) < 0.005,
    );
    return { ocean: findings.ocean, here };
  };

  it('is the same figure in the survey and beside it', async () => {
    const { ocean, here } = await run('read');
    expect(ocean?.chlorophyllMgM3).toBe(1.7);
    expect(here?.chlorophyllMgM3).toBe(1.7);
  });

  it('comes from the wide pictures when only those arrived', async () => {
    const { ocean, here } = await run('unread');
    expect(ocean?.chlorophyllMgM3).not.toBeNull();
    expect(ocean?.chlorophyllUnread).toBeUndefined();
    expect(ocean?.chlorophyllFrom?.to).toBe('2026-12-20');
    expect(here?.chlorophyllMgM3).toBe(ocean?.chlorophyllMgM3);
  });
});

describe('what a model leaves out of the sea and its plankton', () => {
  const survey = (chlorophyll: number | null, more: object) => ({
    center: HARBOUR,
    radiusKm: 100,
    generatedAt: '2026-12-26T12:00:00Z',
    points: [
      {
        point: { latitude: 12.9, longitude: 74.7 },
        sstC: 29.5,
        currentKmh: null,
        currentDirectionDeg: null,
        waveHeightM: 0.8,
        chlorophyllMgM3: chlorophyll,
      },
    ],
    ...more,
  });
  const ocean = { location: HARBOUR, seaSurfaceTemperatureC: 28.4, interpretation: '' };
  const images = { from: '2026-12-11', to: '2026-12-23', images: 9 };

  it('says the temperature and the days of the pictures whatever the model wrote', async () => {
    model.says = 'The area 50 km to the S shows the most plankton, 2.76 mg/m³.';
    const text = await answer(REGIONS, {
      ocean: { ...ocean, chlorophyllMgM3: 1.43, chlorophyllFrom: images },
      oceanSurvey: survey(2.76, { chlorophyllFrom: images }),
    });
    expect(text).toContain('2.76');
    expect(text).toContain('28.4 °C');
    expect(text).toMatch(/11 Dec.*23 Dec/);
  });

  it('without a model, says the reading at the harbour once', async () => {
    const text = await answer(REGIONS, {
      ocean: {
        ...ocean,
        chlorophyllMgM3: 1.43,
        chlorophyllFrom: images,
        interpretation: 'Sea surface temperature averages 28.4 °C over the window.',
      },
      oceanSurvey: survey(2.76, { chlorophyllFrom: images }),
    });
    expect(text).toContain('2.76');
    expect(text.match(/28\.4 °C/g)).toHaveLength(1);
    expect(text.match(/1\.43/g)).toHaveLength(1);
  });

  it('still says that the kind of fish is not known, beside the list of areas', async () => {
    const asked =
      'Show me areas off the Karwar coast with high chlorophyll concentration and optimal sea surface temperature for mackerel today.';
    const text = await answer(asked, {
      ocean: { ...ocean, chlorophyllMgM3: 1.43, chlorophyllFrom: images },
      oceanSurvey: survey(2.76, { chlorophyllFrom: images }),
    });
    expect(text).toContain(talk('en', 'limitSpecies'));
    expect(text).toContain('2.76');
  });

  it('needs no model when the pictures could not be reached', async () => {
    model.says = 'I cannot tell you which regions show high chlorophyll.';
    const text = await answer(REGIONS, {
      ocean: { ...ocean, chlorophyllMgM3: null, chlorophyllUnread: true },
      oceanSurvey: survey(null, { chlorophyllUnread: true }),
    });
    expect(text).toContain('28.4 °C');
    expect(text).toContain(talk('en', 'planktonUnread'));
    expect(text).not.toContain(model.says);
  });
});

describe('a word for a time or for a place is not the name of a town', () => {
  it.each([
    'आजकल पास का मछली क्षेत्र कहाँ है?',
    'मेरी जगह के पास मौसम कैसा है?',
    'इस इलाके के पास लहरें कैसी हैं?',
    'उद्या जवळचे मासेमारी क्षेत्र कुठे आहे?',
    'या ठिकाणाजवळ लाटा कशा आहेत?',
    'আজকে কাছাকাছি মাছ ধরার এলাকা কোথায়?',
    'এই জায়গার কাছে ঢেউ কেমন?',
    'இன்று அருகில் உள்ள மீன்பிடி மண்டலம் எங்கே?',
    'இந்த இடத்திற்கு அருகில் அலை எப்படி?',
    'ఈరోజు దగ్గరలో ఉన్న చేపల జోన్ ఎక్కడ?',
    'ఈ ప్రాంతం దగ్గర అలలు ఎలా ఉన్నాయి?',
    'ഇന്ന് അടുത്ത് മീൻ കിട്ടുന്ന മേഖല എവിടെ?',
    'ഈ സ്ഥലത്തിന് അടുത്ത് തിര എങ്ങനെ?',
    'ಇಂದು ಹತ್ತಿರದ ಮೀನುಗಾರಿಕೆ ವಲಯ ಎಲ್ಲಿದೆ?',
    'ಇವತ್ತು ಹತ್ತಿರದ ಮೀನುಗಾರಿಕೆ ವಲಯ ಎಲ್ಲಿದೆ?',
    'ನಾಳೆ ಹತ್ತಿರದ ಮೀನುಗಾರಿಕೆ ವಲಯ ಎಲ್ಲಿದೆ?',
    'ಈ ಜಾಗದ ಹತ್ತಿರ ಅಲೆಗಳು ಹೇಗಿವೆ?',
    'આજે નજીકનો માછીમારી ઝોન ક્યાં છે?',
    'આ જગ્યા પાસે મોજાં કેવાં છે?',
    'ଆଜି ନିକଟରେ ମାଛ ଅଞ୍ଚଳ କେଉଁଠି?',
    'ଏହି ସ୍ଥାନ ପାଖରେ ଢେଉ କେମିତି?',
  ])('%s', (text) => {
    expect(mentionedPlace(text)).toBeNull();
  });

  it.each([
    ['अटलांटिसपुर के पास लहरें कैसी हैं?', 'अटलांटिसपुर'],
    ['ಅಟ್ಲಾಂಟಿಸ್ಪುರ ಹತ್ತಿರ ಅಲೆಗಳು ಹೇಗಿವೆ?', 'ಅಟ್ಲಾಂಟಿಸ್ಪುರ'],
    ['அட்லாண்டிஸ்பூர் அருகில் அலை எப்படி?', 'அட்லாண்டிஸ்பூர்'],
  ])('and a name nobody knows is still asked about: %s', (text, name) => {
    expect(mentionedPlace(text)).toBe(name);
  });
});
