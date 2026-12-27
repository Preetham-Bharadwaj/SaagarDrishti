import {
  asksHarbour,
  assessTrip,
  durationText,
  tripDeparture,
  tripHour,
  withoutConnection,
  withRoute,
  zoneStanding,
  type TripFacts,
} from '@saagardrishti/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/db/pool', () => ({ query: vi.fn().mockResolvedValue({ rows: [] }) }));

import { clearMemoryCache } from '../src/datasources/cache';
import { fetchJson } from '../src/datasources/httpClient';
import { hourFor } from '../src/services/oceanFieldService';

const facts = (over: Partial<TripFacts> = {}): TripFacts => ({
  advisory: 'current',
  zone: { id: 'z1', rank: 1, nearest: true, check: 'full', candidate: true, against: false },
  sea: 'low',
  seaComplete: true,
  feedRead: true,
  bulletinRead: true,
  stayAshore: false,
  route: 'candidate_for_comparison',
  ...over,
});

describe('the one judgement of a trip', () => {
  it('recommends only what was checked through and through', () => {
    expect(assessTrip(facts()).verdict).toBe('recommended');
    for (const missing of [
      { feedRead: false },
      { bulletinRead: false },
      { seaComplete: false },
      { sea: 'unknown' },
      { route: 'insufficient_evidence' },
      { route: 'not_checked' },
      { route: 'checking' },
    ] as const) {
      const trip = assessTrip(facts(missing));
      expect(trip.verdict).toBe('not_verified');
      expect(zoneStanding(trip, 'z1')).not.toBe('recommended');
    }
  });

  it('lets a warning or rough water win over everything that was read', () => {
    expect(assessTrip(facts({ stayAshore: true })).verdict).toBe('not_advised');
    expect(assessTrip(facts({ sea: 'high' })).verdict).toBe('not_advised');
    expect(assessTrip(facts({ route: 'excluded' })).verdict).toBe('not_advised');
  });

  it('tells a line that was measured from a way that was checked', () => {
    // Each of these has a length and a time, and none of them is a go-ahead.
    for (const [route, gap] of [
      ['line_only', 'route_sea'],
      ['outdated', 'route_outdated'],
      ['saved', 'route_saved'],
    ] as const) {
      const trip = assessTrip(facts({ route }));
      expect(trip.verdict).toBe('not_verified');
      expect(trip.gaps).toEqual([gap]);
      expect(trip.gaps).not.toContain('route_unchecked');
      expect(zoneStanding(trip, 'z1')).toBe('route_not_verified');
    }
    expect(assessTrip(facts({ route: 'not_checked' })).gaps).toEqual(['route_unchecked']);
  });

  it('asks the harbour first on a calm day only while nothing else is missing', () => {
    const calm = facts({ bulletinRead: false, calmAskHarbour: true });
    expect(asksHarbour(assessTrip(calm))).toBe(true);
    expect(asksHarbour(withRoute(assessTrip(calm), 'checking'))).toBe(true);
    expect(asksHarbour(assessTrip(facts({ bulletinRead: false })))).toBe(false);
    for (const worse of [
      { feedRead: false },
      { stayAshore: true },
      { sea: 'high' },
      { route: 'insufficient_evidence' },
      { route: 'excluded' },
      { route: 'saved' },
    ] as const) {
      expect(asksHarbour(assessTrip({ ...calm, ...worse })), JSON.stringify(worse)).toBe(false);
    }
    expect(asksHarbour(withoutConnection(assessTrip(calm)))).toBe(false);
  });

  it('lets no go-ahead stand without a connection, and every "no"', () => {
    const offline = withoutConnection(assessTrip(facts()));
    expect(offline.verdict).toBe('not_verified');
    expect(offline.gaps[0]).toBe('offline');
    expect(zoneStanding(offline, 'z1')).not.toBe('recommended');
    expect(withoutConnection(assessTrip(facts({ stayAshore: true }))).verdict).toBe('not_advised');
    expect(withoutConnection(assessTrip(facts({ sea: 'high' }))).verdict).toBe('not_advised');
    expect(withoutConnection(assessTrip(facts({ zone: null }))).verdict).toBe('no_zone');
  });

  it('follows the route once it has been looked at', () => {
    const before = assessTrip(facts({ route: 'not_checked' }));
    expect(zoneStanding(withRoute(before, 'candidate_for_comparison'), 'z1')).toBe('recommended');
    expect(zoneStanding(withRoute(before, 'insufficient_evidence'), 'z1')).toBe(
      'route_not_verified',
    );
    expect(zoneStanding(withRoute(before, 'excluded'), 'z1')).toBe('not_suggested');
    expect(zoneStanding(before, 'another')).toBeNull();
  });
});

describe('the hour everything is read for', () => {
  const now = new Date('2026-12-19T10:00:00Z');
  const tomorrow = { fromIso: '2026-12-19T18:30:00Z', toIso: '2026-12-20T18:30:00Z' };

  it('is noon in India for a whole later day, and now for today', () => {
    expect(tripHour(tomorrow, now)).toBe('2026-12-20T06:30:00.000Z');
    expect(tripHour({ fromIso: now.toISOString(), toIso: tomorrow.fromIso }, now)).toBeNull();
  });

  it('has the boat leave on the day that was asked about', () => {
    expect(tripDeparture(tomorrow, now)).toEqual({
      at: '2026-12-19T23:30:00.000Z',
      assumed: true,
    });
    expect(tripDeparture(null, now)).toBeNull();
  });

  it('is never filled in with another day', () => {
    const today = [{ time: '2026-12-19T10:00:00Z' }, { time: '2026-12-19T11:00:00Z' }];
    expect(hourFor(today, now)).toBe(today[0]);
    expect(hourFor(today, new Date('2026-12-20T06:30:00Z'))).toBeNull();
  });
});

describe('how long it takes, in words', () => {
  it('is said in hours and minutes', () => {
    expect(durationText(6.8, 'en')).toBe('6 hours 48 minutes');
    expect(durationText(0.8, 'en')).toBe('48 minutes');
    expect(durationText(1, 'en')).toBe('1 hour');
    for (const locale of ['hi', 'mr', 'bn', 'ta', 'te', 'ml', 'kn', 'gu', 'or']) {
      expect(durationText(6.8, locale)).toMatch(/^6 .+ 48 .+$/);
      expect(durationText(6.8, locale)).not.toMatch(/hour|minute/);
    }
  });
});

describe('one provider asked by several agents', () => {
  const ask = (key: string) =>
    fetchJson({
      sourceId: 'open-meteo-marine',
      url: 'http://provider.test/',
      cacheKey: key,
      retries: 0,
      parse: (raw) => raw,
    });
  beforeEach(() => clearMemoryCache());
  afterEach(() => {
    vi.unstubAllGlobals();
    clearMemoryCache();
  });

  it('is asked once, and everyone gets the answer', async () => {
    const fetch = vi.fn(async () => new Response('{"a":1}'));
    vi.stubGlobal('fetch', fetch);
    const both = await Promise.all([ask('same'), ask('same')]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(both.every((outcome) => outcome.ok)).toBe(true);
  });

  it('is not asked again straight after it failed, and the failure is still said', async () => {
    const fetch = vi.fn(async () => new Response('', { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    expect((await ask('refused')).ok).toBe(false);
    expect((await ask('refused')).ok).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
