// @vitest-environment jsdom
/** The trip kept on the phone: what goes in, for how long, and whose it is. */
import {
  soundsLikeEmergency,
  SUPPORTED_LOCALES,
  type CoastalFeature,
  type MarineAlert,
  type PfzAdvisory,
} from '@saagardrishti/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Held } from '@/hooks/useRoutePlanner';
import { setAuthToken, type ForecastResult, type ZoneGeometry } from '@/lib/api';
import { uiText } from '@/lib/i18n';
import { OFFLINE_EN, OFFLINE_KEYS, OFFLINE_TRANSLATIONS } from '@/lib/i18nOffline';
import { answerOffline, type OfflineFacts } from '@/lib/offlineChat';
import {
  boundariesNear,
  forgetTrips,
  hoursAhead,
  packTrip,
  readTrip,
  removeTrip,
  storeTrip,
  TRIP_KEY,
  zoneStillCurrent,
} from '@/lib/offlineTrip';

const NOW = Date.parse('2026-12-23T02:00:00Z');
const HOUR = 3_600_000;
const iso = (hours: number): string => new Date(NOW + hours * HOUR).toISOString();

const warning = (over: Partial<MarineAlert>): MarineAlert =>
  ({
    id: 'w1',
    kind: 'high_wave',
    severity: 'severe',
    headline: 'High waves off Karnataka',
    description: null,
    areas: ['Karnataka'],
    issuedBy: 'INCOIS',
    issuedAt: iso(-3),
    effectiveFrom: null,
    expiresAt: iso(10),
    polygon: [
      [74, 13],
      [75, 13],
      [75, 14],
    ],
    centroid: null,
    sourceId: 'ndma-sachet',
    sourceUrl: null,
    ...over,
  }) as MarineAlert;

const zone = {
  id: 'z1',
  advisoryDate: '2026-12-22',
  lines: [
    [
      [74.4, 13.3],
      [74.5, 13.4],
    ],
  ],
  nearestPoint: { latitude: 13.3, longitude: 74.4 },
  distanceKm: 32,
  bearingDeg: 270,
  description: null,
  geofenceWarning: null,
  activity: { state: 'compared', boats: 14 },
} as unknown as PfzAdvisory;

const option = (id: string) => ({
  id,
  destination: {
    type: 'fishing_zone',
    id: 'z1',
    name: 'fishing zone 1',
    state: null,
    point: { latitude: 13.3, longitude: 74.4 },
    straightLineKm: 32,
    home: false,
  },
  strategy: 'shortest',
  status: 'candidate_for_comparison',
  plan: {
    path: [
      [74.7, 13.35],
      [74.4, 13.3],
    ],
    totalDistanceKm: 34,
    estimatedHours: 2.25,
    assumedSpeedKmh: 15,
    avoided: [],
  },
  reasons: [],
  limitations: [],
  samples: [],
  coverage: 1,
  worst: { level: 'low', waveM: 0.8, swellM: null, windKmh: 12, gustKmh: null },
  exposure: null,
  warnings: [
    { id: 'c', hazardClass: 'community', code: 'x', description: 'Raju saw rocks here' },
    { id: 'o', hazardClass: 'official_warning', code: 'official_warning', description: 'kept' },
  ],
});
const held = {
  assessment: {
    requestId: 'r',
    assessedAt: iso(0),
    expiresAt: iso(1),
    departAt: iso(0),
    mode: 'outbound',
    origin: { latitude: 13.35, longitude: 74.7 },
    departure: { id: 'malpe', name: 'Malpe' },
    speed: { kmh: 15, assumed: true },
    options: [option('a'), option('b')],
    selectedId: 'a',
    selection: { code: 'li_grid', params: {} },
    limitations: [],
    sources: [
      {
        id: 'c',
        name: 'Fishermen',
        url: null,
        role: 'community',
        status: 'checked',
        retrievedAt: iso(0),
        ageSeconds: 0,
      },
    ],
    datasets: [],
  },
  chosenId: 'a',
  trip: { mode: 'outbound' },
  saved: false,
} as unknown as Held;

const harbour = {
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [74.7, 13.35] },
  properties: {
    id: 'malpe',
    name: 'Malpe Fishing Harbour',
    state: 'Karnataka',
    kind: 'fishing_harbour',
  },
} as unknown as CoastalFeature;

const forecast = {
  marine: { hours: [-5, 0, 1, 2, 40].map((h) => ({ time: iso(h), waveHeightM: 1 + h / 10 })) },
  weather: {
    hours: [0, 1, 2].map((h) => ({ time: iso(h), windSpeedKmh: 10 + h, windGustKmh: null })),
  },
  sources: [
    {
      id: 'om',
      name: 'Open-Meteo',
      url: 'https://open-meteo.com',
      status: 'live',
      retrievedAt: iso(-1),
      ageSeconds: 3600,
    },
  ],
} as unknown as ForecastResult;

const pack = (over: Partial<Parameters<typeof packTrip<Held>>[0]> = {}) =>
  packTrip<Held>({
    held,
    harbour,
    zone,
    forecast,
    alerts: [warning({})],
    feed: { status: 'checked', checkedAt: iso(0) },
    zones: [],
    now: NOW,
    ...over,
  });

/** A token as the server makes it: only the middle part is read on the phone. */
const tokenOf = (sub: string): string => `x.${btoa(JSON.stringify({ sub }))}.x`;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  window.localStorage.clear();
  setAuthToken(null);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setAuthToken(null);
});

describe('what is kept', () => {
  it('holds the chosen way only, and nothing that belongs to other fishermen', () => {
    const text = JSON.stringify(pack());
    expect(pack().held.assessment.options.map(({ id }) => id)).toEqual(['a']);
    expect(text).not.toContain('Raju');
    expect(text).not.toContain('"activity"');
    expect(text).not.toContain('Fishermen');
    expect(text).toContain('official_warning');
  });

  it('keeps every reading with its own time, and only hours that lie ahead', () => {
    const trip = pack();
    expect(trip.forecast?.readAt).toBe(iso(-1));
    expect(trip.forecast?.hours.map(({ time }) => time)).toEqual([iso(0), iso(1), iso(2)]);
    expect(trip.warnings.checkedAt).toBe(iso(0));
    expect(trip.warnings.list[0]?.issuedAt).toBe(iso(-3));
    expect(trip.warnings.list[0]?.expiresAt).toBe(iso(10));
  });

  it('never writes that there was no warning when the warnings were not read', () => {
    const trip = pack({ alerts: [], feed: { status: 'unavailable', checkedAt: null } });
    expect(trip.warnings).toEqual({ status: 'unavailable', checkedAt: null, list: [] });
  });

  it('cuts a long boundary to the pieces near the trip, adding no point of its own', () => {
    const path = Array.from({ length: 900 }, (_, i) => [70 + i / 100, 13]);
    const line = { id: 'l', rings: [path], paths: [], name: 'EEZ' } as unknown as ZoneGeometry;
    const [near] = boundariesNear([line], [[74.5, 13.2]]);
    expect(near?.rings).toEqual([]);
    expect(near?.paths).toHaveLength(1);
    expect((near?.paths[0] ?? []).length).toBeLessThan(120);
    for (const point of near?.paths[0] ?? []) expect(path).toContainEqual(point);
    expect(boundariesNear([line], [[90, 20]])).toEqual([]);
  });
});

describe('how long, and for whom', () => {
  it('goes after 24 hours from the check, however it was saved', () => {
    expect(storeTrip(pack())).toBe(true);
    expect(readTrip(NOW + 23 * HOUR)).not.toBeNull();
    expect(readTrip(NOW + 25 * HOUR)).toBeNull();
    expect(window.localStorage.getItem(TRIP_KEY)).toBeNull();
  });

  it('does not make an old advisory newer', () => {
    const old = pack({ zone: { ...zone, advisoryDate: '2026-12-18' } });
    expect(zoneStillCurrent(old.zone as PfzAdvisory, new Date(NOW))).toBe(false);
    expect(zoneStillCurrent(zone, new Date(NOW))).toBe(true);
    expect(hoursAhead(pack(), NOW + 20 * HOUR)).toEqual([]);
  });

  it('shows one account nothing of another, or of nobody signed in', () => {
    storeTrip(pack());
    expect(readTrip(NOW)).not.toBeNull();
    setAuthToken(tokenOf('ann'));
    expect(readTrip(NOW)).toBeNull();
    storeTrip(pack());
    expect(readTrip(NOW)?.owner).toBe('ann');
    setAuthToken(tokenOf('bala'));
    expect(readTrip(NOW)).toBeNull();
    setAuthToken('not a token');
    expect(readTrip(NOW)).toBeNull();
    setAuthToken(null);
    expect(readTrip(NOW)).toBeNull();
  });

  it('takes the trips of an account off the phone when it signs out', () => {
    setAuthToken(tokenOf('ann'));
    storeTrip(pack());
    window.localStorage.setItem('saagardrishti.route', '{}');
    forgetTrips();
    expect(window.localStorage.getItem(TRIP_KEY)).toBeNull();
    expect(window.localStorage.getItem('saagardrishti.route')).toBeNull();
  });

  it('says so when the phone has no room, and reads damaged data as nothing', () => {
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(storeTrip(pack())).toBe(false);
    full.mockRestore();
    window.localStorage.setItem(TRIP_KEY, '{"v":1,');
    expect(readTrip(NOW)).toBeNull();
    removeTrip();
  });
});

describe('questions with no connection', () => {
  const facts = (over: Partial<OfflineFacts> = {}): OfflineFacts => ({
    link: 'device_offline',
    lastAt: iso(-1),
    trip: pack(),
    locale: 'en',
    now: NOW,
    ...over,
  });
  const ask = (question: string, over: Partial<OfflineFacts> = {}) =>
    answerOffline(question, facts(over));
  const t = uiText('en');

  it.each([
    'Is it safe to go now?',
    'Can I go fishing today?',
    'How are the waves?',
    'How is the wind now?',
  ])('%s: never answered from what was saved', (question) => {
    const said = ask(question);
    expect(said).toContain(t('ocSea'));
    expect(said).toContain("You're offline.");
    expect(said).toMatch(/Last updated Wed, 23 Dec/);
    expect(said).not.toMatch(/\d(\.\d)? m\b|km\/h/);
  });

  it.each([
    ['Is there a cyclone now?', 'ocCyclone'],
    ['Any warnings for my area?', 'ocWarnings'],
    ['Where can I fish today?', 'ocZones'],
  ] as const)('%s: cannot be checked', (question, key) => {
    const said = ask(question);
    expect(said).toContain(t(key));
    expect(said).not.toContain('High waves');
  });

  it('answers about the saved trip from the saved trip', () => {
    expect(ask('Show my saved trip')).toMatch(/Malpe Fishing Harbour.*34 km/);
    expect(ask('Show my saved route')).toContain('has not been checked again');
    expect(ask('Where was my fishing zone?')).toContain('34 km');
    expect(ask('How far was the selected zone?')).toContain('34 km');
    expect(ask('Where is my departure harbour?')).toContain('Malpe Fishing Harbour');
    expect(ask('What was the last weather update?')).toMatch(/Forecast read.*waves up to 1\.2 m/);
    expect(ask('What was the last warning?')).toContain('High waves off Karnataka');
    expect(ask('When was this information updated?')).toContain('Last updated');
    expect(ask('Am I online?')).toContain("You're offline.");
  });

  it('marks a warning that has ended, and a forecast that is over', () => {
    const later = NOW + 20 * HOUR;
    expect(ask('What was the last warning?', { now: later })).toContain('ended');
    expect(ask('What was the last weather update?', { now: later })).toContain(
      t('offForecastOver'),
    );
  });

  it('says when nothing is saved, and when it is the server that does not answer', () => {
    expect(ask('Show my saved trip', { trip: null })).toContain(t('ocNoTrip'));
    const said = ask('Is it safe to go now?', { link: 'server_down' });
    expect(said).toContain("can't be reached");
    expect(said).not.toContain("You're offline");
  });

  it('understands the other languages by the same rules', () => {
    const say = (locale: string, key: (typeof OFFLINE_KEYS)[number]) => uiText(locale)(key);
    expect(ask('ಈಗ ಸಮುದ್ರಕ್ಕೆ ಹೋಗಬಹುದಾ?', { locale: 'kn' })).toContain(say('kn', 'ocSea'));
    expect(ask('ಚಂಡಮಾರುತ ಇದೆಯಾ?', { locale: 'kn' })).toContain(say('kn', 'ocCyclone'));
    expect(ask('ಉಳಿಸಿದ ಪ್ರಯಾಣ ತೋರಿಸಿ', { locale: 'kn' })).toContain(say('kn', 'offRoute'));
    expect(ask('இப்போது கடலுக்குப் போகலாமா?', { locale: 'ta' })).toContain(say('ta', 'ocSea'));
    expect(ask('புயல் வருகிறதா?', { locale: 'ta' })).toContain(say('ta', 'ocCyclone'));
    expect(ask('சேமித்த பயணத்தைக் காட்டு', { locale: 'ta' })).toContain(say('ta', 'offRoute'));
  });

  it('leaves an emergency to the emergency rules', () => {
    expect(soundsLikeEmergency('my boat is sinking')).toBe(true);
  });
});

describe('the wording', () => {
  it.each(SUPPORTED_LOCALES.map(({ code }) => code))(
    'is there in full, with its figures, in %s',
    (locale) => {
      const table = locale === 'en' ? OFFLINE_EN : OFFLINE_TRANSLATIONS[locale];
      const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
      for (const key of OFFLINE_KEYS) {
        expect(table?.[key], `${locale} ${key}`).toBeTruthy();
        expect(holes(table?.[key] ?? ''), `${locale} ${key}`).toEqual(holes(OFFLINE_EN[key]));
      }
    },
  );
});
