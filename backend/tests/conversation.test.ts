import { SUPPORTED_LOCALES, type AgentFindings } from '@saagardrishti/shared';
import { describe, expect, it, vi } from 'vitest';

import type { AgentContext } from '../src/agents/types';

/** No model here: these are the fixed sentences, which must do on their own. */
vi.mock('../src/llm/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/llm/client')>()),
  isLlmEnabled: () => false,
}));

const { composeAnswer, detailsFor } = await import('../src/agents/responseAgent');
const { asksAboutFishingTrip } = await import('../src/llm/capabilities');
const { planWithRules } = await import('../src/llm/planner');
const { plainVerdict, talk } = await import('../src/llm/talkText');

const today = new Date().toISOString().slice(0, 10);
const here = { latitude: 12.87, longitude: 74.83 };
const LOCALES = SUPPORTED_LOCALES.map((locale) => locale.code);

const zone = (id: string, distanceKm: number, over: object = {}) => ({
  id,
  distanceKm,
  bearingDeg: 270,
  advisoryDate: today,
  geofenceWarning: null,
  nearestPoint: here,
  conditions: {
    level: 'low',
    officialWarning: null,
    maxWaveHeightM: 0.6,
    maxWindKmh: 14,
    windowLabel: 'today',
    warningsChecked: true,
  },
  ...over,
});

/** Invented figures: a calm day, two zones, a route to the first. */
const calm = (): AgentFindings =>
  ({
    risk: { level: 'low', score: 10, factors: [], advice: '', incomplete: false },
    marine: { hours: [], summary: { maxWaveHeightM: 0.6, maxSwellHeightM: 0.5 } },
    weather: {
      hours: [],
      summary: {
        maxWindSpeedKmh: 14,
        maxWindGustKmh: 22,
        totalPrecipitationMm: 0,
        minVisibilityM: 20_000,
      },
    },
    alerts: [],
    cyclones: [],
    alertFeed: { status: 'checked', checkedAt: new Date().toISOString() },
    bulletinsRead: false,
    pfz: [zone('z1', 13), zone('z2', 21)],
    pfzAvailability: { state: 'current', newestDate: today },
    zoneRanking: [
      { id: 'z1', rank: 1, recommended: true },
      { id: 'z2', rank: 2, recommended: false },
    ],
    community: {
      evidence: {
        status: 'available',
        participatingVessels: 6,
        activityReports: 2,
        window: { hours: 6 },
        byCategory: { GOOD_CATCH: 2 },
      },
      aroundPfz: [],
    },
    routeAssessment: {
      selectedId: 'r1',
      mode: 'outbound',
      speed: { kmh: 12, assumed: true },
      selection: { code: 'li_grid' },
      limitations: [],
      options: [
        {
          id: 'r1',
          destination: { type: 'fishing_zone', name: 'fishing zone 1', straightLineKm: 13 },
          strategy: 'shortest',
          status: 'no_route_alerts',
          reasons: [],
          limitations: [],
          warnings: [],
          worst: {},
          plan: { totalDistanceKm: 14, estimatedHours: 1.2 },
        },
      ],
    },
  }) as unknown as AgentFindings;

async function answer(question: string, findings = calm(), locale = 'en') {
  const trip = asksAboutFishingTrip(question);
  const context = {
    question,
    locale,
    location: here,
    assumedPlace: 'Mangalore, Karnataka',
    placeIsNamed: true,
    history: [],
    plan: {
      ...planWithRules(question),
      ...(trip ? { fishingTrip: trip } : {}),
      agents: ['weather_agent', 'gis_risk_agent', 'pfz_agent', 'route_agent', 'community_agent'],
    },
    findings,
  } as unknown as AgentContext;
  return composeAnswer(context, findings);
}
const ask = async (question: string, findings = calm(), locale = 'en'): Promise<string> =>
  (await answer(question, findings, locale)).text;
/** Without the closing safety note, which the app shows once by itself. */
const said = (text: string): string => text.replace(/\n\n⚠[^]*$/, '');
const words = (text: string): number => said(text).split(/\s+/).length;

const CAN_I_GO = 'Can I go fishing today in Mangalore port?';

/** Words from the workshop, not from the harbour. */
const JARGON =
  /hazard|\bscore\b|agent|\bAPI\b|JSON|NDMA CAP|bearing|non-mechanised|marginal|degraded|advisory geometry|Open-Meteo|[•{}]/i;
/** What nobody can promise. */
const PROMISE = /\bis safe\b|completely safe|no danger|guarantee|you will (reach|catch)/i;

describe('every kind of question', () => {
  const QUESTIONS = [
    CAN_I_GO,
    'Where can I find fish today?',
    'Is any cyclone coming?',
    'How is the weather tomorrow?',
    'Are the waves high?',
    'Are other fishermen near me?',
    'Any official warnings here?',
    'Is it safe to go fishing today?',
    'Why has the fish catch declined here?',
  ];

  it.each(QUESTIONS)('is answered shortly, in plain words: %s', async (question) => {
    const text = await ask(question);
    expect(words(text)).toBeLessThanOrEqual(105);
    expect(said(text)).not.toMatch(JARGON);
    expect(text).not.toMatch(PROMISE);
    expect(text.match(/⚠/g)).toHaveLength(1);
  });

  it.each(LOCALES.flatMap((locale) => QUESTIONS.map((question) => [locale, question] as const)))(
    'is whole in %s without a model: %s',
    async (locale, question) => {
      const { text, partlyEnglish } = await answer(question, calm(), locale);
      expect(text).not.toMatch(/\{\w+\}/);
      expect(partlyEnglish).toBeUndefined();
      if (locale !== 'en') {
        expect(said(text)).not.toMatch(/\b(the|waves|wind|fishing|is|and|I)\b/);
      }
    },
  );
});

describe('"can I go fishing today?"', () => {
  it('opens with the answer, then the sea, the zone and the way', async () => {
    const findings = calm();
    findings.bulletinsRead = true;
    const text = await ask(CAN_I_GO, findings);
    expect(text).toMatch(/^Yes, you can plan to go\.\n/);
    expect(text).toMatch(/fairly calm near Mangalore today/);
    expect(text).toMatch(/No cyclone is reported/);
    expect(text).toMatch(/zone 1 first\. It is the nearest, about 13 km to the west/);
    expect(text).toMatch(/about 14 km by sea/);
  });

  it('says once that the bulletin could not be read', async () => {
    const text = said(await ask(CAN_I_GO));
    expect(text).toMatch(/^You can plan to go, but check with your harbour first\./);
    expect(text.match(/bulletin/g)).toHaveLength(1);
  });

  it.each(LOCALES)('gives the yes from fixed text in %s', async (locale) => {
    expect((await ask(CAN_I_GO, calm(), locale)).startsWith(talk(locale, 'yesAsk'))).toBe(true);
  });

  it('says yes only when everything was read and nothing is in force', async () => {
    const without: Array<(findings: AgentFindings) => void> = [
      (f) => delete f.cyclones,
      (f) => (f.alertFeed = { status: 'stale', checkedAt: null } as never),
      (f) => delete f.marine,
      (f) => (f.risk!.incomplete = true),
      (f) =>
        Object.assign(f.risk!, {
          level: 'moderate',
          factors: [{ id: 'visibility', level: 'moderate', label: 'Visibility', observed: '3 km' }],
        }),
      (f) =>
        (f.alerts = [
          { headline: 'Squall', issuedBy: 'X', severity: 'minor', areas: ['Y'] },
        ] as never),
      (f) => (f.weather!.hours = [{ time: new Date().toISOString(), weatherCode: 95 }] as never),
    ];
    for (const change of without) {
      const findings = calm();
      change(findings);
      expect(await ask(CAN_I_GO, findings)).not.toMatch(/Yes|You can plan|looks good/);
    }
  });

  it('says "but be careful" when only wind or waves speak against it', async () => {
    const findings = calm();
    findings.risk!.level = 'moderate';
    findings.risk!.factors = [
      { id: 'wind_speed', level: 'moderate', label: 'Wind speed', observed: '36 km/h peak' },
    ] as never;
    expect(await ask(CAN_I_GO, findings)).toMatch(/^You can plan to go, but be careful\./);
    expect(await ask('Is it safe to go fishing today?', findings)).toMatch(/^Be careful\./);
  });

  it('never answers "is it safe" with yes', async () => {
    const text = await ask('Is it safe to go fishing today?');
    expect(text).not.toMatch(/Yes|is safe|You can plan/);
  });

  it.each(['high', 'severe'] as const)('names no zone and no way when it is %s', async (level) => {
    const findings = calm();
    findings.risk!.level = level;
    const text = await ask(CAN_I_GO, findings);
    expect(text.startsWith(plainVerdict('en', level, true))).toBe(true);
    expect(text).not.toMatch(/zone|route|by sea/i);
  });

  it.each(LOCALES)('puts an active severe warning first in %s', async (locale) => {
    const findings = calm();
    findings.risk!.level = 'high';
    findings.alerts = [
      {
        headline: 'High wave alert',
        description: 'Fishermen are advised not to venture into the sea',
        issuedBy: 'INCOIS',
        severity: 'severe',
        areas: ['Karnataka'],
      },
    ] as never;
    const text = await ask(CAN_I_GO, findings, locale);
    expect(text.startsWith(talk(locale, 'prohibited', { when: talk(locale, 'whenToday') }))).toBe(
      true,
    );
    expect(text).toContain('High wave alert');
    expect(text).not.toContain('13 km');
  });
});

describe('what was not read', () => {
  it.each(LOCALES)('is never worded as "none" in %s', async (locale) => {
    const findings = calm();
    findings.alertFeed = { status: 'unavailable', checkedAt: null } as never;
    delete findings.alerts;
    delete findings.cyclones;
    const warnings = await ask('Any official warnings here?', findings, locale);
    expect(warnings).not.toContain(talk(locale, 'noWarnings'));
    const cyclone = await ask('Is any cyclone coming?', findings, locale);
    expect(cyclone).toContain(talk(locale, 'cycloneUnread'));
  });

  it('keeps an unread zone list apart from an empty one', async () => {
    const findings = calm();
    findings.pfz = [];
    findings.pfzAvailability = { state: 'unavailable', newestDate: null } as never;
    const text = await ask('Where can I find fish today?', findings);
    expect(text).toMatch(/could not be read from INCOIS.*does not mean there are none/);
    expect(text).not.toMatch(/on your map/);
  });
});

describe('fishing zones', () => {
  it('names no zone whose date has passed, and marks nothing', async () => {
    const findings = calm();
    findings.pfz = [zone('z1', 13, { advisoryDate: '2020-01-01' })] as never;
    const text = await ask('Where can I find fish today?', findings);
    expect(text).not.toMatch(/13 km|on your map/);
  });

  it('does not suggest one that is rough, restricted or was not checked', async () => {
    for (const change of [
      { conditions: { ...zone('x', 1).conditions, level: 'high', maxWaveHeightM: 3 } },
      { conditions: undefined },
      { geofenceWarning: 'Restricted' },
    ]) {
      const findings = calm();
      for (const entry of findings.pfz!) Object.assign(entry, change);
      const text = await ask(CAN_I_GO, findings);
      expect(text).toContain(talk('en', 'zonesNoPick'));
      expect(text).not.toContain('13 km');
    }
  });
});

describe('only what was asked', () => {
  it('a cyclone question brings no zones, boats or routes', async () => {
    const text = await ask('Is any cyclone coming?');
    expect(text).toMatch(/No cyclone is reported near Mangalore/);
    expect(text).not.toMatch(/zone|boat|by sea|waves/i);
  });

  it('a weather question brings no zones', async () => {
    expect(await ask('How is the weather tomorrow?')).not.toMatch(/zone|boat/i);
  });

  it('counts boats of this app only, and never reads silence as an empty sea', async () => {
    expect(await ask('Are other fishermen near me?')).toMatch(
      /right now: 6\. Only boats using SaagarDrishti are counted/,
    );
    const findings = calm();
    findings.community!.evidence = {
      ...findings.community!.evidence,
      status: 'none',
      participatingVessels: 0,
      activityReports: 0,
    } as never;
    expect(await ask('Are other fishermen near me?', findings)).toMatch(
      /does not mean the sea is empty/,
    );
  });

  it('leaves the full evidence to the details', async () => {
    const { brief } = await answer(CAN_I_GO);
    const { sections } = detailsFor(brief!);
    expect(JSON.stringify(sections)).toMatch(/0\.6 m/);
    expect(sections.length).toBeGreaterThan(2);
  });
});

describe('the question that was really asked', () => {
  it('"why fewer fish" opens with the signs, names no cause, and shows where fish may be', async () => {
    const findings = calm();
    findings.ocean = { seaSurfaceTemperatureC: 28.4, chlorophyllMgM3: null } as never;
    Object.assign(findings.ocean!, { interpretation: '', sstGradientCPerDeg: null });
    const text = await ask('Why has the fish catch declined here?', findings);
    expect(text).toMatch(/28\.4 °C.*I can't say why the catch changed.*zone 1/);
    expect(text).not.toMatch(/because/i);
  });

  it('"which route has less risk" compares the routes', async () => {
    const text = await ask('Which route has less risk?');
    expect(text).toMatch(/about 14 km by sea/);
    expect(text).not.toMatch(/^You can plan|No cyclone/);
  });

  it('the 12 mile line is told as a distance, not as a line to keep inside', async () => {
    const findings = calm();
    findings.geofence = {
      location: here,
      requiresAttention: false,
      checks: [
        {
          zone: { kind: 'territorial_waters', name: 'x', authority: 'Derived by SaagarDrishti' },
          inside: true,
          distanceToBoundaryKm: 4,
          warning: 'x',
        },
      ],
    } as never;
    const text = await ask('Am I near any maritime boundary?', findings);
    expect(text).toMatch(/about 4 km from the 12 nautical mile line.*approximate/);
    expect(text).not.toMatch(/stay well inside/);
  });
});

describe('what counts as a fishing trip', () => {
  it.each([
    ['i can go fishing today in manglore port ?', 'go'],
    ['Should I go tomorrow?', 'go'],
    ['Ivattu fishing ge hogbahuda?', 'go'],
    ['Mangalore alli meen hidiyoke hogbahuda?', 'go'],
    ['Aaj machhli pakadne ja sakta hoon?', 'go'],
    ['Innikki meen pidikka pogalama?', 'go'],
    ['ನಾನು ಇಂದು ಮೀನು ಹಿಡಿಯಲು ಹೋಗಬಹುದಾ?', 'go'],
    ['Is it safe to go fishing tomorrow?', 'safe'],
    ['Can I continue fishing here?', 'safe'],
    ['How high are the waves?', null],
  ])('%s', (question, expected) => {
    expect(asksAboutFishingTrip(question)).toBe(expected);
    if (expected) {
      expect(planWithRules(question).capabilities).toContain('CHECK_FISHING_CONDITIONS');
    }
  });

  it('is not what "can I go home" means', () => {
    expect(planWithRules('Can I go home now?').capabilities).toEqual(['RETURN_TO_SHORE']);
  });
});

// The Chennai answer of 2026-12-19, rebuilt: the harbour's own forecast unread,
// three zones far out with their waves and wind read.
describe('a far trip with the harbour forecast unread', () => {
  const far = (): AgentFindings => {
    const base = calm() as unknown as Record<string, unknown>;
    return {
      ...base,
      risk: { level: 'unknown', score: 0, factors: [], advice: '', incomplete: true },
      marine: undefined,
      weather: undefined,
      routeAssessment: undefined,
      pfz: [
        zone('z1', 102, { bearingDeg: 52 }),
        zone('z2', 111, { bearingDeg: 41 }),
        zone('z3', 113, {
          bearingDeg: 87,
          conditions: { ...zone('x', 0).conditions, warningsChecked: false },
        }),
      ],
      zoneRanking: [
        { id: 'z1', rank: 1, recommended: true, nearest: true, check: 'full' },
        { id: 'z2', rank: 2, recommended: false, check: 'full' },
        { id: 'z3', rank: 3, recommended: false, check: 'partial' },
      ],
    } as unknown as AgentFindings;
  };

  it('does not say "I can\'t say" as if nothing at all was read', async () => {
    const text = said(await ask(CAN_I_GO, far()));
    expect(text).not.toMatch(/I couldn't read the forecast, so I can't say/);
    expect(text).toMatch(
      /can't give you a go-ahead, but I did read the sea out at the fishing zones/,
    );
    // Said once, not again as a separate sea line.
    expect(text.match(/couldn't read the sea forecast/g)).toHaveLength(1);
  });

  it('names the nearest zone as the nearest, and gives the whole trip time', async () => {
    const text = said(await ask(CAN_I_GO, far()));
    expect(text).toMatch(/zone 1 first\. It is the nearest, about 102 km/);
    expect(text).toMatch(
      /about 6\.8 hours each way at 15 km\/h, so around 14 hours there and back/,
    );
    expect(text).toMatch(/boat's usual speed/);
    expect(text).not.toMatch(/quiet|busy|crowd/i);
  });

  it('uses the boat speed it was given, and stops asking for it', async () => {
    const findings = far();
    const context = {
      question: CAN_I_GO,
      locale: 'en',
      location: here,
      assumedPlace: 'Mangalore, Karnataka',
      placeIsNamed: true,
      history: [],
      client: { speedKmh: 20 },
      plan: {
        ...planWithRules(CAN_I_GO),
        fishingTrip: 'go',
        agents: ['pfz_agent', 'gis_risk_agent'],
      },
      findings,
    } as unknown as AgentContext;
    const { text } = await composeAnswer(context, findings);
    expect(text).toMatch(/at 20 km\/h, so around 10 hours/);
    expect(text).not.toMatch(/usual speed/);
  });

  it('says the hours once when a route to the zone is drawn, from the sea distance', async () => {
    const findings = {
      ...far(),
      routeAssessment: {
        selectedId: 'r1',
        mode: 'outbound',
        speed: { kmh: 15, assumed: true },
        selection: { code: 'li_grid' },
        limitations: [],
        options: [
          {
            id: 'r1',
            destination: { type: 'fishing_zone', name: 'fishing zone 1', straightLineKm: 102 },
            strategy: 'shortest',
            status: 'no_route_alerts',
            reasons: [],
            limitations: [],
            warnings: [],
            worst: {},
            plan: { totalDistanceKm: 120, estimatedHours: 8 },
          },
        ],
      },
    } as unknown as AgentFindings;
    const text = said(await ask(CAN_I_GO, findings));
    expect(text).not.toMatch(/The way there is about/);
    expect(text.match(/hours each way/g)).toHaveLength(1);
    // 120 km by sea at 15 km/h: 8 hours out, 16 there and back.
    expect(text).toMatch(
      /about 8\.0 hours each way at 15 km\/h, so around 16 hours there and back/,
    );
  });

  it('says a partly checked zone had its waves read, not that it is unknown', async () => {
    const text = said(await ask('Show me the fishing zones near Mangalore', far()));
    expect(text).not.toMatch(/couldn't fully check zone 3/);
    for (const locale of LOCALES) {
      expect(talk(locale, 'zonePartial', { n: 3 })).toMatch(/3/);
      expect(talk(locale, 'roundTrip', { h: 7.5, r: 15, s: 15 })).toMatch(/15/);
    }
  });
});
