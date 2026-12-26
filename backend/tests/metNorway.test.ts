import type { AgentFindings, WeatherForecast } from '@saagardrishti/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/db/pool', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/db/pool')>()),
  query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
}));

const settings = vi.hoisted(() => ({ contact: 'https://example.test' as string | null }));
vi.mock('../src/config/env', async (importOriginal) => {
  const { env } = await importOriginal<typeof import('../src/config/env')>();
  const sources = Object.defineProperty({ ...env.sources }, 'metNorwayContact', {
    get: () => settings.contact,
  });
  return { env: { ...env, sources } };
});

import { thunderRead, verdictFor } from '../src/agents/conversation';
import { clearMemoryCache } from '../src/datasources/cache';
import { parseMetNorway } from '../src/datasources/metNorway';
import { fetchWeatherForecast } from '../src/datasources/openMeteo';
import { assessRisk } from '../src/services/riskService';
import { summariseForecast } from '../src/services/safetyEvaluation';

/** Replies in MET Norway's shape, as received for Malpe on 26 Dec 2026; the values are made up. */
const MALPE = { latitude: 13.3512, longitude: 74.6987 };
const START = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const at = (hour: number): string => new Date(START + hour * 3_600_000).toISOString();

const entry = (hour: number, windMs: number, symbol = 'cloudy') => ({
  time: at(hour).replace('.000Z', 'Z'),
  data: {
    instant: {
      details: { air_temperature: 28, wind_from_direction: 336.4, wind_speed: windMs },
    },
    next_1_hours: { summary: { symbol_code: symbol }, details: { precipitation_amount: 0.2 } },
  },
});
const reply = (series: unknown[] = [entry(0, 5), entry(1, 6)], unit = 'm/s') => ({
  type: 'Feature',
  properties: { meta: { units: { wind_speed: unit } }, timeseries: series },
});
const openMeteo = {
  latitude: 13.4,
  longitude: 74.7,
  hourly: { time: [at(0)], wind_speed_10m: [14], wind_gusts_10m: [20], weather_code: [1] },
};
const LIMIT = {
  error: true,
  reason: 'Daily API request limit exceeded. Please try again tomorrow.',
};

/** Each service answers with what it is given; a number is an HTTP status. */
function serve(own: object | number, backup: object | number, headers = {}) {
  const fetched = vi.fn(async (input: string | URL, _init?: RequestInit) => {
    const what = String(input).includes('met.no') ? backup : own;
    return typeof what === 'number'
      ? new Response(JSON.stringify(LIMIT), { status: what })
      : new Response(JSON.stringify(what), { headers });
  });
  vi.stubGlobal('fetch', fetched);
  const to = (host: string) => fetched.mock.calls.filter(([url]) => String(url).includes(host));
  return { met: () => to('met.no'), own: () => to('open-meteo') };
}

beforeEach(() => {
  clearMemoryCache();
  settings.contact = 'https://example.test';
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('reading MET Norway', () => {
  it('turns m/s into km/h and leaves what it does not give unread', () => {
    const { hours, summary } = parseMetNorway(reply(), MALPE);
    expect(hours[1]).toEqual({
      time: at(1),
      temperatureC: 28,
      windSpeedKmh: 21.6,
      windGustKmh: null,
      windDirectionDeg: 336.4,
      precipitationMm: 0.2,
      visibilityM: null,
      weatherCode: null,
    });
    expect(summary).toEqual({
      maxWindSpeedKmh: 21.6,
      maxWindGustKmh: null,
      totalPrecipitationMm: 0.4,
      minVisibilityM: null,
    });
  });

  it('uses thunder it names, and leaves out the steps six hours apart', () => {
    const later = { ...entry(8, 30), data: { instant: { details: { wind_speed: 30 } } } };
    const read = parseMetNorway(reply([entry(0, 5, 'rainandthunder'), later]), MALPE);
    expect(read.hours.map(({ weatherCode }) => weatherCode)).toEqual([95]);
    expect(read.summary.maxWindSpeedKmh).toBe(18);
  });

  it.each([
    ['another unit', reply([entry(0, 5)], 'knots')],
    ['no hours', reply([])],
    ['no wind', reply([{ ...entry(0, 5), data: { next_1_hours: {} } }])],
    ['something else', { hello: 1 }],
    ['nothing', null],
  ])('rejects %s', (_, raw) => {
    expect(() => parseMetNorway(raw, MALPE)).toThrow();
  });
});

describe('when it is asked', () => {
  it('is not asked while Open-Meteo answers', async () => {
    const { met } = serve(openMeteo, reply());
    expect((await fetchWeatherForecast(MALPE)).source.id).toBe('open-meteo-forecast');
    expect(met()).toHaveLength(0);
  });

  it('answers when Open-Meteo refuses, by its own name, with the contact it asks for', async () => {
    const { met, own } = serve(429, reply());
    const outcome = await fetchWeatherForecast(MALPE);
    expect(outcome).toMatchObject({
      ok: true,
      value: { sourceId: 'met-norway', summary: { maxWindSpeedKmh: 21.6 } },
      source: { id: 'met-norway', status: 'live', note: expect.stringContaining('no gusts') },
    });
    const [[url, init]] = met() as [[string, RequestInit]];
    expect(url).toContain('lat=13.35&lon=74.7');
    expect(init.headers).toMatchObject({ 'User-Agent': 'SaagarDrishti/1.0 https://example.test' });

    // Neither is asked again for the next question.
    await fetchWeatherForecast(MALPE);
    expect([met().length, own().length]).toEqual([1, 1]);
  });

  it('is off, and nothing is sent, without a contact', async () => {
    settings.contact = null;
    const { met } = serve(429, reply());
    expect(await fetchWeatherForecast(MALPE)).toMatchObject({
      ok: false,
      source: { reason: 'busy' },
    });
    expect(met()).toHaveLength(0);
  });

  it('leaves the wind unread when both fail', async () => {
    serve(429, 503);
    expect(await fetchWeatherForecast(MALPE)).toMatchObject({
      ok: false,
      source: { id: 'open-meteo-forecast', status: 'unavailable' },
    });
  });

  it.each([
    [2, 'open-meteo-forecast'],
    [7, 'met-norway'],
  ])('with a copy of Open-Meteo %i hours old it uses %s', async (hours, id) => {
    serve(openMeteo, reply());
    await fetchWeatherForecast(MALPE);
    vi.useFakeTimers({ now: Date.now() + hours * 3_600_000, toFake: ['Date'] });
    serve(429, reply());
    expect((await fetchWeatherForecast(MALPE)).source.id).toBe(id);
  });

  it('keeps a reply until its own Expires, when that is later than three hours', async () => {
    const expires = new Date(Date.now() + 5 * 3_600_000).toUTCString();
    const { met } = serve(429, reply(), { expires });
    await fetchWeatherForecast(MALPE);
    vi.useFakeTimers({ now: Date.now() + 4 * 3_600_000, toFake: ['Date'] });
    await fetchWeatherForecast(MALPE);
    expect(met()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2 * 3_600_000);
    await fetchWeatherForecast(MALPE);
    expect(met()).toHaveLength(2);
  });
});

describe('what is said with it', () => {
  const findingsWith = (weather: WeatherForecast): AgentFindings => {
    const seen = {
      marine: { summary: { maxWaveHeightM: 0.4 }, hours: [] },
      weather,
      alertFeed: { status: 'checked' },
      alerts: [],
      cyclones: [],
    } as unknown as AgentFindings;
    return { ...seen, risk: assessRisk(seen) };
  };
  const light = parseMetNorway(reply([entry(0, 3)]), MALPE);

  it('never calls the sea calm: the gusts were not read', () => {
    const findings = findingsWith(light);
    expect(findings.risk).toMatchObject({ level: 'low', incomplete: true });
    expect(verdictFor('en', findings)).toBe(
      "I can't recommend going out yet. Ask your harbour before you go.",
    );
    // The same day with the gusts read is a calm one.
    const read = { ...light, summary: { ...light.summary, maxWindGustKmh: 15 } };
    expect(findingsWith(read).risk?.incomplete).toBe(false);
    expect(verdictFor('en', findingsWith(read))).toBe('The forecast looks good.');
  });

  it('warns of a strong wind, by its own name', () => {
    const strong = parseMetNorway(reply([entry(0, 14)]), MALPE);
    expect(findingsWith(strong).risk).toMatchObject({
      level: 'high',
      factors: expect.arrayContaining([
        expect.objectContaining({ id: 'wind_speed', sourceId: 'met-norway' }),
      ]),
    });
    expect(summariseForecast(null, strong, new Date(START), 12, null).windSourceId).toBe(
      'met-norway',
    );
  });

  it('does not take its silence for "no thunderstorm"', () => {
    expect(thunderRead(findingsWith(light))).toBe(false);
    const storm = parseMetNorway(reply([entry(0, 3, 'heavyrainandthunder')]), MALPE);
    expect(thunderRead(findingsWith(storm))).toBe(true);
  });
});
