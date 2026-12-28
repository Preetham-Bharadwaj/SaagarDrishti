import { readFileSync } from 'node:fs';

import type { AgentFindings } from '@saagardrishti/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { env } from '../src/config/env';
import type { AgentContext } from '../src/agents/types';

/**
 * Phase 8B.4: answers worded the way someone at the harbour would say them. The
 * thing asked first, the decision before the reasons, the reason for "not yet"
 * near the top, each date once, and no source talk unless it changes the answer.
 * Every figure here is invented.
 */
const model = vi.hoisted(() => ({
  enabled: false,
  reply: null as null | { ok: true; text: string } | { ok: false; reason: string },
}));
vi.mock('../src/llm/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/llm/client')>()),
  isLlmEnabled: () => model.enabled,
  generateText: vi.fn(async () =>
    model.reply?.ok
      ? {
          ok: true,
          value: {
            text: model.reply.text,
            truncated: false,
            provider: 'gemini',
            model: 'stand-in',
          },
        }
      : { ok: false, reason: model.reply?.reason ?? 'quota exceeded' },
  ),
}));

const { composeAnswer } = await import('../src/agents/responseAgent');
const { asksAboutFishingTrip } = await import('../src/llm/capabilities');
const { detectLanguage } = await import('../src/llm/language');
const { planWithRules } = await import('../src/llm/planner');
const { talk } = await import('../src/llm/talkText');
const { parseTropicalOutlook } = await import('../src/datasources/imdOutlook');

const OUTLOOK = parseTropicalOutlook(
  readFileSync(new URL('./fixtures/wtin20.dems.txt', import.meta.url), 'utf8'),
);
const OUTLOOK_DAY = new Date('2026-12-19T12:00:00Z');
const here = { latitude: 12.87, longitude: 74.83 };
const today = () => new Date().toISOString().slice(0, 10);

const zone = (id: string, distanceKm: number) => ({
  id,
  distanceKm,
  bearingDeg: 250,
  advisoryDate: today(),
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
});

/** A calm day, two zones, a checked way to the first, the coastal bulletin unread. */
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
    pfz: [zone('z1', 18), zone('z2', 31), zone('z3', 44)],
    pfzAvailability: { state: 'current', newestDate: today() },
    zoneRanking: [
      { id: 'z1', rank: 1, recommended: true, nearest: true, check: 'full' },
      { id: 'z2', rank: 2, recommended: false, check: 'full' },
      { id: 'z3', rank: 3, recommended: false, check: 'full' },
    ],
    routeAssessment: {
      selectedId: 'r1',
      mode: 'outbound',
      speed: { kmh: 12, assumed: true },
      selection: { code: 'li_grid' },
      limitations: [],
      options: [
        {
          id: 'r1',
          destination: { type: 'fishing_zone', id: 'z1', name: 'zone 1', straightLineKm: 18 },
          strategy: 'shortest',
          status: 'candidate_for_comparison',
          reasons: [],
          limitations: [],
          warnings: [],
          worst: {},
          plan: { totalDistanceKm: 19, estimatedHours: 1.6 },
        },
      ],
    },
  }) as unknown as AgentFindings;

type Options = {
  locale?: string;
  location?: typeof here | null;
  plan?: Record<string, unknown>;
  planner?: 'rules' | 'model';
};

async function answer(question: string, findings: AgentFindings, options: Options = {}) {
  const trip = asksAboutFishingTrip(question);
  const located = options.location !== null;
  const context = {
    question,
    locale: options.locale ?? 'en',
    location: located ? (options.location ?? here) : null,
    ...(located ? { assumedPlace: 'Mangalore, Karnataka', placeIsNamed: true } : {}),
    history: [],
    plan: {
      ...planWithRules(question),
      ...(trip ? { fishingTrip: trip } : {}),
      agents: ['weather_agent', 'gis_risk_agent', 'pfz_agent', 'route_agent'],
      ...(options.planner ? { planner: options.planner } : {}),
      ...options.plan,
    },
    findings,
  } as unknown as AgentContext;
  return composeAnswer(context, findings);
}
/** The answer without the standing safety note, which is said once by itself. */
const said = (text: string): string => text.replace(/\n\n⚠[^]*$/, '');
const words = (text: string): number => said(text).trim().split(/\s+/).length;
const first = (text: string): string => said(text).split(/(?<=[.!?।])\s/)[0] ?? '';
const LOCALES = ['en', 'hi', 'mr', 'bn', 'ta', 'te', 'ml', 'kn', 'gu', 'or'];

beforeEach(() => {
  model.enabled = false;
  model.reply = null;
});
afterEach(() => vi.useRealTimers());

describe('the thing asked is the first thing said', () => {
  it('answers a wave question with the waves, in under 30 words', async () => {
    const { text } = await answer('Are the waves high?', calm());
    expect(first(text)).toBe(
      'The waves near Mangalore are expected to reach 0.6 m in the next 12 hours.',
    );
    expect(words(text)).toBeLessThanOrEqual(30);
    expect(text).not.toMatch(/zone|cyclone|route|fishermen/i);
  });

  it('answers a wind question with the wind first', async () => {
    const { text } = await answer('How strong will the wind be today?', calm());
    expect(first(text)).toBe(
      'The wind near Mangalore is expected to reach 14 km/h today, with gusts up to 22 km/h.',
    );
    expect(words(text)).toBeLessThanOrEqual(30);
  });

  it('answers a rain question with the rain, and names the place once', async () => {
    const dry = await answer('Will it rain at sea today?', calm());
    expect(first(dry.text)).toBe('Little or no rain is forecast near Mangalore today.');
    expect(said(dry.text).match(/Mangalore/g)).toHaveLength(1);

    const wet = calm();
    const soon = new Date(Date.now() + 3 * 3_600_000).toISOString();
    wet.weather!.hours = [{ time: soon, precipitationMm: 1.4, windSpeedKmh: 12 }] as never;
    wet.weather!.summary.totalPrecipitationMm = 3;
    expect(first((await answer('Will it rain at sea today?', wet)).text)).toMatch(
      /^Rain is expected near Mangalore from around /,
    );

    const unread = { ...calm(), weather: undefined } as AgentFindings;
    expect(first((await answer('Will it rain at sea today?', unread)).text)).toBe(
      "I couldn't read the rain forecast near Mangalore today.",
    );
  });

  it('finds fishing zones in a few sentences, without repeating the cards', async () => {
    const { text } = await answer('Where can I find fish today?', calm());
    expect(first(text)).toBe('I found 3 current fishing zones near Mangalore.');
    // 250 degrees is nearer to west (270) than to south-west (225).
    expect(text).toMatch(/closest is zone 1, about 18 km to the west\./);
    expect(words(text)).toBeLessThanOrEqual(45);
    // The calm water and the figures are on the card.
    expect(text).not.toContain(talk('en', 'zoneCalm'));
    // No hours unless the question asked for the way there.
    expect(text).not.toMatch(/hour|each way/);
    expect(text).not.toMatch(/fewer boats|quieter|less crowded/i);
  });
});

describe('a trip decision comes first, and why straight after', () => {
  it('says the sea, the alerts, the zone, then to ask the harbour', async () => {
    const { text } = await answer(
      'Can I go fishing today from Mangaluru? Show me the closest fishing zone.',
      calm(),
    );
    const body = said(text);
    const at = (part: string) => body.indexOf(part);
    expect(at('The sea is forecast to be fairly calm')).toBe(0);
    expect(at(talk('en', 'noBigAlert'))).toBeGreaterThan(at('fairly calm'));
    // The way there was checked, so its length by sea is said, not the straight line.
    expect(at('19 km by sea')).toBeGreaterThan(at(talk('en', 'noBigAlert')));
    expect(body).not.toContain('18 km');
    expect(body.endsWith(talk('en', 'askWarnings'))).toBe(true);
    expect(words(text)).toBeGreaterThanOrEqual(25);
    expect(words(text)).toBeLessThanOrEqual(60);
    expect(text.match(/⚠/g)).toHaveLength(1);
  });

  it('gives a straight line as a distance only, when no way by sea was checked', async () => {
    const findings = { ...calm(), routeAssessment: undefined } as AgentFindings;
    const body = said(
      (await answer('Can I go fishing today? Show me the closest fishing zone.', findings)).text,
    );
    expect(body).toContain('The nearest is 18 km away.');
    expect(body).not.toMatch(/by sea|each way|hour/);
  });

  it.each(LOCALES)('ends with the harbour to ask in %s', async (locale) => {
    const { text } = await answer('Can I go fishing today?', calm(), { locale });
    expect(said(text).endsWith(talk(locale, 'askWarnings'))).toBe(true);
    expect(text).toContain(talk(locale, 'noBigAlert'));
    expect(text).not.toContain(talk(locale, 'yes'));
  });

  it('keeps a combined trip and warnings question short, with every gap in it', async () => {
    vi.useFakeTimers({ now: OUTLOOK_DAY, toFake: ['Date'] });
    const findings = {
      ...calm(),
      cycloneSource: 'gdacs-cyclone',
      portWarningsRead: false,
      outlook: OUTLOOK,
      // "Can I go" does not plan a way: the phone does, after the answer.
      routeAssessment: undefined,
    } as AgentFindings;
    const { text, brief } = await answer(
      'Can I go fishing tomorrow from Chennai Port? Are there any cyclone or port warnings?',
      findings,
      { location: { latitude: 13.1, longitude: 80.3 } },
    );
    const body = said(text);
    expect(body).toMatch(/^I can't recommend going out yet\./);
    // The missing official checks are the second paragraph's first lines, not its last.
    const reason = talk('en', 'gapAllOfficial');
    expect(body).toContain(reason);
    expect(body).toContain(talk('en', 'noWarningsShort'));
    // Decision; the sea there, what is missing and what to do; the wider sea. No
    // zones: nobody asked where.
    const parts = body.split('\n\n');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe(talk('en', 'notYet'));
    expect(parts[1]).toMatch(/^The sea is forecast to be fairly calm/);
    expect(parts[1]!.endsWith(`${reason} ${talk('en', 'askFirst')}`)).toBe(true);
    expect(parts[2]).toMatch(/low-pressure area in the Bay of Bengal.*depression/);
    expect(parts[2]!.endsWith(talk('en', 'noWarningsShort'))).toBe(true);
    // The backup list's "none" is in Details, where it is named as a backup.
    expect(body).not.toContain('GDACS');
    expect(JSON.stringify(brief)).toMatch(/none is listed by GDACS, an international backup/);
    expect(body).toMatch(/A depression may form around Mon, 21 Dec \(moderate chance\)\./);
    expect(body).not.toMatch(/you can plan|no chance|tropical outlook/i);
    expect(words(text)).toBeGreaterThanOrEqual(50);
    expect(words(text)).toBeLessThanOrEqual(75);
  });

  it('says in a combined answer what a backup shows when IMD gave no outlook', async () => {
    const { text } = await answer(
      'Can I go fishing today? Are there any cyclone or port warnings?',
      { ...calm(), cycloneSource: 'gdacs-cyclone', portWarningsRead: false } as AgentFindings,
    );
    expect(text).toContain(talk('en', 'cycloneBackupNoneShort'));
    expect(text).toContain(talk('en', 'gapAllOfficial'));
  });

  it('keeps every hazard in a combined answer, whatever its length', async () => {
    const findings = {
      ...calm(),
      cycloneSource: 'gdacs-cyclone',
      portWarningsRead: false,
    } as AgentFindings;
    findings.weather!.hours = [{ time: new Date().toISOString(), weatherCode: 95 }] as never;
    findings.cyclones = [
      { id: 'c', name: 'TEST', nearestDistanceKm: 900, observed: [], forecast: [] },
    ] as never;
    const { text } = await answer(
      'Can I go fishing today? Are there any cyclone or port warnings?',
      findings,
    );
    expect(text).toMatch(/A cyclone is active: TEST/);
    expect(text).toContain(talk('en', 'cycloneBackupFrom'));
    expect(text).toMatch(/thunderstorm is forecast/);
    expect(text).toContain(talk('en', 'gapAllOfficial'));
    expect(text).not.toMatch(/you can plan|calm enough/i);
  });

  it('says plainly not to go when an official warning is active', async () => {
    const findings = calm();
    findings.risk!.level = 'high';
    findings.alerts = [
      {
        headline: 'High wave alert',
        issuedBy: 'INCOIS',
        severity: 'severe',
        areas: ['Karnataka'],
      },
    ] as never;
    const { text } = await answer('Can I go fishing today?', findings);
    expect(first(text)).toBe('Do not go fishing today.');
    expect(text).toContain('High wave alert');
    expect(text).not.toMatch(/zone|by sea|18 km/);
  });

  const alert = (severity: string, description = '') =>
    [
      {
        headline: 'High wave alert',
        description,
        issuedBy: 'INCOIS',
        severity,
        areas: ['Karnataka'],
      },
    ] as never;

  it.each(LOCALES)('refuses for a severe warning, and says to follow it, in %s', async (locale) => {
    const findings = { ...calm(), alerts: alert('severe') };
    findings.risk!.level = 'high';
    const { text } = await answer('Can I go fishing today?', findings, { locale });
    const when = talk(locale, 'whenToday');
    expect(said(text).startsWith(talk(locale, 'prohibited', { when }))).toBe(true);
    expect(text).toContain(talk(locale, 'warnings', { n: 1 }));
    expect(text).toContain('High wave alert');
    expect(text).not.toContain('18 km');
  });

  it.each(LOCALES)(
    'keeps "dangerous, stay in harbour" for an extreme one in %s',
    async (locale) => {
      const findings = { ...calm(), alerts: alert('extreme') };
      findings.risk!.level = 'severe';
      const { text } = await answer('Can I go fishing today?', findings, { locale });
      expect(said(text).startsWith(talk(locale, 'danger'))).toBe(true);
      expect(text).toContain('High wave alert');
      expect(text).not.toContain('18 km');
    },
  );

  it('refuses when a warning says to stay ashore, however mild the day and its grade', async () => {
    const words = 'Fishermen are advised not to venture into the sea';
    const findings = { ...calm(), alerts: alert('minor', words) };
    const { text } = await answer('Can I go fishing today?', findings);
    expect(first(text)).toBe('Do not go fishing today.');
    expect(text).not.toMatch(/zone|by sea|18 km|you can plan/);
  });

  it('gives no zone or route on a day of high wind and waves', async () => {
    const findings = calm();
    findings.risk = { ...findings.risk!, level: 'high' };
    findings.marine!.summary.maxWaveHeightM = 3.4;
    findings.weather!.summary.maxWindSpeedKmh = 62;
    const { text } = await answer('Can I go fishing today?', findings);
    // The verdict is two short sentences.
    expect(said(text).startsWith(talk('en', 'bad'))).toBe(true);
    expect(text).not.toMatch(/zone|by sea|18 km|you can/i);
  });

  it('is no go-ahead when nothing at all could be read', async () => {
    const { text } = await answer('Can I go fishing today?', {});
    expect(said(text)).toMatch(/^I couldn't read the forecast, so I can't say\./);
    expect(text).not.toMatch(/you can|fairly calm|zone|looks good/i);
  });

  it.each(LOCALES)('says in %s that it cannot say, when nothing was read', async (locale) => {
    const { text } = await answer('Can I go fishing today?', {}, { locale });
    expect(said(text).startsWith(talk(locale, 'unknown'))).toBe(true);
    for (const key of ['yes', 'good', 'goCarefully', 'unchecked'] as const) {
      expect(text).not.toContain(talk(locale, key));
    }
  });

  it('is no go-ahead when the sea was read and the dangers were not', async () => {
    const findings = { ...calm(), risk: undefined, alerts: undefined } as AgentFindings;
    const { text } = await answer('Can I go fishing today?', findings);
    expect(first(text)).toBe("I can't recommend going out yet.");
    // It was read, so it is not said to be missing.
    expect(text).not.toMatch(/couldn't read the (sea )?forecast|you can plan|looks good/i);
  });
});

describe('a whole sea', () => {
  const sea = (question: string, findings: AgentFindings, locale = 'en') => {
    const basin = /arabian|ಅರಬ್ಬೀ/i.test(question) ? 'arabian_sea' : 'bay_of_bengal';
    return answer(question, findings, { location: null, locale, plan: { seaBasin: basin } });
  };
  const SEA = { cyclones: [], cycloneSource: 'gdacs-cyclone' } as unknown as AgentFindings;

  it('says what is over the sea first, each date once, in under 45 words', async () => {
    vi.useFakeTimers({ now: OUTLOOK_DAY, toFake: ['Date'] });
    const findings = { ...SEA, outlook: OUTLOOK } as AgentFindings;
    const arabian = (await sea('Is there any low-pressure system in the Arabian Sea?', findings))
      .text;
    expect(first(arabian)).toBe(
      "The weather department's forecast shows no low-pressure system in the Arabian Sea.",
    );
    expect(arabian).toMatch(/Conditions can change\./);
    expect(arabian.match(/26 Dec/g)).toHaveLength(1);
    expect(words(arabian)).toBeLessThanOrEqual(45);

    const bay = (await sea('What is happening in the Bay of Bengal?', findings)).text;
    expect(first(bay)).toBe(
      'The weather department reports a low-pressure area in the Bay of Bengal.',
    );
    expect(bay).toMatch(/\(moderate chance\)/);
    expect(bay).toMatch(/couldn't check the official cyclone warnings/);
    expect(bay).toMatch(/Tell me your harbour to check local conditions\./);
    expect(words(bay)).toBeLessThanOrEqual(45);
    // A backup list's "none" and the outlook's issue time are for Details.
    for (const text of [arabian, bay]) {
      expect(text).not.toMatch(/GDACS|backup|issued|tropical outlook|retrieved|checked at/i);
    }
  });

  it('says it in plain Kannada, without the technical words', async () => {
    vi.useFakeTimers({ now: OUTLOOK_DAY, toFake: ['Date'] });
    const findings = { ...SEA, outlook: OUTLOOK } as AgentFindings;
    const { text } = await sea('ಬಂಗಾಳ ಕೊಲ್ಲಿಯಲ್ಲಿ ಏನಾಗುತ್ತಿದೆ?', findings, 'kn');
    expect(first(text)).toBe('ಬಂಗಾಳ ಕೊಲ್ಲಿಯಲ್ಲಿ ಕಡಿಮೆ ಒತ್ತಡದ ಪ್ರದೇಶ ಇದೆ ಎಂದು ಹವಾಮಾನ ಇಲಾಖೆ ಹೇಳಿದೆ.');
    expect(text).toContain('ಮಧ್ಯಮ ಸಾಧ್ಯತೆ');
    expect(text).toContain('ಅಧಿಕೃತ ಚಂಡಮಾರುತ ಎಚ್ಚರಿಕೆಗಳನ್ನು ಪರಿಶೀಲಿಸಲು ಸಾಧ್ಯವಾಗಿಲ್ಲ');
    expect(text).toContain('ನೀವು ಯಾವ ಬಂದರಿನಿಂದ ಹೊರಡುತ್ತೀರಿ?');
    expect(text).not.toMatch(/ಔಟ್‌ಲುಕ್|ಉಷ್ಣವಲಯ|ಪರ್ಯಾಯ ಪಟ್ಟಿ|ಡಿಪ್ರೆಶನ್/);
  });

  it('keeps NIL, a dash and nothing read apart', async () => {
    const unread = (await sea('Is there any low-pressure system in the Arabian Sea?', {})).text;
    expect(unread).toMatch(
      /couldn't read the weather department's storm forecast for the Arabian Sea/,
    );
    expect(unread).toMatch(/couldn't check the cyclone warning lists/);
    expect(unread).not.toMatch(/does not show|no low-pressure|Conditions can change/);
  });
});

describe('what a sea’s system means for a harbour', () => {
  it('says what is not known, then what is known there, and never "no effect"', async () => {
    vi.useFakeTimers({ now: OUTLOOK_DAY, toFake: ['Date'] });
    const findings = {
      ...calm(),
      outlook: OUTLOOK,
      cycloneSource: 'gdacs-cyclone',
    } as AgentFindings;
    findings.weather!.summary.maxWindGustKmh = 38;
    const { text } = await answer('How will that affect Mangaluru tomorrow?', findings, {
      plan: { capabilities: ['CHECK_CYCLONE', 'CHECK_WEATHER'], seaBasin: 'bay_of_bengal' },
    });
    expect(first(text)).toBe(
      "I can't confirm whether that system will affect the sea near Mangalore tomorrow.",
    );
    expect(said(text).match(/Mangalore/g)).toHaveLength(1);
    expect(text).toMatch(/gusts up to 38 km\/h/);
    expect(text).toMatch(/low-pressure area in the Bay of Bengal/);
    expect(text).not.toMatch(/will not affect|no effect|not affected|Arabian Sea|GDACS/i);
  });
});

describe('the words fishermen type', () => {
  it.each([
    ['Ivattu fishing ge hogbahuda?', 'kn'],
    ['Nale Mangaluru alli male ideya?', 'kn'],
    ['Meenu sigodu elli?', 'kn'],
    ['Chennai la fishing pogalama?', 'ta'],
    ['Aaj samundar mein ja sakta hoon?', 'hi'],
  ])('reads "%s" as %s, whatever the menu was last set to', (question, locale) => {
    for (const app of ['en', 'kn', 'bn']) {
      expect(detectLanguage(question, app).locale).toBe(locale);
      expect(detectLanguage(question, app, 'menu').locale).toBe(locale);
    }
    // Asked for in so many words, another language still wins.
    expect(detectLanguage(`${question} Answer in Hindi`, 'en', 'menu').locale).toBe('hi');
    expect(detectLanguage(question, 'te', true).locale).toBe('te');
  });

  it('answers in the language of the menu when the question shows none of its own', () => {
    expect(detectLanguage('Where can I find fish?', 'kn', 'menu').locale).toBe('kn');
    expect(detectLanguage('ok', 'ta', 'menu').locale).toBe('ta');
    // Devanagari is shared: the menu settles it.
    expect(detectLanguage('मासे कुठे', 'mr', 'menu').locale).toBe('mr');
    expect(detectLanguage('Can I go to Chennai?', 'en', 'menu')).toMatchObject({
      locale: 'en',
      ambiguous: false,
    });
  });

  it('answers a Kannada rain question in Latin letters with the rain, in Kannada', async () => {
    const { text } = await answer('Nale Mangaluru alli male ideya?', calm(), { locale: 'kn' });
    expect(first(text)).toContain('ಮಳೆ');
    expect(text).not.toMatch(/\b(rain|waves|wind)\b/);
  });

  it('answers a trip question typed in Kannada with the decision', async () => {
    const { text } = await answer('ಇವತ್ತು ಮೀನುಗಾರಿಕೆಗೆ ಹೋಗಬಹುದೇ?', calm(), { locale: 'kn' });
    expect(said(text).endsWith(talk('kn', 'askWarnings'))).toBe(true);
  });
});

describe('a model may word an answer, never decide it', () => {
  const QUESTION = 'How is the weather today, and are there any warnings?';
  beforeEach(() => void Object.assign(env.llm, { rewordsAnswers: true }));
  afterEach(() => void Object.assign(env.llm, { rewordsAnswers: false }));

  it('is not asked at all unless that was switched on', async () => {
    Object.assign(env.llm, { rewordsAnswers: false });
    model.enabled = true;
    model.reply = { ok: true, text: 'Waves reach 0.8 m.' };
    const result = await answer(QUESTION, calm(), { planner: 'model' });
    expect(result).toMatchObject({ usedModel: false, modelCalls: 0 });
    expect(result.text).toContain(talk('en', 'noWarningsPart'));
  });

  it('falls back to the fixed sentences when the model is out of quota', async () => {
    model.enabled = true;
    model.reply = { ok: false, reason: '429 quota exceeded' };
    const result = await answer(QUESTION, calm(), { planner: 'model' });
    expect(result.usedModel).toBe(false);
    expect(result.fallbackReason).toMatch(/quota/);
    // The bulletin was not read, so "none reported" would be too much.
    expect(result.text).toContain(talk('en', 'noWarningsPart'));
    expect(result.text).not.toContain(talk('en', 'noWarnings'));
    expect(result.text.match(/⚠/g)).toHaveLength(1);
  });

  it('throws away a reply with a figure or an all-clear the facts do not hold', async () => {
    model.enabled = true;
    model.reply = { ok: true, text: 'The sea is perfectly safe today. Waves will be 4.5 m.' };
    const result = await answer(QUESTION, calm(), { planner: 'model' });
    expect(result.usedModel).toBe(false);
    expect(result.text).not.toMatch(/4\.5 m|perfectly safe/);
    // The bulletin was not read, so "none reported" would be too much.
    expect(result.text).toContain(talk('en', 'noWarningsPart'));
    expect(result.text).not.toContain(talk('en', 'noWarnings'));
  });

  it('never asks a model about "can I go"', async () => {
    model.enabled = true;
    model.reply = { ok: true, text: 'Yes, go now.' };
    const result = await answer('Can I go fishing today?', calm(), { planner: 'model' });
    expect(result.usedModel).toBe(false);
    expect(said(result.text).endsWith(talk('en', 'askWarnings'))).toBe(true);
  });
});
