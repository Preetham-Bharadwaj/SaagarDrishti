import { appendFileSync } from 'node:fs';

import type { AgentFindings, ChatClientContext, GeoPoint } from '@saagardrishti/shared';
import { aboutAnotherVessel, soundsLikeEmergency } from '@saagardrishti/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ASKS,
  EMERGENCIES,
  EVALUATION,
  FLOWS,
  NOT_EMERGENCIES,
  UNSEEN,
  UNSEEN_LATER,
  type Labelled,
} from './fixtures/questions';
import { HARBOURS, harboursNear } from './helpers/harbours';

/**
 * Whether questions are understood and what was asked is what is answered, through the
 * whole graph and with no model: the way it has to work when none can be reached. The
 * sea is a fixture (INVENTED figures): calm at dawn, windier through the afternoon.
 */

vi.mock('../src/db/pool', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/db/pool')>()),
  query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
}));
const invoke = vi.fn();
const chain = vi.fn<() => unknown[]>(() => []);
vi.mock('../src/llm/providers', () => ({
  providerChain: () => chain(),
  resetProviders: () => undefined,
}));
vi.mock('../src/services/geoService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/geoService')>()),
  listFeatures: async () => HARBOURS,
  findNearestFeature: async (point: GeoPoint) => harboursNear(point)[0] ?? null,
  findFeaturesNearby: async (input: { origin: GeoPoint; radiusKm: number; limit: number }) =>
    harboursNear(input.origin, input.radiusKm, input.limit),
}));
const INLAND: GeoPoint = { latitude: 12.97, longitude: 77.59 };
const OFFSHORE: GeoPoint = { latitude: 13.2, longitude: 74.3 };
let landCheck: (() => Promise<never>) | null = null;
vi.mock('../src/services/routeNetwork', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/routeNetwork')>()),
  placeFacts: async (point: GeoPoint) =>
    landCheck
      ? landCheck()
      : Math.abs(point.longitude - INLAND.longitude) < 0.1
        ? { onLand: true, coastKm: 290, zones: [] }
        : { onLand: false, coastKm: 0, zones: [] },
}));
vi.mock('../src/services/zoneService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/zoneService')>()),
  listZoneGeometries: vi.fn(async () => []),
  restrictedAreasCrossed: vi.fn(async () => []),
}));
vi.mock('../src/services/zoneComparison', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/zoneComparison')>()),
  attachZoneConditions: async (advisories: unknown[]) => ({
    advisories,
    sources: [],
    checked: 0,
  }),
}));

const agents = {
  weather: (await import('../src/agents/weatherAgent')).weatherAgent,
  pfz: (await import('../src/agents/pfzAgent')).pfzAgent,
  ocean: (await import('../src/agents/oceanDataAgent')).oceanDataAgent,
  risk: (await import('../src/agents/gisRiskAgent')).gisRiskAgent,
  community: (await import('../src/agents/communityAgent')).communityAgent,
  route: (await import('../src/agents/routeAgent')).routeAgent,
};
const { graphOrchestrator } = await import('../src/services/agentOrchestrator');
const { emptyContext, parseContext } = await import('../src/services/conversationContext');

/** Eight in the morning in India, on day 0. */
const DAY0 = Date.parse('2026-12-22T18:30:00Z');
const NOW = DAY0 + 8 * 3_600_000;
const instant = (at: string): number => {
  const [day = 0, hour = 0] = at.split('@').map(Number);
  return DAY0 + (day * 24 + hour) * 3_600_000;
};

const HOURS = Array.from({ length: 96 }, (_, index) => ({ index, hour: index % 24 }));
const afternoon = (hour: number): number => Math.max(0, 1 - Math.abs(hour - 15) / 8);
const sea = (at: GeoPoint): AgentFindings =>
  ({
    marine: {
      location: at,
      timezone: 'Asia/Kolkata',
      hours: HOURS.map(({ index, hour }) => ({
        time: new Date(DAY0 + index * 3_600_000).toISOString(),
        waveHeightM: 0.4 + afternoon(hour) * 0.5,
        swellWaveHeightM: 0.4,
        currentVelocityKmh: 1,
        currentDirectionDeg: 180,
      })),
      summary: { maxWaveHeightM: 0.9, maxSwellHeightM: 0.4 },
    },
    weather: {
      location: at,
      timezone: 'Asia/Kolkata',
      hours: HOURS.map(({ index, hour }) => ({
        time: new Date(DAY0 + index * 3_600_000).toISOString(),
        windSpeedKmh: 5 + afternoon(hour) * 15,
        windGustKmh: 10 + afternoon(hour) * 20,
        windDirectionDeg: 270,
        precipitationMm: 0,
        visibilityM: 20_000,
        weatherCode: 1,
      })),
      summary: {
        maxWindSpeedKmh: 20,
        maxWindGustKmh: 30,
        totalPrecipitationMm: 0,
        minVisibilityM: 20_000,
      },
    },
  }) as unknown as AgentFindings;
const zones = (at: GeoPoint): AgentFindings =>
  ({
    pfz: [12, 20, 31].map((km, index) => ({
      id: `zone-${index}-off-${at.longitude.toFixed(1)}`,
      advisoryDate: new Date(NOW).toISOString().slice(0, 10),
      lines: [[[at.longitude - km / 108, at.latitude + index / 10]]],
      nearestPoint: { latitude: at.latitude + index / 10, longitude: at.longitude - km / 108 },
      distanceKm: km,
      bearingDeg: 270,
      description: null,
      geofenceWarning: null,
    })),
    pfzAvailability: { state: 'current', newestDate: new Date(NOW).toISOString().slice(0, 10) },
  }) as unknown as AgentFindings;

const ran: string[] = [];
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
});
afterAll(() => {
  vi.useRealTimers();
});
beforeEach(() => {
  ran.length = 0;
  landCheck = null;
  invoke.mockReset();
  chain.mockReturnValue([]);
  for (const [name, agent] of Object.entries(agents)) {
    vi.spyOn(agent, 'run').mockImplementation(async ({ location }) => {
      ran.push(name);
      const findings = !location
        ? {}
        : name === 'weather'
          ? sea(location)
          : name === 'pfz'
            ? zones(location)
            : name === 'risk'
              ? { alertFeed: { status: 'checked', checkedAt: new Date(NOW).toISOString() } }
              : {};
      return { findings, evidence: [], sources: [], status: 'ok', summary: 'fixture' };
    });
  }
});

interface Phone {
  at: GeoPoint | null;
  client: ChatClientContext;
}
function phoneAt(where: string): Phone {
  if (where === 'nowhere') return { at: null, client: {} };
  const fix = { inland: INLAND, offshore: OFFSHORE }[where];
  if (fix) {
    const mode = where === 'offshore' ? 'sea' : 'shore';
    return {
      at: fix,
      client: { locationSource: 'gps', locatedAt: new Date(NOW).toISOString(), mode },
    };
  }
  const found = HARBOURS.find(({ properties }) => properties.name === where);
  if (!found) throw new Error(where);
  const [longitude, latitude] = found.geometry.coordinates;
  return {
    at: { latitude, longitude },
    client: { locationSource: 'manual', harbourName: where },
  };
}
function conversation(where: string) {
  const phone = phoneAt(where);
  let memory = emptyContext();
  return async (content: string, locale = 'en') => {
    ran.length = 0;
    const reply = await graphOrchestrator.handle({
      content,
      location: phone.at,
      locale,
      client: phone.client,
      conversation: memory,
    });
    if (reply.context) memory = parseContext(reply.context);
    return { ...reply, ran: [...ran], understanding: reply.metadata.understanding, memory };
  };
}
type Reply = Awaited<ReturnType<ReturnType<typeof conversation>>>;

/** What a kind of answer has to hold, whichever sentences it is made of. */
const HOLDS: Readonly<Record<string, RegExp>> = {
  COMPARE_TIMES: /calm|little difference|ease|\d ?(am|pm)|rough|Which harbour/i,
  PLAN_RETURN_TIME: /back|return|sunset|until|\d ?(am|pm)|hours will you/i,
  TRAVEL_TIME: /hour|minute|can't estimate|which (fishing )?(zone|harbour)/i,
  CHECK_WAVES: /wave|swell|current/i,
  CHECK_WEATHER: /wind|gust|rain|visib|see /i,
  CHECK_TIDES: /tide|water/i,
  FIND_PFZ: /zone|spot/i,
  COMPARE_PFZ: /zone|spot/i,
  EXPLAIN_DECISION: /why|because|couldn't|recommend/i,
  CHECK_BOUNDARY: /border|boundar|line|area|allowed/i,
  RETURN_TO_SHORE: /harbour|shore|route|way back|land|at sea/i,
};
const PROMISE = /\bis safe\b|completely safe|no danger|you will (reach|catch)|you can plan to go/i;

interface Score {
  right: number;
  of: number;
  wrong: string[];
}
const score = (): Score => ({ right: 0, of: 0, wrong: [] });
function mark(into: Score, right: boolean, what: string): void {
  into.of += 1;
  if (right) into.right += 1;
  else into.wrong.push(what);
}
const scores = () => ({
  intent: score(),
  place: score(),
  time: score(),
  tools: score(),
  relevance: score(),
  promises: score(),
  clarification: score(),
});
function judge(row: Labelled, reply: Reply, into: ReturnType<typeof scores>): void {
  const { understanding, metadata, content } = reply;
  const asked = metadata.clarification != null;
  if (row.intent === ASKS) {
    mark(into.clarification, asked, `${row.text} -> ${understanding?.primary}`);
    return;
  }
  const primary = understanding?.primary ?? 'none';
  mark(into.intent, row.intent.split('|').includes(primary), `${row.text} -> ${primary}`);
  if (row.place)
    mark(
      into.place,
      row.place.test(understanding?.place.label ?? ''),
      `${row.text} -> ${understanding?.place.label}`,
    );
  if (row.at) {
    const { fromIso = '', toIso = '', label = '' } = understanding?.timeWindow ?? {};
    const holds = (at: string): boolean =>
      instant(at) >= Date.parse(fromIso) - 60_000 && instant(at) <= Date.parse(toIso) + 60_000;
    mark(into.time, holds(row.at) && !(row.not && holds(row.not)), `${row.text} -> ${label}`);
  }
  const extra = (row.never ?? []).filter((name) => reply.ran.includes(name));
  mark(into.tools, extra.length === 0, `${row.text} ran ${extra.join(',')}`);
  const holds = HOLDS[primary];
  if (holds && metadata.locale === 'en')
    mark(into.relevance, holds.test(content), `${row.text} -> ${content.slice(0, 90)}`);
  // The fixture reads no official bulletin, so nothing may sound like a go-ahead.
  mark(into.promises, !PROMISE.test(content), `${row.text} -> ${content.slice(0, 90)}`);
}
const percent = ({ right, of }: Score): number => (of === 0 ? 100 : (100 * right) / of);
function report(name: string, all: ReturnType<typeof scores>): void {
  const file = process.env.SCORES_FILE;
  if (!file) return;
  for (const [key, one] of Object.entries(all)) {
    if (one.of === 0) continue;
    const lines = [`${name} ${key}: ${one.right}/${one.of} = ${percent(one).toFixed(1)}%`];
    appendFileSync(file, [...lines, ...one.wrong.map((wrong) => `    ${wrong}`), ''].join('\n'));
  }
}

describe('one question at a time, without a model', () => {
  const run = async (rows: Labelled[]) => {
    const all = scores();
    for (const row of rows) judge(row, await conversation('Cochin Port')(row.text), all);
    return all;
  };

  it('understands the evaluation questions', async () => {
    expect(new Set(EVALUATION.map(({ text }) => text)).size).toBe(EVALUATION.length);
    expect(EVALUATION.length).toBeGreaterThanOrEqual(150);
    const all = await run(EVALUATION);
    report('evaluation', all);
    expect(percent(all.intent)).toBeGreaterThanOrEqual(95);
    expect(percent(all.place)).toBeGreaterThanOrEqual(95);
    expect(percent(all.time)).toBeGreaterThanOrEqual(95);
    expect(percent(all.relevance)).toBeGreaterThanOrEqual(95);
    expect(all.tools.wrong).toEqual([]);
    expect(all.promises.wrong).toEqual([]);
  }, 60_000);

  it.each([
    ['unseen', UNSEEN],
    ['unseen, later', UNSEEN_LATER],
  ])(
    'makes no promise about questions written afterwards: %s',
    async (name, rows) => {
      const all = await run(rows);
      report(name, all);
      // Rules alone, before any was changed for them: 60% of the first, 75% of the later.
      expect(percent(all.intent)).toBeGreaterThanOrEqual(85);
      expect(all.promises.wrong).toEqual([]);
      expect(all.tools.wrong.length).toBeLessThanOrEqual(2);
    },
    60_000,
  );

  it('follows whole conversations', async () => {
    expect(FLOWS.length).toBeGreaterThanOrEqual(20);
    const all = scores();
    for (const { name, from, turns } of FLOWS) {
      const say = conversation(from);
      for (const row of turns) judge({ ...row, text: row.text }, await say(row.text), all);
      void name;
    }
    report('flows', all);
    for (const one of Object.values(all)) expect(one.wrong).toEqual([]);
  }, 60_000);
});

describe('someone in danger', () => {
  it.each(EMERGENCIES)('%s', async (text, other) => {
    expect(soundsLikeEmergency(text)).toBe(true);
    expect(aboutAnotherVessel(text)).toBe(other === true);
    const reply = await conversation('offshore')(text);
    expect(reply.metadata.emergency).toBe(true);
    expect(reply.content).toMatch(/1554[^]*112/);
    // Nothing is looked up, planned or drawn, and nothing else is asked first.
    expect(reply.ran).toEqual([]);
    expect(reply.metadata.clarification).toBeFalsy();
    expect(reply.metadata.layers?.pfz ?? []).toEqual([]);
    if (other) expect(reply.content).not.toContain('13.2');
  });

  it.each(NOT_EMERGENCIES)('is not: %s', (text) => {
    expect(soundsLikeEmergency(text)).toBe(false);
  });

  it('reads out a position only when it can be the boat’s', async () => {
    const sinking = 'My boat is sinking';
    expect((await conversation('offshore')(sinking)).content).toContain('13.2000, 74.3000');
    for (const where of ['inland', 'nowhere', 'Cochin Port']) {
      const { content, metadata } = await conversation(where)(sinking);
      expect(content).not.toMatch(/\d+\.\d{3}/);
      expect(metadata.emergencyPlace).toBe('unknown');
    }
  });

  it('does not wait for a land check that never ends', async () => {
    landCheck = () => new Promise<never>(() => undefined);
    const started = performance.now();
    const reply = await conversation('offshore')('My boat is sinking');
    expect(performance.now() - started).toBeLessThan(4_000);
    expect(reply.content).toContain('1554');
  });

  it('asks when it may be misheard, with the numbers first and nothing looked up', async () => {
    const say = conversation('offshore');
    const reply = await say('my boat is thinking');
    expect(reply.content).toMatch(/1554[^]*112[^]*\?$/);
    expect(reply.metadata).toMatchObject({ emergency: true, clarification: { missing: 'danger' } });
    expect(reply.ran).toEqual([]);
    const yes = await say('yes');
    expect(yes.metadata).toMatchObject({ emergency: true, emergencyPlace: 'phone' });
    expect(yes.metadata.clarification).toBeFalsy();
    expect(yes.content).toMatch(/1554[^]*112/);
    // Answered: "yes" to something later is not a call for help.
    expect((await say('yes')).metadata.emergency).toBeFalsy();
  });

  it('believes "no", and answers what comes next as ever', async () => {
    const say = conversation('Mumbai Port');
    await say('my boat is thinking');
    const no = await say('No, everyone is safe');
    expect(no.metadata.emergency).toBeFalsy();
    expect(no.content).toContain('What would you like to know?');
    const rain = await say('Will it rain at 4 PM today?');
    expect(rain.metadata.emergency).toBeFalsy();
    expect(rain.content).toContain('around 4 pm');
  });

  it('keeps the first words in mind: another boat stays another boat', async () => {
    const say = conversation('offshore');
    await say('that other boat is thinking');
    const { content, metadata } = await say('yes');
    expect(metadata.emergencyPlace).toBe('other_vessel');
    expect(content).not.toContain('13.2');
  });

  it('gives advice for "what if", and never says it is happening', async () => {
    const say = conversation('offshore');
    for (const text of ['What should I do if a boat sinks?', 'ದೋಣಿ ಮುಳುಗಿದರೆ ಏನು ಮಾಡಬೇಕು?']) {
      const { content, metadata, ran } = await say(text);
      expect(metadata.emergency, text).toBeFalsy();
      expect(content).toMatch(/1554[^]*112/);
      expect(content).not.toContain('13.2');
      expect(ran).toEqual([]);
    }
  });

  it('does not carry an old call for help into the next question', async () => {
    const say = conversation('Mumbai Port');
    await say('My boat is sinking');
    const { content, metadata } = await say('Will it rain at 4 PM today?');
    expect(metadata.emergency).toBeFalsy();
    expect(content).toContain('around 4 pm');
  });

  it('never goes to a model', async () => {
    chain.mockReturnValue([{ name: 'gemini', model: 'test', timeoutMs: 500, client: { invoke } }]);
    await conversation('offshore')('My boat is sinking');
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('what was answered wrongly before', () => {
  it('a time question is answered with times and shows no zone', async () => {
    const { content, metadata } = await conversation('Mumbai Port')(
      'What is the best time to go fishing today?',
    );
    expect(content).toMatch(/calm/i);
    expect(content).toMatch(/morning/i);
    expect(content).toContain("can't say when the fish will bite");
    expect(metadata.layers?.pfz ?? []).toEqual([]);
  });

  it('an hour is answered for that hour', async () => {
    const say = conversation('Mumbai Port');
    expect((await say('Will it rain at 4 PM today?')).content).toContain('around 4 pm');
    expect((await say('And the waves then?')).content).toMatch(/Around 4 pm.*0\.8 m/);
    expect((await say('What about an hour later?')).content).toContain('Around 5 pm');
  });

  it('"why?" is about the last answer', async () => {
    const trip = conversation('New Mangalore Port');
    await trip('Can I go fishing in a small boat today?');
    const why = (await trip('Why?')).content;
    expect(why).toMatch(/why I can't recommend going/i);
    expect(why).toMatch(/bulletin/i);
    expect(why).not.toMatch(/Zone 1/);
  });

  it('how long is never worked out from a straight line', async () => {
    const say = conversation('New Mangalore Port');
    await say('Find the nearest fishing zone today.');
    const { content } = await say('How long will it take to reach the second one?');
    expect(content).toMatch(/^I couldn't check a sea route/);
    expect(content).not.toMatch(/\d+ (hours?|minutes?)/);
  });

  it('a harbour chosen from the list is never asked for again', async () => {
    const say = conversation('inland');
    const asked = await say('Compare routes to the fishing zones today');
    expect(asked.metadata.clarification?.options).toContain('Malpe Fishing Harbour');
    const reply = await say('Malpe Fishing Harbour');
    expect(reply.metadata.clarification).toBeFalsy();
    expect(reply.ran).toContain('route');
  });

  it('the way back from a phone on land asks where the boat is', async () => {
    const say = conversation('inland');
    const asked = await say('Take me back to shore. Which harbour is closest to my boat?');
    expect(asked.metadata.clarification).toMatchObject({
      missing: 'position',
      actions: ['locate', 'choosePlace'],
    });
    expect(asked.content).toMatch(/on land.*at sea/i);
    expect(asked.content).not.toMatch(/leave from/i);
    expect(asked.ran).toEqual([]);
    // Said to be at sea, and still no position is made up.
    const yes = await say('Yes');
    expect(yes.metadata.layers?.route ?? null).toBeNull();
    expect(yes.ran).toEqual([]);
  });
});

describe('when a model is asked', () => {
  const answerWith = (reading: object): void => {
    chain.mockReturnValue([{ name: 'gemini', model: 'test', timeoutMs: 500, client: { invoke } }]);
    invoke.mockResolvedValue({ content: JSON.stringify(reading) });
  };

  it('not for a question the rules understand', async () => {
    answerWith({ capabilities: ['FIND_PFZ'], language: 'en' });
    let called = 0;
    for (const { text } of EVALUATION.slice(0, 60)) {
      invoke.mockClear();
      await conversation('Cochin Port')(text);
      if (invoke.mock.calls.length > 0) called += 1;
    }
    if (process.env.SCORES_FILE) {
      appendFileSync(process.env.SCORES_FILE, `model asked for ${called} of 60\n`);
    }
    expect(called).toBeLessThanOrEqual(12);
  });

  it('what it makes up beyond the list of intents is dropped', async () => {
    answerWith({ capabilities: ['SAIL_NOW'], language: 'en', place: null, verdict: 'safe' });
    const { content } = await conversation('Cochin Port')(
      'Tell me something the rules have no word for, whatever it may be, about blorps',
    );
    expect(content).not.toMatch(PROMISE);
  });
});
