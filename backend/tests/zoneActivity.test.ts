/**
 * Other boats near the fishing zones: what may be said of them, and how little they may
 * change. Everything here is invented; the queries behind it are tested on PostGIS in
 * `zoneActivityPostgis.test.ts`.
 */
import {
  compareZoneActivity,
  rankPfz,
  SUPPORTED_LOCALES,
  ZONE_ACTIVITY,
  type AgentFindings,
  type GeoPoint,
  type PfzAdvisory,
  type SharedActivityCell,
  type ZoneActivity,
  type ZoneActivityInput,
} from '@saagardrishti/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../src/db/pool', () => ({ query: db.query }));

import { buildTalk } from '../src/agents/conversation';
import type { AgentContext } from '../src/agents/types';
import { windowFor } from '../src/agents/types';
import { activityText } from './helpers/activity';
import { applyFollowUp, planWithRules } from '../src/llm/planner';
import { emptyContext, forDeparture, keepsZoneNumbers } from '../src/services/conversationContext';
import { tripFrom } from '../src/services/tripAssessment';
import { attachZoneActivity, numberZones } from '../src/services/zoneComparison';
import { destinationPoint } from '../src/utils/geo';

const HERE: GeoPoint = { latitude: 13.35, longitude: 74.66 };
const NOW = new Date();
const TODAY = { from: NOW, now: NOW };
const HOUR = 3_600_000;

const cell = (position: GeoPoint, participatingVessels: number): SharedActivityCell => ({
  position,
  cellSizeKm: 5.5,
  participatingVessels,
  latestUpdateAt: NOW.toISOString(),
});
const spot = (bearing: number, km: number) => destinationPoint(HERE, bearing, km);
const input = (
  id: string,
  point: GeoPoint,
  cells: SharedActivityCell[],
  reports: ZoneActivityInput['reports'] = [],
): ZoneActivityInput => ({ id, point, cells, reports });
const levels = (inputs: ZoneActivityInput[], trip = TODAY) =>
  Object.fromEntries(
    [...compareZoneActivity(inputs, trip)].map(([id, { level }]) => [id, level] as const),
  );

const A = spot(315, 18);
const B = spot(225, 21);

describe('comparing the boats near two zones', () => {
  it('calls the zone with clearly fewer reported boats lower', () => {
    expect(levels([input('a', A, [cell(A, 12)]), input('b', B, [cell(B, 4)])])).toEqual({
      a: 'higher',
      b: 'lower',
    });
  });

  it('says nothing when nobody shares, or only near one zone', () => {
    expect(levels([input('a', A, []), input('b', B, [])])).toEqual({
      a: 'insufficient',
      b: 'insufficient',
    });
    // One busy zone beside an unknown one is not "more crowded".
    const one = compareZoneActivity([input('a', A, [cell(A, 40)]), input('b', B, [])], TODAY);
    expect(one.get('a')?.level).toBe('insufficient');
    expect(one.get('b')).toMatchObject({ level: 'insufficient', boats: null });
  });

  it('calls equal and nearly equal counts the same', () => {
    expect(levels([input('a', A, [cell(A, 6)]), input('b', B, [cell(B, 6)])]).b).toBe('similar');
    // Two boats apart is no difference, and neither is 20 against 16.
    expect(levels([input('a', A, [cell(A, 5)]), input('b', B, [cell(B, 3)])]).b).toBe('similar');
    expect(levels([input('a', A, [cell(A, 20)]), input('b', B, [cell(B, 16)])]).b).toBe('similar');
  });

  it('lets a report of a crowd stop a zone being called less busy, and never adds it to boats', () => {
    const crowded = [{ category: 'CROWDED_AREA' as const, position: B }];
    const result = compareZoneActivity(
      [input('a', A, [cell(A, 12)]), input('b', B, [cell(B, 4)], crowded)],
      TODAY,
    );
    expect(result.get('b')).toMatchObject({
      level: 'similar',
      boats: 4,
      reports: { CROWDED_AREA: 1 },
    });
  });

  it('does not let boats near both zones tell them apart', () => {
    const beside = destinationPoint(A, 180, 6);
    const middle = destinationPoint(A, 180, 3);
    const shared = cell(middle, 12);
    expect(
      levels([
        input('a', A, [shared]),
        input('b', beside, [shared, cell(destinationPoint(beside, 180, 5), 4)]),
      ]),
    ).toEqual({ a: 'similar', b: 'similar' });
  });

  it('says nothing about tomorrow from the boats out today', () => {
    const tomorrow = { from: new Date(NOW.getTime() + 20 * HOUR), now: NOW };
    const result = compareZoneActivity(
      [input('a', A, [cell(A, 12)]), input('b', B, [cell(B, 4)])],
      tomorrow,
    );
    for (const activity of result.values()) {
      expect(activity).toMatchObject({ level: 'later', boats: null, observedAt: null });
    }
    const soon = {
      from: new Date(NOW.getTime() + (ZONE_ACTIVITY.aheadHours - 1) * HOUR),
      now: NOW,
    };
    expect(levels([input('a', A, [cell(A, 12)]), input('b', B, [cell(B, 4)])], soon).b).toBe(
      'lower',
    );
  });

  it('does not depend on the order the zones come in', () => {
    const three = [
      input('a', A, [cell(A, 12)]),
      input('b', B, [cell(B, 4)]),
      input('c', spot(270, 45), [cell(spot(270, 45), 7)]),
    ];
    const first = levels(three);
    for (const order of permutations(three)) expect(levels(order)).toEqual(first);
  });
});

function permutations<T>(list: readonly T[]): T[][] {
  if (list.length < 2) return [[...list]];
  return list.flatMap((entry, index) =>
    permutations(list.filter((_, at) => at !== index)).map((rest) => [entry, ...rest]),
  );
}

const activity = (level: ZoneActivity['level'], boats: number | null = null): ZoneActivity => ({
  level,
  boats,
  observedAt: boats === null ? null : NOW.toISOString(),
  radiusKm: ZONE_ACTIVITY.radiusKm,
  reports: {},
});
const zone = (
  id: string,
  point: GeoPoint,
  km: number,
  shared: ZoneActivity,
  over: Partial<PfzAdvisory> & { waves?: number; warning?: string } = {},
): PfzAdvisory => {
  const { waves = 0.6, warning = null, ...rest } = over;
  return {
    id,
    advisoryDate: NOW.toISOString().slice(0, 10),
    lines: [[[point.longitude, point.latitude]]] as never,
    nearestPoint: point,
    distanceKm: km,
    bearingDeg: 270,
    description: null,
    geofenceWarning: null,
    conditions: {
      windowLabel: 'today',
      maxWaveHeightM: waves,
      maxWindKmh: 12,
      level: waves >= 2.5 ? 'high' : 'low',
      officialWarning: warning,
      warningsChecked: true,
    },
    activity: shared,
    ...rest,
  };
};
const order = (zones: PfzAdvisory[], prefer?: Parameters<typeof rankPfz>[4]) =>
  rankPfz(zones, HERE, [], NOW, prefer).map(({ advisory }) => advisory.id);
const ranked = (zones: PfzAdvisory[], id: string) =>
  rankPfz(zones, HERE, [], NOW).find(({ advisory }) => advisory.id === id)!;

const BUSY = activity('higher', 12);
const LESS = activity('lower', 4);

describe('what other boats may change in the order', () => {
  it('prefers fewer boats only between zones that are alike and about as far', () => {
    expect(order([zone('a', A, 18, BUSY), zone('b', B, 21, LESS)])).toEqual(['b', 'a']);
    expect(order([zone('a', A, 18, BUSY), zone('b', B, 40, LESS)])).toEqual(['a', 'b']);
    // Rougher, though still allowed: the calmer and nearer one stays first.
    expect(order([zone('a', A, 18, BUSY), zone('b', B, 21, LESS, { waves: 1.2 })])).toEqual([
      'a',
      'b',
    ]);
  });

  it('keeps the usual order when boats are not known', () => {
    for (const level of ['insufficient', 'unavailable', 'later', 'similar'] as const) {
      expect(order([zone('a', A, 18, activity(level)), zone('b', B, 21, activity(level))])).toEqual(
        ['a', 'b'],
      );
    }
  });

  it('never puts a dangerous, closed or old zone first, whatever is asked for', () => {
    const calm = zone('a', A, 18, BUSY);
    const bad: PfzAdvisory[] = [
      zone('b', B, 12, LESS, { waves: 3 }),
      zone('b', B, 12, LESS, { warning: 'Do not venture into the sea' }),
      zone('b', B, 12, LESS, { geofenceWarning: 'Inside a closed area' }),
      zone('b', B, 12, LESS, { advisoryDate: '2020-01-01' }),
    ];
    for (const other of bad) {
      for (const prefer of ['overall', 'fewer_boats', 'nearest', 'lower_waves'] as const) {
        expect(order([other, calm], prefer)[0]).toBe('a');
      }
      expect(ranked([other, calm], 'b')).toMatchObject({ recommended: false, fewerBoats: false });
    }
  });

  it('never calls the farther zone the nearest', () => {
    const zones = [zone('a', A, 18, BUSY), zone('b', B, 21, LESS)];
    expect(ranked(zones, 'b')).toMatchObject({ rank: 1, nearest: false, extraKm: 3 });
    expect(ranked(zones, 'a')).toMatchObject({ rank: 2, nearest: true });
  });

  it('gives each wish its own first zone from the same facts', () => {
    const zones = [
      zone('a', A, 18, BUSY, { waves: 0.9 }),
      zone('b', B, 30, LESS, { waves: 0.9 }),
      zone('c', spot(270, 34), 34, activity('higher', 11), { waves: 0.4 }),
    ];
    expect(order(zones, 'nearest')[0]).toBe('a');
    expect(order(zones, 'fewer_boats')[0]).toBe('b');
    expect(order(zones, 'lower_waves')[0]).toBe('c');
  });

  it('comes to the same order whatever order the zones come in', () => {
    const zones = [
      zone('a', A, 18, BUSY),
      zone('b', B, 21, LESS),
      zone('c', spot(250, 23), 23, activity('similar', 7)),
      zone('d', spot(280, 25), 25, LESS),
      zone('e', spot(260, 25), 25, activity('insufficient')),
    ];
    const first = order(zones);
    for (const next of permutations(zones)) expect(order(next)).toEqual(first);
  });

  it('puts the nearer of two zones first when both are "21 km" away', () => {
    expect(order([zone('a', A, 21.3, BUSY), zone('b', B, 20.8, LESS)])).toEqual(['b', 'a']);
  });

  it('keeps the numbers already shown, and comes to the same ones on the phone', () => {
    const before = numberZones([zone('a', A, 18, BUSY), zone('b', B, 21, LESS)], HERE);
    const shown = before.zones.map((entry) => ({
      id: entry.id,
      point: entry.nearestPoint!,
      rank: entry.shownAs!,
      advisoryDate: null,
    }));
    // The boats moved: the other zone is the less busy one now.
    const moved = [zone('a', A, 18, LESS), zone('b', B, 21, BUSY)];
    const kept = numberZones(moved, HERE, 'overall', shown);
    expect(kept.facts.map(({ id, rank }) => [id, rank])).toEqual([
      ['b', 1],
      ['a', 2],
    ]);
    expect(order(kept.zones)).toEqual(['b', 'a']);
    // First by its kept number, and not said to be the nearest.
    expect(ranked(kept.zones, 'b')).toMatchObject({ rank: 1, whyKind: 'alternative' });
    expect(numberZones(moved, HERE).facts[0]?.id).toBe('a');
    // One of them becomes dangerous: its old number does not keep it first.
    const worse = [zone('a', A, 18, BUSY), zone('b', B, 21, LESS, { waves: 3 })];
    expect(numberZones(worse, HERE, 'overall', shown).facts[0]?.id).toBe('a');
  });

  it('forgets the numbers of zones on another coast', () => {
    const shown = [{ id: 'a', point: A, rank: 2, advisoryDate: null }];
    const chennai = { latitude: 13.1, longitude: 80.36 };
    const east = [60, 130].map((bearing, index) =>
      zone(
        `e${index}`,
        destinationPoint(chennai, bearing, 19 + index * 9),
        19 + index * 9,
        activity('insufficient'),
      ),
    );
    expect(numberZones(east, chennai, 'overall', shown).facts.map(({ id }) => id)).toEqual([
      'e0',
      'e1',
    ]);
  });
});

/** An answer from these zones, as the graph would build it. */
function answerFor(
  question: string,
  zones: PfzAdvisory[],
  { locale = 'en', follow = false, over = {} as AgentFindings } = {},
) {
  const asked = planWithRules(question);
  const plan = follow
    ? applyFollowUp(asked, question, {
        capabilities: ['FIND_PFZ'],
        timeframe: 'today',
        window: null,
        zonesShown: zones.length,
        answered: 'zones',
      }).plan
    : asked;
  const { zones: pfz, facts } = numberZones(zones, HERE, plan.prefer);
  const findings = {
    pfz,
    zoneRanking: facts,
    pfzAvailability: { state: 'current', newestDate: null },
    alerts: [],
    alertFeed: { status: 'checked', checkedAt: NOW.toISOString() },
    bulletinsRead: true,
    risk: { level: 'low', incomplete: false, factors: [] },
    marine: { hours: [], summary: { maxWaveHeightM: 0.6 } },
    weather: { hours: [], summary: { maxWindSpeedKmh: 12 } },
    ...over,
  } as unknown as AgentFindings;
  const context = {
    question,
    location: HERE,
    locale,
    plan,
    history: [],
    findings,
    assumedPlace: null,
  } as unknown as AgentContext;
  const talk = buildTalk(context, findings);
  return {
    text: [talk.lead, talk.answer, talk.keep, talk.notes].flat().join(' '),
    trip: tripFrom({ ...plan, agents: ['pfz_agent'] }, findings),
    plan,
  };
}

const TWO = [zone('a', A, 18, BUSY), zone('b', B, 21, LESS)];

describe('what is said about other boats', () => {
  it('names the zone with fewer reported boats, and how much farther it is', () => {
    const { text } = answerFor('Which fishing spot has fewer boats?', TWO, { follow: true });
    expect(text).toContain('Fewer boats have been reported near zone 1.');
    expect(text).toContain('3 km farther than zone 2');
    expect(text).toMatch(/Only boats using SaagarDrishti are counted/);
    expect(text).not.toMatch(/\b(quiet|empty|no boats|INCOIS)\b/i);
  });

  it('compares only the zones that were named, and answers "how much farther" shortly', () => {
    const three = [...TWO, zone('c', spot(270, 38), 38, activity('insufficient'))];
    const both = answerFor('Compare zone 1 and zone 2.', three, { follow: true }).text;
    expect(both).toContain('Zone 2: 18 km away');
    expect(both).not.toContain('Zone 3:');
    const far = answerFor('How much farther is it?', three, { follow: true }).text;
    expect(far).toContain('3 km farther');
    expect(far).not.toMatch(/The order is|catch/);
  });

  it('says it cannot compare, and never that a zone is empty', () => {
    const unknown = TWO.map((entry) => ({ ...entry, activity: activity('insufficient') }));
    const { text } = answerFor('Which zone is less crowded?', unknown, { follow: true });
    expect(text).toContain("I don't have enough recent reports to compare boat activity.");
    expect(text).not.toMatch(/fewer boats|quiet|empty|0 boats/i);
    const unread = TWO.map((entry) => ({ ...entry, activity: activity('unavailable') }));
    expect(answerFor('Which zone is less crowded?', unread, { follow: true }).text).not.toMatch(
      /fewer boats have/i,
    );
  });

  it('does not send anyone to a less busy zone under a warning', () => {
    const zones = [
      zone('a', A, 18, BUSY),
      zone('b', B, 21, LESS, { waves: 3, warning: 'Do not venture into the sea' }),
    ];
    const { text } = answerFor('I want a less crowded fishing spot.', zones);
    expect(text).toContain('Stay away from zone 2');
    expect(text).toContain('I would look at zone 1 first');
  });

  it.each(SUPPORTED_LOCALES.map(({ code }) => code))(
    'says the danger at a less busy zone before anything about its boats, in %s',
    (locale) => {
      const zones = [
        zone('a', A, 18, BUSY),
        zone('b', B, 21, LESS, { waves: 3, warning: 'Do not venture into the sea' }),
      ];
      for (const follow of [true, false]) {
        const { text, plan } = answerFor('Which fishing spot has fewer boats?', zones, {
          locale,
          follow,
        });
        expect(plan.prefer).toBe('fewer_boats');
        // The danger names zone 2 and comes first; no other sentence stands before it.
        const [first = ''] = text.split(/(?<=[.।!])\s/u);
        expect(first).toMatch(/2/);
        if (locale === 'en') {
          expect(first).toMatch(/Stay away from zone 2|warning/i);
          expect(text.search(/fewer boats/i)).not.toBe(0);
          expect(text).not.toMatch(/look at zone 2|I would.*zone 2/i);
        }
      }
    },
  );

  it('promises no catch when asked whether going farther is worth it', () => {
    const { text } = answerFor('Is it worth going farther?', TWO, { follow: true });
    expect(text).toMatch(/3 km farther/);
    expect(text).toMatch(/can't say whether the catch/);
  });

  it('has every sentence in all ten languages, with the same figures in each', () => {
    const problems = activityText(SUPPORTED_LOCALES.map(({ code }) => code));
    expect(problems).toEqual([]);
  });

  it.each(SUPPORTED_LOCALES.map(({ code }) => code))(
    'answers a crowding question in %s',
    (code) => {
      const { text } = answerFor('Which fishing spot has fewer boats?', TWO, {
        follow: true,
        locale: code,
      });
      expect(text).toMatch(/1/);
      expect(text).not.toMatch(/[{}]/);
      if (code !== 'en') expect(text).not.toMatch(/fewer|boats have/i);
    },
  );
});

describe('the judgement of the trip', () => {
  it('is the same with and without the boats, in every case', () => {
    const warned = zone('b', B, 21, LESS, { warning: 'Do not venture into the sea' });
    const cases: Array<[PfzAdvisory[], object]> = [
      [TWO, {}],
      [TWO, { bulletinsRead: false }],
      [TWO, { risk: { level: 'high', incomplete: false, factors: [] } }],
      [[zone('a', A, 18, BUSY), warned], {}],
    ];
    for (const [zones, over] of cases) {
      const judged = (list: PfzAdvisory[]) =>
        answerFor('Can I go fishing today?', list, { over: over as AgentFindings }).trip;
      const { verdict, gaps } = judged(zones) ?? {};
      const without = judged(zones.map(({ activity: _, ...rest }) => rest));
      expect({ verdict, gaps }).toEqual({ verdict: without?.verdict, gaps: without?.gaps });
    }
  });

  it('stays without a go-ahead when the official bulletin was not read', () => {
    const { trip, text } = answerFor('Which fishing spot has fewer boats?', TWO, {
      over: { bulletinsRead: false } as AgentFindings,
    });
    expect(text).toContain('Fewer boats have been reported');
    expect(trip?.verdict).toBe('not_verified');
    expect(trip?.gaps).toContain('bulletin');
  });
});

describe('when what fishermen share cannot be read', () => {
  beforeEach(() => {
    db.query.mockReset();
  });

  it('says so on every zone, keeps the order and asks the database once per kind', async () => {
    db.query.mockRejectedValue(new Error('no connection'));
    const plain = TWO.map(({ activity: _, ...rest }) => rest);
    const read = await attachZoneActivity(plain, windowFor(planWithRules('today')), null);
    expect(read.map((entry) => entry.activity?.level)).toEqual(['unavailable', 'unavailable']);
    expect(order(read)).toEqual(['a', 'b']);
    // Two queries for all zones together, not two for each.
    expect(db.query).toHaveBeenCalledTimes(2);
  });
});

describe('a limit on the distance', () => {
  const plan = (text: string) => planWithRules(text);
  const zones = [{ id: 'a', point: A, rank: 1, advisoryDate: null }];

  it('holds for questions about the same list, and not for a new one or another place', () => {
    const now = windowFor(plan('today'));
    const context = { ...emptyContext(), zones, window: now, zonesWithinKm: 30 };
    expect(keepsZoneNumbers(plan('Which one has fewer boats?'), context)).toBe(true);
    expect(keepsZoneNumbers(plan('Where should I go fishing today?'), context)).toBe(false);
    expect(keepsZoneNumbers(plan('Which one has fewer boats tomorrow?'), context)).toBe(false);
    const chennai = { point: { latitude: 13.1, longitude: 80.36 }, moving: false };
    const from = { ...context, zonesFrom: { point: HERE, moving: false } };
    expect(forDeparture(from, chennai)).toMatchObject({ zones: [], zonesWithinKm: null });
  });
});

describe('what the fisherman wishes for', () => {
  it.each([
    ['Which fishing spot has fewer boats?', 'fewer_boats'],
    ['I want a less crowded fishing spot.', 'fewer_boats'],
    ['Malpe alli yav spot alli kammi boats ide?', 'fewer_boats'],
    ['Show the closest fishing zone.', 'nearest'],
    ["I don't want to travel far.", 'nearest'],
    ['Find a fishing zone with lower waves.', 'lower_waves'],
    ['Where should I go fishing today?', 'overall'],
  ])('%s -> %s', (question, wish) => {
    expect(planWithRules(question).prefer).toBe(wish);
  });

  it.each([
    'किस क्षेत्र में नावें कम हैं?',
    'कोणत्या ठिकाणी होड्या कमी आहेत?',
    'কোন এলাকায় নৌকা কম?',
    'எந்த இடத்தில் படகுகள் குறைவு?',
    'ఏ ప్రాంతంలో పడవలు తక్కువ?',
    'ഏത് സ്ഥലത്ത് ബോട്ടുകൾ കുറവാണ്?',
    'ಯಾವ ವಲಯದಲ್ಲಿ ಕಡಿಮೆ ದೋಣಿಗಳಿವೆ?',
    'કયા વિસ્તારમાં હોડીઓ ઓછી છે?',
    'କେଉଁ ଅଞ୍ଚଳରେ ଡଙ୍ଗା କମ୍ ଅଛି?',
  ])('understands "where are there fewer boats" in %s', (question) => {
    const { capabilities, prefer } = planWithRules(question);
    expect(capabilities).toContain('FIND_LESS_CROWDED_PFZ');
    expect(prefer).toBe('fewer_boats');
  });

  it('does not take low waves for a small boat as few boats', () => {
    expect(planWithRules('छोटी नाव के लिए लहरें कम हैं?').capabilities).not.toContain(
      'FIND_LESS_CROWDED_PFZ',
    );
  });

  it('reads a limit on the distance, also when it is said as "not more than"', () => {
    expect(planWithRules('Find a fishing spot within 20 km.').withinKm).toBe(20);
    expect(planWithRules("I don't want to travel more than 30 km.").withinKm).toBe(30);
    // It holds for the same question about another day, and no longer.
    const before = {
      capabilities: ['FIND_PFZ' as const],
      timeframe: 'now' as const,
      window: null,
      zonesShown: 2,
      zonesWithinKm: 30,
    };
    const next = (text: string) => applyFollowUp(planWithRules(text), text, before).plan.withinKm;
    expect(next('What about tomorrow?')).toBe(30);
    expect(next('Only within 40 km')).toBe(40);
    expect(next('Where can I fish near Kochi?')).toBeNull();
  });

  it('does not take "less crowded" for "less time"', () => {
    const { capabilities } = planWithRules('Which zone is less crowded?');
    expect(capabilities).toEqual(['FIND_LESS_CROWDED_PFZ']);
    expect(planWithRules('Which one takes less time?').capabilities).toEqual(['COMPARE_PFZ']);
  });

  it('does not take a question about the risk for one about a zone', () => {
    expect(planWithRules('Is the sea worth the risk today?').capabilities).not.toContain(
      'COMPARE_PFZ',
    );
  });
});

describe('the list shown for another day', () => {
  it('stays the same list for the next question about that day', () => {
    const shown = {
      ...emptyContext(),
      timeframe: 'tomorrow' as const,
      window: null,
      zones: [{ id: 'z', rank: 1, point: { latitude: 13, longitude: 74 } }],
    } as unknown as Parameters<typeof keepsZoneNumbers>[1];
    const ask = (timeframe: 'now' | 'tomorrow') =>
      keepsZoneNumbers(
        { ...planWithRules('Compare these fishing zones.'), timeframe, window: null },
        shown,
      );
    expect(ask('tomorrow')).toBe(true);
    expect(ask('now')).toBe(false);
  });
});
