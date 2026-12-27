import { SUPPORTED_LOCALES, type AgentFindings } from '@saagardrishti/shared';
import { describe, expect, it, vi } from 'vitest';

import type { AgentContext } from '../src/agents/types';

/** No model here: these are the fixed sentences, which must do on their own. */
vi.mock('../src/llm/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/llm/client')>()),
  isLlmEnabled: () => false,
}));

const { composeAnswer, describeRisk, detailsFor } = await import('../src/agents/responseAgent');
const { calmButForBulletin, officialPagesFor } = await import('../src/agents/conversation');
const { asksAboutFishingTrip, asksAboutPortWarnings } = await import('../src/llm/capabilities');
const { planWithRules } = await import('../src/llm/planner');
const { tripFrom } = await import('../src/services/tripAssessment');
const { checkGrounding } = await import('../src/llm/grounding');
const { talk } = await import('../src/llm/talkText');
const { assessRisk } = await import('../src/services/riskService');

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
      { id: 'z1', rank: 1, recommended: true, nearest: true, check: 'full' },
      { id: 'z2', rank: 2, recommended: false, check: 'full' },
    ],
    community: {
      evidence: {
        status: 'available',
        participatingVessels: 6,
        activityReports: 2,
        window: { hours: 6 },
        byCategory: { GOOD_CATCH: 2 },
      },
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
          destination: {
            type: 'fishing_zone',
            id: 'z1',
            name: 'fishing zone 1',
            straightLineKm: 13,
          },
          strategy: 'shortest',
          status: 'candidate_for_comparison',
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
const GO_WHERE = `${CAN_I_GO} Show me the closest fishing zone.`;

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
  it('opens with the answer, then the sea, then where only when asked', async () => {
    const findings = calm();
    findings.bulletinsRead = true;
    const text = await ask(CAN_I_GO, findings);
    expect(text).toMatch(/^Yes, you can plan to go\.\n/);
    expect(text).toMatch(/fairly calm near Mangalore today/);
    expect(text).toContain(talk('en', 'noWarnings'));
    expect(text).not.toMatch(/fishing spot|zone/);
    expect(words(text)).toBeLessThanOrEqual(35);
    const where = await ask(GO_WHERE, findings);
    expect(where).toMatch(
      /closest fishing spot is zone 1, about 14 km by sea, around 1 hour 12 minutes each way/,
    );
    // Where, how far and how long are one sentence, said once.
    expect(where.match(/by sea/g)).toHaveLength(1);
  });

  it('on a calm day sends the fisherman to the harbour for the warnings, once', async () => {
    const text = said(await ask(CAN_I_GO));
    expect(text).not.toMatch(/you can plan to go|couldn't|can't|looks good/i);
    expect(text).toContain(talk('en', 'noBigAlert'));
    expect(text).toContain(talk('en', 'askWarnings'));
    expect(text.match(/official warnings/g)).toHaveLength(1);
  });

  it.each(LOCALES)('gives the yes, and withholds it, from fixed text in %s', async (locale) => {
    const read = calm();
    read.bulletinsRead = true;
    expect((await ask(CAN_I_GO, read, locale)).startsWith(talk(locale, 'yes'))).toBe(true);
    const unread = await ask(CAN_I_GO, calm(), locale);
    expect(unread).not.toContain(talk(locale, 'yes'));
    expect(unread).toContain(talk(locale, 'askWarnings'));
    expect(unread).not.toContain(talk(locale, 'noWarnings'));
  });

  it.each([
    ['the warnings list', (f: AgentFindings) => (f.alertFeed = { status: 'stale' } as never)],
    ['the storm list', (f: AgentFindings) => delete f.cyclones],
    ['the waves', (f: AgentFindings) => delete f.marine],
    ['the wind', (f: AgentFindings) => delete f.weather],
  ])('names no cyclone or tsunami as absent with %s unread', async (_what, change) => {
    for (const question of [CAN_I_GO, 'Is it safe tomorrow morning?', "Why can't I go fishing?"]) {
      const findings = calm();
      change(findings);
      expect(await ask(question, findings)).not.toContain(talk('en', 'noBigAlert'));
    }
  });

  it.each(LOCALES)(
    'tells of low waves and wind without gusts, and never as calm (%s)',
    async (l) => {
      const findings = calm();
      findings.weather!.summary.maxWindGustKmh = null;
      findings.risk!.incomplete = true;
      for (const question of [CAN_I_GO, "Why can't I go fishing?"]) {
        const text = said(await ask(question, findings, l));
        expect(text).not.toContain(talk(l, 'notYet'));
        expect(text).not.toContain(talk(l, 'yes'));
        expect(text).toContain(talk(l, 'gustUnread'));
        expect(text).toContain(talk(l, 'askWarnings'));
        expect(text).toContain(talk(l, 'noBigAlert'));
        if (l === 'en') expect(text).not.toMatch(/calm|looks good/i);
      }
      // Any wind worth care, and it is as careful as before.
      findings.weather!.summary.maxWindSpeedKmh = 32;
      expect(await ask(CAN_I_GO, findings, l)).not.toContain(talk(l, 'noBigAlert'));
    },
  );

  it('words the label as the answer is worded: calm but for the bulletin', () => {
    expect(calmButForBulletin(calm())).toBe(true);
    const noGusts = calm();
    noGusts.weather!.summary.maxWindGustKmh = null;
    noGusts.risk!.incomplete = true;
    expect(calmButForBulletin(noGusts)).toBe(true);
    const spoiled: Array<(findings: AgentFindings) => void> = [
      (f) => (f.bulletinsRead = true),
      (f) => (f.alertFeed = { status: 'stale' } as never),
      (f) => delete f.cyclones,
      (f) => delete f.marine,
      (f) => delete f.weather,
      (f) => (f.risk!.level = 'moderate'),
      (f) => (f.weather!.hours = [{ time: new Date().toISOString(), weatherCode: 95 }] as never),
      (f) =>
        (f.alerts = [
          { headline: 'Squall', issuedBy: 'X', severity: 'minor', areas: ['Y'] },
        ] as never),
    ];
    for (const spoil of spoiled) {
      const findings = calm();
      spoil(findings);
      expect(calmButForBulletin(findings), spoil.toString()).toBe(false);
    }
  });

  it.each(LOCALES)('says when the gusts were read, if that was a while ago (%s)', async (l) => {
    const findings = calm();
    findings.weather!.gustsReadAt = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const text = await ask(CAN_I_GO, findings, l);
    const [before] = talk(l, 'gustsReadAt').split('{t}') as [string];
    expect(text.split(before)).toHaveLength(2);
    expect(await ask(CAN_I_GO, calm(), l)).not.toContain(before);
  });

  it('names no cyclone or tsunami as absent with a warning in force', async () => {
    const findings = calm();
    findings.alerts = [
      { headline: 'Tsunami', issuedBy: 'X', severity: 'severe', areas: ['Y'] },
    ] as never;
    expect(await ask(CAN_I_GO, findings)).not.toContain(talk('en', 'noBigAlert'));
  });

  it('says yes only when everything was read and nothing is in force', async () => {
    const without: Array<(findings: AgentFindings) => void> = [
      (f) => (f.bulletinsRead = false),
      (f) => delete f.cyclones,
      (f) => (f.routeAssessment!.options[0]!.status = 'insufficient_evidence'),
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
      findings.bulletinsRead = true;
      change(findings);
      expect(await ask(CAN_I_GO, findings)).not.toMatch(/Yes|You can plan|looks good/);
    }
  });

  it('says "but be careful" when only wind or waves speak against it', async () => {
    const findings = calm();
    findings.bulletinsRead = true;
    findings.risk!.level = 'moderate';
    findings.risk!.factors = [
      { id: 'wind_speed', level: 'moderate', label: 'Wind speed', observed: '36 km/h peak' },
    ] as never;
    expect(await ask(CAN_I_GO, findings)).toMatch(/^You can plan to go, but be careful\./);
    expect(await ask('Is it safe to go fishing today?', findings)).toMatch(/^Take extra care/);
    // With the bulletin unread nobody is told that they can go, and that comes first.
    findings.bulletinsRead = false;
    const unread = await ask(CAN_I_GO, findings);
    expect(unread).toMatch(/^I can't recommend going out yet\.\n\nTake extra care today/);
  });

  it('never answers "is it safe" with yes', async () => {
    const text = await ask('Is it safe to go fishing today?');
    expect(text).not.toMatch(/Yes|is safe|You can plan/);
  });

  it.each(['high', 'severe'] as const)('names no zone and no way when it is %s', async (level) => {
    const findings = calm();
    findings.risk!.level = level;
    const text = await ask(CAN_I_GO, findings);
    expect(text.startsWith(talk('en', level === 'high' ? 'bad' : 'danger'))).toBe(true);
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

  it('names every state of a warning, or counts them, and never the last one only', async () => {
    const findings = calm();
    findings.risk!.level = 'high';
    const wave = {
      headline: 'High wave alert',
      description: 'Fishermen are advised not to venture into the sea',
      issuedBy: 'INCOIS',
      severity: 'severe',
    };
    findings.alerts = [{ ...wave, areas: ['Gujarat', 'Maharashtra', 'Goa'] }] as never;
    expect(await ask(CAN_I_GO, findings)).toContain('(Gujarat, Maharashtra +1)');
    // The same words sent once for each state.
    findings.alerts = [
      { ...wave, areas: ['Gujarat'] },
      { ...wave, areas: ['Maharashtra'] },
    ] as never;
    const text = await ask(CAN_I_GO, findings);
    expect(text).toContain('(Gujarat, Maharashtra)');
    expect(text.split('High wave alert')).toHaveLength(2);
  });
});

describe('a sea that was only partly read', () => {
  const IS_IT_SAFE = 'Is it safe tomorrow morning?';
  /** The low waves (or wind) that were read, rated by the real rule: "low", and incomplete. */
  const unread = (...parts: Array<'waves' | 'wind'>): AgentFindings => {
    const findings = calm();
    if (parts.includes('waves')) delete findings.marine;
    if (parts.length === 2) {
      // Only how far one can see was read, which is enough for a "low" of its own.
      Object.assign(findings.weather!.summary, { maxWindSpeedKmh: null, maxWindGustKmh: null });
    } else if (parts.includes('wind')) delete findings.weather;
    findings.risk = assessRisk(findings);
    expect(findings.risk).toMatchObject({ level: 'low', incomplete: true });
    return findings;
  };
  const CASES: Array<[string, AgentFindings]> = [
    ['the wind', unread('wind')],
    ['the waves', unread('waves')],
    ['the waves and the wind', unread('waves', 'wind')],
  ];
  const ANSWERS = CASES.flatMap(([what, findings]) =>
    LOCALES.map((locale) => ({ what, findings, locale })),
  );

  it.each(ANSWERS)(
    'is never called calm, good or safe without $what ($locale)',
    async ({ findings, locale }) => {
      const text = said(await ask(IS_IT_SAFE, findings, locale));
      // The decision and what to do come first.
      expect(text.startsWith(`${talk(locale, 'notYet')} ${talk(locale, 'askFirst')}`)).toBe(true);
      for (const key of ['good', 'yes', 'goCarefully', 'unchecked', 'whyCalm'] as const) {
        expect(text).not.toContain(talk(locale, key));
      }
      // Nor in any other words: the check a model's reply has to pass.
      const claims = checkGrounding(text, '').problems.filter((one) => /calm|safe/.test(one));
      expect(claims).toEqual([]);
    },
  );

  it.each(CASES)('says what was missing, after the decision (%s)', async (what, findings) => {
    const text = await ask(IS_IT_SAFE, findings);
    const reason = what.includes('and')
      ? "I couldn't read the sea forecast near Mangalore"
      : 'I could read only part of the sea forecast near Mangalore';
    expect(text.indexOf(reason)).toBeGreaterThan(text.indexOf(talk('en', 'askFirst')));
  });

  it.each(LOCALES)('is called calm when only the warnings were not read (%s)', async (locale) => {
    const findings = calm();
    findings.alertFeed = { status: 'stale', checkedAt: null } as never;
    findings.risk = assessRisk(findings);
    const text = await ask(IS_IT_SAFE, findings, locale);
    expect(text.startsWith(talk(locale, 'unchecked'))).toBe(true);
    expect(text).not.toContain(talk(locale, 'good'));
  });

  it('is not called calm in Details either', async () => {
    for (const [, findings] of CASES) {
      expect(describeRisk(findings)).toMatch(/^I can't recommend going out yet\./);
    }
    const warnings = { ...calm(), alertFeed: { status: 'stale', checkedAt: null } };
    expect(describeRisk(warnings as unknown as AgentFindings)).toMatch(/^The forecast looks calm/);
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
    expect(text).toMatch(/can't read the fishing zones right now.*may still be some/);
    expect(text).not.toMatch(/on your map/);
  });
});

describe('a warning list asked about by name', () => {
  const BOTH = 'Can I go fishing tomorrow? Are there any cyclone or port warnings?';
  const backup = (): AgentFindings => ({ ...calm(), cycloneSource: 'gdacs-cyclone' });

  it.each(LOCALES)('gets its own answer when it was not read, in %s', async (locale) => {
    const text = await ask(BOTH, { ...backup(), portWarningsRead: false }, locale);
    // The bulletin and both official lists are named, in one sentence, once, as
    // the reason the trip is not recommended.
    const reason = talk(locale, 'gapAllOfficial');
    expect(text.split(reason)).toHaveLength(2);
    if (locale !== 'en') expect(reason).not.toBe(talk('en', 'gapAllOfficial'));
    expect(text).not.toContain(talk(locale, 'portUnread'));
    // Asked alone, each list is still answered by its own name.
    const port = await ask(
      'Any port warnings for tomorrow?',
      { ...backup(), portWarningsRead: false },
      locale,
    );
    expect(port).toContain(talk(locale, 'portUnread'));
    const cyclone = await ask('Is any cyclone coming?', backup(), locale);
    // No storm is showing, and that is not the official list's word.
    expect(cyclone).toContain(
      talk(locale, 'cycloneBackupNone', { where: 'WHERE' }).split('WHERE')[1]!.trim(),
    );
    expect(cyclone).not.toContain(talk(locale, 'noWarnings'));
    expect(text).toContain(talk(locale, 'cycloneBackupNoneShort'));
    expect(text).not.toContain(talk(locale, 'cycloneUnread'));
  });

  it('keeps every list apart, and turns none of them into an all-clear', async () => {
    const text = said(await ask(BOTH, { ...backup(), portWarningsRead: false }));
    expect(text).toContain(talk('en', 'gapAllOfficial'));
    expect(text).toContain(talk('en', 'noWarningsShort'));
    expect(text).not.toMatch(/No cyclone is reported|you can plan|all clear|lightning/i);
  });

  it('says that the position of a storm comes from a backup', async () => {
    const findings = backup();
    findings.cyclones = [
      { id: 'c', name: 'TEST', nearestDistanceKm: 400, observed: [], forecast: [] },
    ] as never;
    const text = await ask('Is there a cyclone near here?', findings);
    expect(text).toContain('A cyclone is active');
    expect(text).toContain(talk('en', 'cycloneBackupFrom'));
    expect(text).not.toContain('shows no cyclone');
  });

  it('says "none" of the official lists only when they were read', async () => {
    const findings = { ...calm(), bulletinsRead: true, cycloneSource: 'imd-cyclone' as const };
    const read = await ask(BOTH, { ...findings, portWarningsRead: true });
    expect(read).toContain(talk('en', 'portNone'));
    expect(read).toContain(talk('en', 'noWarnings'));
    expect(read).not.toMatch(/GDACS|couldn't/);
    const port = { kind: 'port', warning: 'Signal No. 3', area: 'Mangalore', issuedBy: 'IMD' };
    const warned = await ask(BOTH, {
      ...findings,
      portWarningsRead: true,
      bulletins: [port] as never,
    });
    expect(warned).toContain('Signal No. 3');
    expect(warned).not.toContain(talk('en', 'portNone'));
  });

  it('never lets an open-sea bulletin answer for the coast', async () => {
    const findings = calm();
    findings.highSeas = { stormWarning: null, area: null } as never;
    findings.portWarningsRead = false;
    const text = await ask('Any high seas or port warnings?', findings);
    expect(text).toContain(talk('en', 'openSeaNone'));
    expect(text).toContain('does not cover the coast');
    expect(text).toContain(talk('en', 'portUnread'));
    expect(text).toContain(talk('en', 'bulletin'));
    delete findings.highSeas;
    expect(await ask('Any high seas warnings?', findings)).toContain(talk('en', 'openSeaUnread'));
  });

  it('does not bring up ports or the open sea unasked', async () => {
    const findings = backup();
    for (const question of [
      'Can I go fishing tomorrow from Chennai Port? Any cyclone?',
      'How are the waves near Cochin Port?',
      'Any official warnings here?',
    ]) {
      expect(await ask(question, findings)).not.toMatch(/port warnings|open-sea/);
    }
  });

  it.each([
    ['hi', 'बंदरगाह की कोई चेतावनी है?'],
    ['kn', 'ಬಂದರು ಎಚ್ಚರಿಕೆ ಇದೆಯೇ?'],
    ['ta', 'துறைமுக எச்சரிக்கை உள்ளதா?'],
    ['ml', 'തുറമുഖ മുന്നറിയിപ്പ് ഉണ്ടോ?'],
    ['te', 'ఓడరేవు హెచ్చరిక ఉందా?'],
    ['bn', 'বন্দরে কোনো সতর্কতা আছে?'],
  ])('understands it in %s', async (locale, question) => {
    expect(asksAboutPortWarnings(question)).toBe(true);
    expect(await ask(question, calm(), locale)).toContain(talk(locale, 'portUnread'));
  });

  it('gives the official page for each, and only for what was not read', () => {
    const pages = (question: string, findings: AgentFindings) =>
      officialPagesFor({ plan: planWithRules(question), question }, findings);
    expect(pages(BOTH, backup())).toEqual(['cyclones', 'portWarnings']);
    expect(
      pages(BOTH, { ...calm(), cycloneSource: 'imd-cyclone', portWarningsRead: true }),
    ).toEqual([]);
    expect(pages('Where can I find fish?', backup())).toEqual([]);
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
      const text = await ask(GO_WHERE, findings);
      expect(text).toContain(talk('en', 'spotsNoPick'));
      expect(text).not.toContain('13 km');
    }
  });
});

describe('whether to go comes before where', () => {
  const MIXED =
    'Can I go fishing today from Mangalore? Show me the closest fishing zone and route.';
  /** The sentences of `keys`, in the order they were said. */
  const order = (text: string, ...parts: string[]) => parts.map((part) => text.indexOf(part));

  it.each(LOCALES)('in %s', async (locale) => {
    const findings = calm();
    const text = await ask(MIXED, findings, locale);
    // The alerts, then the zone, then the harbour to ask.
    const gap = talk(locale, 'noBigAlert');
    const [bulletin = -1, distance = -1, act = -1] = order(
      text,
      gap,
      '14 km',
      talk(locale, 'askWarnings'),
    );
    expect(bulletin).toBeGreaterThan(0);
    expect(distance).toBeGreaterThan(bulletin);
    expect(act).toBeGreaterThan(distance);
    // Nothing unread is worded as a go-ahead, and the gap is said once.
    expect(text).not.toContain(talk(locale, 'yes'));
    expect(text).not.toContain(talk(locale, 'bulletin'));
    expect(text.split(gap)).toHaveLength(2);
    // Short: the standing safety note aside.
    if (locale === 'en') expect(text.split('⚠')[0]?.split(/\s+/).length).toBeLessThan(80);
  });

  it('sends nobody out who is told to stay ashore', async () => {
    const findings = calm();
    findings.risk = { ...findings.risk!, level: 'severe' };
    const text = await ask(MIXED, findings, 'en');
    expect(text).toMatch(/^Do not go/);
    expect(text).not.toMatch(/by sea|fishing spot/);
  });
});

describe('with no forecast at all', () => {
  it.each(LOCALES)('says so once and suggests nothing, in %s', async (locale) => {
    const findings = calm();
    findings.risk = { ...findings.risk!, level: 'unknown', incomplete: true };
    delete findings.marine;
    delete findings.weather;
    for (const entry of findings.pfz!) Object.assign(entry, { conditions: undefined });
    const text = await ask(GO_WHERE, findings, locale);
    expect(text).toContain(talk(locale, 'unknown'));
    expect(text).toContain(talk(locale, 'spotsNoPick'));
    expect(text).not.toContain(talk(locale, 'yes'));
    expect(text).not.toContain('13 km');
    if (locale === 'en') expect(text.match(/couldn't read the (sea )?forecast/g)).toHaveLength(1);
  });
});

describe('lightning', () => {
  it.each(LOCALES)('is a forecast, never a sighting, in %s', async (locale) => {
    const text = await ask('Is there any lightning near me?', calm(), locale);
    expect(text).toContain(talk(locale, 'lightningNotLive'));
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

  it('says how far the nearest is, and leaves the hours to the card', async () => {
    const text = said(await ask(GO_WHERE, far()));
    expect(text).toMatch(/3 fishing spots, but the nearest is 102 km away\./);
    expect(text).not.toMatch(/quiet|busy|crowd/i);
  });

  const routed = (): AgentFindings =>
    ({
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
            destination: {
              type: 'fishing_zone',
              id: 'z1',
              name: 'fishing zone 1',
              straightLineKm: 102,
            },
            strategy: 'shortest',
            status: 'candidate_for_comparison',
            reasons: [],
            limitations: [],
            warnings: [],
            worst: {},
            plan: { totalDistanceKm: 120, estimatedHours: 8 },
          },
        ],
      },
    }) as unknown as AgentFindings;

  it('gives no hours and no fuel from a distance in a straight line', async () => {
    const text = said(await ask('Show me the fishing zones near Mangalore', far()));
    expect(text).toMatch(/zone 1, about 102 km/);
    expect(text).not.toMatch(/each way|there and back|fuel|hours?\b/);
  });

  const ZONES_AND_ROUTE = 'Compare the fishing zones near Mangalore and show me the route';
  it('gives the whole trip and the fuel once there is a checked way by sea', async () => {
    const text = said(await ask(ZONES_AND_ROUTE, routed()));
    expect(text).toMatch(/8 hours each way at 15 km\/h, so around 16 hours there and back.*fuel/);
  });

  it('uses the boat speed it was given', async () => {
    const findings = routed();
    const context = {
      question: ZONES_AND_ROUTE,
      locale: 'en',
      location: here,
      assumedPlace: 'Mangalore, Karnataka',
      placeIsNamed: true,
      history: [],
      client: { speedKmh: 20 },
      plan: {
        ...planWithRules(ZONES_AND_ROUTE),
        agents: ['pfz_agent', 'gis_risk_agent', 'route_agent'],
      },
      findings,
    } as unknown as AgentContext;
    const { text } = await composeAnswer(context, findings);
    expect(text).toMatch(/6 hours each way/);
  });

  it('says the hours once when a route to the zone is drawn, from the sea distance', async () => {
    const findings = routed();
    const text = said(await ask(GO_WHERE, findings));
    // 120 km by sea at 15 km/h, not the 102 of a straight line.
    expect(text).toMatch(/zone 1, about 120 km by sea, around 8 hours each way\./);
    expect(text.match(/hours?/g)).toHaveLength(1);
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

describe('a trip that could not be verified', () => {
  /** The Chennai case of the review: a far zone, the bulletin unread, the route not covered. */
  const chennai = (): AgentFindings => {
    const findings = calm();
    findings.risk!.level = 'moderate';
    findings.risk!.factors = [
      { id: 'wind_speed', level: 'moderate', label: 'Wind speed', observed: '41 km/h peak' },
    ] as never;
    findings.weather = {
      hours: [{ time: new Date(Date.now() + 3_600_000).toISOString(), windSpeedKmh: 16 }],
      summary: { maxWindSpeedKmh: 16, maxWindGustKmh: 41, minVisibilityM: 20_000 },
    } as never;
    findings.pfz = [zone('z1', 102), zone('z2', 137), zone('z3', 157)] as never;
    findings.zoneRanking = [
      { id: 'z1', rank: 1, recommended: true, nearest: true, check: 'full' },
      { id: 'z2', rank: 2, recommended: false, check: 'full' },
      { id: 'z3', rank: 3, recommended: false, check: 'full' },
    ];
    const [option] = findings.routeAssessment!.options;
    Object.assign(option!, { status: 'insufficient_evidence', plan: null });
    findings.routeAssessment!.selectedId = null;
    return findings;
  };

  it('is said in a few sentences, with no go-ahead and nothing suggested', async () => {
    const text = said(await ask(GO_WHERE, chennai()));
    // The decision first, then why, then where, then what to do.
    expect(text).toMatch(/^I can't recommend going out yet\.\n\nWinds may become stronger around/);
    expect(text).toMatch(/3 fishing spots, but the nearest is 102 km away/);
    expect(text).toContain(talk('en', 'gapBoth'));
    expect(text.indexOf(talk('en', 'gapBoth'))).toBeLessThan(text.indexOf('102 km'));
    expect(text).toMatch(/Ask your harbour before you go\.$/);
    expect(text).not.toMatch(/you can|I would look at|first\.|on your map/i);
    expect(text.split(/[.!?](?:\s|$)/).filter(Boolean).length).toBeLessThanOrEqual(6);
  });

  it('is judged once, and the same for everything that speaks about it', () => {
    const plan = { ...planWithRules(CAN_I_GO), fishingTrip: 'go' as const };
    expect(tripFrom(plan, chennai())).toMatchObject({
      verdict: 'not_verified',
      gaps: ['bulletin', 'route'],
      zone: { id: 'z1', rank: 1, nearest: true },
      advisory: 'current',
      route: 'insufficient_evidence',
      sea: 'moderate',
    });
  });

  it('does not mistake a route nobody has looked at for a checked one', () => {
    const findings = calm();
    findings.bulletinsRead = true;
    delete findings.routeAssessment;
    const plan = { ...planWithRules(CAN_I_GO), fishingTrip: 'go' as const };
    const trip = tripFrom(plan, findings);
    expect(trip?.route).toBe('not_checked');
    expect(trip?.verdict).toBe('not_verified');
  });
});

describe('answers a boat may rely on', () => {
  const forecast = (gust: number | null): AgentFindings => {
    const findings = calm();
    const start = Math.ceil(Date.now() / 3_600_000) * 3_600_000;
    const times = Array.from({ length: 48 }, (_, i) =>
      new Date(start + i * 3_600_000).toISOString(),
    );
    findings.marine!.hours = times.map((time) => ({ time, waveHeightM: 0.6 })) as never;
    findings.weather!.hours = times.map((time) => ({
      time,
      windSpeedKmh: 14,
      windGustKmh: gust,
    })) as never;
    return findings;
  };
  const BEST = 'What is the best time to go fishing tomorrow?';

  it.each(LOCALES)('gives no gust figure when no gust was read (%s)', async (locale) => {
    const gustWord = talk(locale, 'periodWind', { p: '', w: '1', g: '987' });
    const gusts = gustWord.slice(gustWord.indexOf('1') + 1, gustWord.indexOf('987')).trim();
    const text = await ask(BEST, forecast(null), locale);
    expect(text).toContain('14 km/h');
    expect(text).not.toContain(gusts);
  });

  it('explains "looks good" with reasons for it, never with "I can\'t recommend"', async () => {
    const findings = { ...calm(), bulletinsRead: true };
    findings.trip = undefined;
    expect(await ask('Can I go fishing today?', findings)).not.toContain(talk('en', 'notYet'));
    const why = said(await ask("Why can't I go fishing?", findings));
    expect(why).toContain(talk('en', 'whyOk'));
    expect(why).not.toContain(talk('en', 'whyNot'));
  });

  it('still says why not when the warnings were not read', async () => {
    const findings = { ...calm(), bulletinsRead: true };
    findings.alertFeed = { status: 'stale', checkedAt: null } as never;
    findings.risk = assessRisk(findings);
    const why = said(await ask("Why can't I go fishing?", findings));
    expect(why).toContain(talk('en', 'whyNot'));
    expect(why).not.toContain(talk('en', 'whyOk'));
  });

  const warned = { ...zone('z', 1).conditions, officialWarning: 'High waves', level: 'high' };
  it.each(LOCALES)('warns of every zone a warning covers (%s)', async (locale) => {
    const findings = calm();
    findings.pfz = [
      zone('z1', 13, { conditions: warned }),
      zone('z2', 21, { conditions: warned }),
    ] as never;
    const text = await ask('Where is the nearest fishing zone?', findings, locale);
    expect(text).toContain(talk(locale, 'avoidWarningAll', { n: 2 }));
  });

  it('names the warned zone when it is not the nearest', async () => {
    const findings = calm();
    findings.pfz = [zone('z1', 13), zone('z2', 21, { conditions: warned })] as never;
    const text = await ask('Where is the nearest fishing zone?', findings);
    expect(text).toContain(talk('en', 'avoidWarning', { n: 2 }));
    expect(text).not.toContain(talk('en', 'avoidWarning', { n: 1 }));
  });

  it('does not pass off a backup list\'s "no cyclone" as the official one', async () => {
    const findings = { ...calm(), cycloneSource: 'gdacs-cyclone' } as AgentFindings;
    const text = await ask('Is it safe tomorrow morning?', findings);
    expect(text).not.toMatch(/No cyclone is reported/);
    expect(text).not.toContain(talk('en', 'noWarnings'));
    expect(text).toContain(talk('en', 'askWarnings'));
    // Asked about by name, it is still said that the official list was not read.
    expect(await ask('Is any cyclone coming?', findings)).toMatch(/official/);
  });

  it.each([
    'which time is good morning or evening',
    'मछली पकड़ने का सबसे अच्छा समय क्या है?',
    'मछली पकड़ने जाने का सही समय क्या है?',
    'मासेमारीसाठी कोणती वेळ चांगली?',
    'मासेमारीसाठी सर्वात चांगली वेळ कोणती?',
  ])('reads "%s" as a question about when', (question) => {
    expect(planWithRules(question).capabilities).toEqual(['COMPARE_TIMES']);
  });

  it.each(['न्यू मंगलौर बंदरगाह के पास समुद्र कैसा है?', 'How is the sea near Malpe harbour?'])(
    'reads the sea for "%s", and plans no way home',
    (question) => {
      const plan = planWithRules(question);
      expect(plan.capabilities).toEqual(['GENERAL_MARINE_QUERY']);
      expect(plan.agents).toContain('weather_agent');
    },
  );

  it('compares the morning too when "good" stands before it', () => {
    const at = new Date('2026-12-27T01:00:00Z');
    expect(planWithRules('is it good morning or evening', at).options).toHaveLength(2);
  });
});

describe('short answers', () => {
  const NAMES = /IMD|INCOIS|NDMA|GDACS|Open-Meteo|Copernicus|JTWC|NASA/;
  const allRead = (): AgentFindings => ({
    ...calm(),
    bulletinsRead: true,
    cycloneSource: 'imd-cyclone',
  });
  const noList = (): AgentFindings => {
    const findings = calm();
    findings.alertFeed = { status: 'stale', checkedAt: null } as never;
    findings.risk = assessRisk(findings);
    return findings;
  };
  const QUESTIONS = [
    'I like to go fishing at New Mangalore Port.',
    'Can I go fishing today?',
    'Is it safe tomorrow morning?',
    'Is any cyclone coming?',
    'Any official warnings here?',
    'What is the best time to go fishing?',
    'Where can I find fish today?',
  ];
  const CASES = LOCALES.flatMap((locale) =>
    [allRead(), calm(), noList()].map((findings, index) => ({
      locale,
      findings,
      read: ['everything', 'all but the bulletin', 'no warning list'][index],
    })),
  );

  it.each(CASES)('name no data source ($locale, $read)', async ({ locale, findings }) => {
    for (const question of QUESTIONS) {
      expect(said(await ask(question, findings, locale))).not.toMatch(NAMES);
    }
  });

  it.each(CASES)('say "no warnings" only when all were read ($locale, $read)', async (one) => {
    for (const question of QUESTIONS) {
      const text = await ask(question, one.findings, one.locale);
      if (one.read !== 'everything') expect(text).not.toContain(talk(one.locale, 'noWarnings'));
    }
    const asked = await ask('Any official warnings here?', one.findings, one.locale);
    if (one.read === 'everything') expect(asked).toContain(talk(one.locale, 'noWarnings'));
    if (one.read === 'no warning list') {
      expect(asked).toContain(talk(one.locale, 'warningsUnknown'));
      expect(asked).toContain(talk(one.locale, 'bulletin'));
    }
  });

  it.each(LOCALES)('never speaks of a bulletin it could not read (%s)', async (locale) => {
    const findings: AgentFindings = { ...calm(), bulletinsRead: false };
    for (const question of [...QUESTIONS, 'Why?']) {
      const text = said(await ask(question, findings, locale));
      expect(text).not.toMatch(/bulletin|बुलेटिन|বুলেটিন|அறிக்கை|బులెటిన్|ബുള്ളറ്റിൻ|ಬುಲೆಟಿನ್|બુલેટિન|ବୁଲେଟିନ/i);
      // Left unsaid, not turned into good news.
      expect(text).not.toContain(talk(locale, 'noWarnings'));
      expect(text).not.toContain(talk(locale, 'good'));
    }
    expect(await ask('Can I go fishing today?', findings, locale)).toContain(
      talk(locale, 'askWarnings'),
    );
  });

  it('explains a calm answer with its figures, and still sends to the harbour', async () => {
    const text = said(await ask("Why can't I go fishing?", { ...calm(), bulletinsRead: false }));
    expect(text).toMatch(/0\.6 m/);
    expect(text).toMatch(/14 km\/h/);
    expect(text).toContain(talk('en', 'askWarnings'));
    expect(text).not.toContain(talk('en', 'whyNot'));
  });

  it('tells a wish to go fishing how the sea is, in 35 words', async () => {
    const text = await ask('I like to go fishing at New Mangalore Port.', allRead());
    expect(text).toMatch(/^The forecast looks good\./);
    expect(text).toContain(talk('en', 'noWarnings'));
    expect(text).not.toMatch(/you can|fishing zone|fishing spot/);
    expect(words(text)).toBeLessThanOrEqual(35);
  });

  it('gives the figures that were read when only the gusts were not', async () => {
    const findings = noList();
    findings.weather!.summary.maxWindGustKmh = null;
    findings.risk = assessRisk(findings);
    const text = said(await ask('Can I go fishing today?', findings));
    expect(text).toMatch(/^I can't recommend going out yet\. I can't confirm official warnings/);
    expect(text).toContain('Waves up to 0.6 m, wind up to 14 km/h.');
    expect(text).toContain(talk('en', 'gustUnread'));
    expect(text).not.toMatch(/calm|looks good/);
    expect(text.match(/your harbour/g)).toHaveLength(1);
  });

  it('answers "hello" and "ok" without a forecast, but never hides a warning', async () => {
    expect(said(await ask('hello'))).toBe(talk('en', 'hello'));
    expect(said(await ask('ok'))).toBe(talk('en', 'okay'));
    const rough = calm();
    rough.risk = { ...rough.risk!, level: 'severe' };
    expect(await ask('hello', rough)).toMatch(/Do not go/);
  });

  it('quotes a warning once when another list repeats part of it', async () => {
    const findings = allRead();
    findings.bulletins = [
      { kind: 'coastal', warning: 'High waves. Do not go to sea', area: 'Karnataka' },
      { kind: 'coastal', warning: 'Do not go to sea', area: 'Karnataka' },
    ] as never;
    const text = await ask('Any official warnings here?', findings);
    expect(text.match(/Do not go to sea/g)).toHaveLength(1);
    expect(text).toContain('Official warning: “High waves. Do not go to sea”');
  });
});
