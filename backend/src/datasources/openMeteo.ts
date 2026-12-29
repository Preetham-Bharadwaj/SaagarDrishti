import type {
  GeoPoint,
  MarineForecast,
  MarineHour,
  WeatherForecast,
  WeatherHour,
} from '@saagardrishti/shared';

import { cacheGet, cacheGetMany, cacheGetStale, cacheSet } from './cache';
import { buildUrl, fetchJson, type FetchOutcome } from './httpClient';
import { fetchMetNorway } from './metNorway';
import { buildSourceRef } from './sourceRegistry';
import { env } from '../config/env';
import { haversineKm, roundTo } from '../utils/geo';
import { noteTiming } from '../utils/turnTiming';

/**
 * Open-Meteo returns parallel arrays keyed by variable name, and genuinely
 * returns nulls for variables a model does not cover at a given point — see
 * open-meteo/open-meteo#1364. Every value is therefore treated as nullable all
 * the way through; a missing swell reading must never become a zero.
 */
interface OpenMeteoResponse {
  latitude: number;
  longitude: number;
  timezone?: string;
  utc_offset_seconds?: number;
  hourly?: Record<string, Array<number | null> | string[] | undefined>;
}

function isOpenMeteoResponse(raw: unknown): raw is OpenMeteoResponse {
  if (typeof raw !== 'object' || raw === null) {
    return false;
  }
  const value = raw as Partial<OpenMeteoResponse>;
  return typeof value.latitude === 'number' && typeof value.longitude === 'number';
}

function parseOrThrow(raw: unknown): OpenMeteoResponse {
  if (!isOpenMeteoResponse(raw)) {
    throw new Error('Unexpected Open-Meteo response shape');
  }
  return raw;
}

/**
 * Hourly times as real instants.
 *
 * With `timezone=auto` Open-Meteo answers in the point's local time with no
 * offset on it ("2026-05-20T06:00"). Parsed as they are, such times mean
 * whatever zone the server runs in, so "tomorrow morning" came out five and a
 * half hours wrong on a host set to UTC.
 */
function times(response: OpenMeteoResponse): string[] {
  const value = response.hourly?.time;
  if (!Array.isArray(value)) {
    return [];
  }
  const offsetMs = (response.utc_offset_seconds ?? 0) * 1000;
  return (value as string[]).map((time) => {
    const local = Date.parse(/Z|[+-]\d\d:\d\d$/.test(time) ? time : `${time}Z`);
    return Number.isNaN(local) ? time : new Date(local - offsetMs).toISOString();
  });
}

function numbersAt(response: OpenMeteoResponse, key: string, index: number): number | null {
  const series = response.hourly?.[key];
  if (!Array.isArray(series)) {
    return null;
  }
  const value = series[index];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function maxOf(values: Array<number | null>): number | null {
  const present = values.filter((value): value is number => value !== null);
  return present.length === 0 ? null : roundTo(Math.max(...present), 2);
}

function meanOf(values: Array<number | null>): number | null {
  const present = values.filter((value): value is number => value !== null);
  if (present.length === 0) {
    return null;
  }
  return roundTo(present.reduce((sum, value) => sum + value, 0) / present.length, 2);
}

function sumOf(values: Array<number | null>): number | null {
  const present = values.filter((value): value is number => value !== null);
  return present.length === 0
    ? null
    : roundTo(
        present.reduce((sum, value) => sum + value, 0),
        2,
      );
}

function minOf(values: Array<number | null>): number | null {
  const present = values.filter((value): value is number => value !== null);
  return present.length === 0 ? null : roundTo(Math.min(...present), 2);
}

const MARINE_VARIABLES = [
  'wave_height',
  'wave_direction',
  'wave_period',
  'wind_wave_height',
  'swell_wave_height',
  'swell_wave_period',
  'sea_surface_temperature',
  'ocean_current_velocity',
  'ocean_current_direction',
].join(',');

const WEATHER_VARIABLES = [
  'temperature_2m',
  'wind_speed_10m',
  'wind_gusts_10m',
  'wind_direction_10m',
  'precipitation',
  'visibility',
  'weather_code',
].join(',');

/**
 * The forecast is asked for over the water. Left out, the service picks the land
 * beside a harbour, where the wind is weaker: 6 km/h at Malpe with 13 on the sea,
 * 12 at Jakhau with 21 (26 December 2026). Where there is no sea near a point it
 * answers with the nearest cell it has. The wave model has only sea.
 */
const OVER_SEA = { cell_selection: 'sea' } as const;

/**
 * How long an answer waits for these forecasts. They come in a second or two. A service
 * that takes requests and never replies used to hold the answer past its own time limit,
 * so that neither the backup nor the copy from before was ever reached.
 */
const PATIENCE_MS = 8_000;

function cacheKey(prefix: string, location: GeoPoint, days: number): string {
  // Round to ~1 km so nearby requests share a cache entry.
  return `${prefix}:${location.latitude.toFixed(2)}:${location.longitude.toFixed(2)}:${days}`;
}

export async function fetchMarineForecast(
  location: GeoPoint,
  forecastDays = 3,
): Promise<FetchOutcome<MarineForecast>> {
  const url = buildUrl(env.sources.openMeteoMarineUrl, {
    latitude: roundTo(location.latitude, 4),
    longitude: roundTo(location.longitude, 4),
    hourly: MARINE_VARIABLES,
    timezone: 'auto',
    forecast_days: forecastDays,
  });

  return fetchJson<MarineForecast>({
    sourceId: 'open-meteo-marine',
    url,
    places: 1,
    patienceMs: PATIENCE_MS,
    cacheKey: cacheKey('om-marine-swell', location, forecastDays),
    ttlSeconds: 1800,
    parse: toMarineForecast,
  });
}

function toMarineForecast(raw: unknown): MarineForecast {
  const response = parseOrThrow(raw);
  const timeline = times(response);

  const hours: MarineHour[] = timeline.map((time, index) => ({
    time,
    waveHeightM: numbersAt(response, 'wave_height', index),
    waveDirectionDeg: numbersAt(response, 'wave_direction', index),
    wavePeriodS: numbersAt(response, 'wave_period', index),
    windWaveHeightM: numbersAt(response, 'wind_wave_height', index),
    swellWaveHeightM: numbersAt(response, 'swell_wave_height', index),
    swellPeriodS: numbersAt(response, 'swell_wave_period', index),
    seaSurfaceTemperatureC: numbersAt(response, 'sea_surface_temperature', index),
    currentVelocityKmh: numbersAt(response, 'ocean_current_velocity', index),
    currentDirectionDeg: numbersAt(response, 'ocean_current_direction', index),
  }));

  if (hours.length === 0) {
    throw new Error('Open-Meteo marine response contained no hourly data');
  }

  return {
    location: { latitude: response.latitude, longitude: response.longitude },
    timezone: response.timezone ?? 'UTC',
    hours,
    summary: {
      maxWaveHeightM: maxOf(hours.map((hour) => hour.waveHeightM)),
      maxSwellHeightM: maxOf(hours.map((hour) => hour.swellWaveHeightM)),
      meanSeaSurfaceTemperatureC: meanOf(hours.map((hour) => hour.seaSurfaceTemperatureC)),
    },
  };
}

/** Up to this age, Open-Meteo's own copy says more than the backup: it has the gusts. */
const OWN_COPY_SECONDS = 6 * 3600;
/** A copy younger than this is as good as new: its age is not worth a sentence. */
const AS_NEW_SECONDS = 3600;

/**
 * Open-Meteo refuses for the rest of a day once its free limit is used up, and an
 * address shared with others reaches it without our doing. So the wind at every
 * harbour is read ahead, in one request, while it answers.
 */
const HARBOUR_COPY_SECONDS = 3 * 3600;
/** Gusts forecast longer ago than this are not told of any more. */
const GUSTS_MAX_AGE_SECONDS = 12 * 3600;
const HARBOUR_COPY_DAYS = 4;
/** The wind forecast's own cells are about this wide. */
const HARBOUR_REACH_KM = 25;
const HARBOURS_READ = 'om-harbour-wind:all';
let harbours: readonly GeoPoint[] = [];

const harbourKey = (point: GeoPoint): string =>
  cacheKey('om-harbour-wind', point, HARBOUR_COPY_DAYS);

/** For the background job. Asks at most once in three hours, or after a refusal. */
export async function readHarbourWinds(points: readonly GeoPoint[]): Promise<void> {
  harbours = points;
  if (points.length === 0 || (await cacheGet(HARBOURS_READ))) return;
  const outcome = await fetchJson<WeatherForecast[]>({
    sourceId: 'open-meteo-forecast',
    url: buildUrl(env.sources.openMeteoForecastUrl, {
      latitude: points.map(({ latitude }) => roundTo(latitude, 4)).join(','),
      longitude: points.map(({ longitude }) => roundTo(longitude, 4)).join(','),
      hourly: WEATHER_VARIABLES,
      ...OVER_SEA,
      timezone: 'GMT',
      forecast_days: HARBOUR_COPY_DAYS,
    }),
    cacheKey: HARBOURS_READ,
    ttlSeconds: HARBOUR_COPY_SECONDS,
    // Each harbour is stored by itself, below.
    persist: false,
    allowStale: false,
    parse: (raw) => {
      const list = (Array.isArray(raw) ? raw : [raw]).map(toWeatherForecast);
      if (list.length !== points.length) {
        throw new Error('Open-Meteo answered for a different number of places');
      }
      return list;
    },
  });
  if (!outcome.ok) return;
  for (const [index, point] of points.entries()) {
    void cacheSet(
      harbourKey(point),
      'open-meteo-forecast',
      outcome.value[index],
      HARBOUR_COPY_SECONDS,
    );
  }
}

type Copy = { value: WeatherForecast; fetchedAt: Date };

/** The copy read ahead for the harbour here, if it is recent enough. */
async function harbourCopy(location: GeoPoint): Promise<Copy | null> {
  const [near] = harbours
    .map((point) => ({ point, km: haversineKm(location, point) }))
    .filter(({ km }) => km <= HARBOUR_REACH_KM)
    .sort((a, b) => a.km - b.km);
  const copy = near ? await cacheGetStale<WeatherForecast>(harbourKey(near.point)) : null;
  return copy && Date.now() - copy.fetchedAt.getTime() <= GUSTS_MAX_AGE_SECONDS * 1000
    ? copy
    : null;
}

/**
 * The backup's newer wind with the gusts, thunder and visibility of Open-Meteo's
 * earlier forecast. Where the wind is now expected stronger than it was then, the
 * gust is raised by as much. An hour the copy does not cover leaves all gusts
 * unread: a peak taken from some of the hours could miss the worst one.
 */
export function withEarlierGusts(newer: WeatherForecast, copy: Copy): WeatherForecast {
  const earlier = new Map(copy.value.hours.map((hour) => [Date.parse(hour.time), hour]));
  const hours: WeatherHour[] = [];
  for (const hour of newer.hours) {
    const then = earlier.get(Date.parse(hour.time));
    if (then?.windGustKmh == null || then.windSpeedKmh === null || hour.windSpeedKmh === null) {
      return newer;
    }
    const risen = Math.max(0, hour.windSpeedKmh - then.windSpeedKmh);
    hours.push({
      ...hour,
      windGustKmh: roundTo(Math.max(then.windGustKmh + risen, hour.windSpeedKmh), 1),
      visibilityM: hour.visibilityM ?? then.visibilityM,
      weatherCode: hour.weatherCode ?? then.weatherCode,
    });
  }
  return {
    ...newer,
    hours,
    gustsReadAt: copy.fetchedAt.toISOString(),
    summary: {
      ...newer.summary,
      maxWindGustKmh: maxOf(hours.map((hour) => hour.windGustKmh)),
      minVisibilityM: minOf(hours.map((hour) => hour.visibilityM)),
    },
  };
}

/** Open-Meteo's own copy, with the time it was read when that is a while ago. */
const datedOwn = (own: Extract<FetchOutcome<WeatherForecast>, { ok: true }>): typeof own =>
  own.source.retrievedAt && (own.source.ageSeconds ?? 0) > AS_NEW_SECONDS
    ? { ...own, value: { ...own.value, gustsReadAt: own.source.retrievedAt } }
    : own;

/**
 * Open-Meteo, or while it cannot be read MET Norway (`metNorway.ts`), with the
 * gusts of the last forecast Open-Meteo gave. An older copy of Open-Meteo's is
 * still used when the backup cannot be read either.
 */
export async function fetchWeatherForecast(
  location: GeoPoint,
  forecastDays = 3,
): Promise<FetchOutcome<WeatherForecast>> {
  const first = await fetchOpenMeteoWeather(location, forecastDays);
  if (first.ok && (first.source.ageSeconds ?? 0) <= OWN_COPY_SECONDS) return datedOwn(first);
  const [backup, kept] = await Promise.all([fetchMetNorway(location), harbourCopy(location)]);
  const own =
    first.ok && first.source.retrievedAt && (first.source.ageSeconds ?? 0) <= GUSTS_MAX_AGE_SECONDS
      ? { value: first.value, fetchedAt: new Date(first.source.retrievedAt) }
      : null;
  const copy = own && (!kept || own.fetchedAt >= kept.fetchedAt) ? own : kept;
  if (!backup?.ok) {
    if (first.ok || !copy) return first.ok ? datedOwn(first) : first;
    return datedOwn({
      ok: true,
      value: copy.value,
      source: buildSourceRef({
        id: 'open-meteo-forecast',
        status: 'cached',
        retrievedAt: copy.fetchedAt,
        reason: first.source.reason,
        note: 'This is the copy we read before.',
      }),
    });
  }
  const older = first.ok && (backup.source.ageSeconds ?? 0) >= (first.source.ageSeconds ?? 0);
  if (older) return datedOwn(first);
  if (!copy) return backup;
  const value = withEarlierGusts(backup.value, copy);
  if (!value.gustsReadAt) return backup;
  const note = `Used because Open-Meteo could not be read. The gusts are from Open-Meteo's forecast read at ${value.gustsReadAt}.`;
  return { ...backup, value, source: { ...backup.source, note } };
}

async function fetchOpenMeteoWeather(
  location: GeoPoint,
  forecastDays: number,
): Promise<FetchOutcome<WeatherForecast>> {
  const url = buildUrl(env.sources.openMeteoForecastUrl, {
    latitude: roundTo(location.latitude, 4),
    longitude: roundTo(location.longitude, 4),
    hourly: WEATHER_VARIABLES,
    ...OVER_SEA,
    timezone: 'auto',
    forecast_days: forecastDays,
  });

  return fetchJson<WeatherForecast>({
    sourceId: 'open-meteo-forecast',
    url,
    places: 1,
    patienceMs: PATIENCE_MS,
    cacheKey: cacheKey('om-weather-sea', location, forecastDays),
    ttlSeconds: 1800,
    parse: toWeatherForecast,
  });
}

function toWeatherForecast(raw: unknown): WeatherForecast {
  const response = parseOrThrow(raw);
  const timeline = times(response);

  const hours: WeatherHour[] = timeline.map((time, index) => ({
    time,
    temperatureC: numbersAt(response, 'temperature_2m', index),
    windSpeedKmh: numbersAt(response, 'wind_speed_10m', index),
    windGustKmh: numbersAt(response, 'wind_gusts_10m', index),
    windDirectionDeg: numbersAt(response, 'wind_direction_10m', index),
    precipitationMm: numbersAt(response, 'precipitation', index),
    visibilityM: numbersAt(response, 'visibility', index),
    weatherCode: numbersAt(response, 'weather_code', index),
  }));

  if (hours.length === 0) {
    throw new Error('Open-Meteo forecast response contained no hourly data');
  }

  return {
    location: { latitude: response.latitude, longitude: response.longitude },
    timezone: response.timezone ?? 'UTC',
    hours,
    summary: {
      maxWindSpeedKmh: maxOf(hours.map((hour) => hour.windSpeedKmh)),
      maxWindGustKmh: maxOf(hours.map((hour) => hour.windGustKmh)),
      totalPrecipitationMm: sumOf(hours.map((hour) => hour.precipitationMm)),
      minVisibilityM: minOf(hours.map((hour) => hour.visibilityM)),
    },
  };
}

/**
 * Restricts a forecast to the hours inside a window, for "tomorrow" style
 * questions. Empty when the forecast does not reach that far: returning the
 * hours it does have would quote today's sea as tomorrow's.
 */
export function sliceHours<T extends { time: string }>(
  hours: T[],
  fromIso: string,
  toIso: string,
): T[] {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (Number.isNaN(from) || Number.isNaN(to)) {
    return hours;
  }
  return hours.filter((hour) => {
    const t = Date.parse(hour.time);
    return !Number.isNaN(t) && t >= from && t <= to;
  });
}

/** The ~11 km cell a point's forecast is shared by; finer than the wave model. */
export const forecastCell = (point: GeoPoint): GeoPoint => ({
  latitude: roundTo(point.latitude, 1),
  longitude: roundTo(point.longitude, 1),
});

/**
 * One kind of forecast for many places, in a single request.
 *
 * Open-Meteo takes a list of coordinates, so comparing four routes costs two
 * requests instead of fifty. Each place is cached on its own: the next boat
 * along the same water reuses it. The result lines up with `points`; null
 * means that place could not be read.
 */
async function fetchMany<T>(
  points: readonly GeoPoint[],
  days: number,
  feed: {
    sourceId: 'open-meteo-marine' | 'open-meteo-forecast';
    url: string;
    variables: string;
    /** Anything else the request needs; it is part of what is stored. */
    extra?: Readonly<Record<string, string>>;
    parse: (raw: unknown) => T;
  },
): Promise<Array<FetchOutcome<T>>> {
  const cells = points.map(forecastCell);
  const kind = ['route', ...Object.values(feed.extra ?? {})].join('-');
  const keyOf = (cell: GeoPoint): string => cacheKey(`${feed.sourceId}-${kind}`, cell, days);
  const wanted = new Map(cells.map((cell) => [keyOf(cell), cell]));
  const read = new Map<string, FetchOutcome<T>>();

  const lookedUp = Date.now();
  for (const [key, hit] of await cacheGetMany<T>([...wanted.keys()])) {
    noteTiming('provider', feed.sourceId, hit.tier ?? 'stored', lookedUp);
    read.set(key, {
      ok: true,
      value: hit.value,
      source: buildSourceRef({ id: feed.sourceId, status: 'live', retrievedAt: hit.fetchedAt }),
    });
  }
  const missing = [...wanted].filter(([key]) => !read.has(key));
  if (missing.length > 0) {
    const outcome = await fetchJson<T[]>({
      sourceId: feed.sourceId,
      places: missing.length,
      patienceMs: PATIENCE_MS,
      url: buildUrl(feed.url, {
        latitude: missing.map(([, cell]) => cell.latitude).join(','),
        longitude: missing.map(([, cell]) => cell.longitude).join(','),
        hourly: feed.variables,
        ...feed.extra,
        timezone: 'GMT',
        forecast_days: days,
      }),
      parse: (raw) => {
        // One place comes back as an object, several as a list.
        const list = (Array.isArray(raw) ? raw : [raw]).map(feed.parse);
        if (list.length !== missing.length) {
          throw new Error('Open-Meteo answered for a different number of places');
        }
        return list;
      },
    });
    await Promise.all(
      missing.map(async ([key], index) => {
        if (outcome.ok) {
          const value = outcome.value[index] as T;
          read.set(key, { ok: true, value, source: outcome.source });
          void cacheSet(key, feed.sourceId, value, 1800);
          return;
        }
        const old = await cacheGetStale<T>(key);
        read.set(
          key,
          old
            ? {
                ok: true,
                value: old.value,
                source: buildSourceRef({
                  id: feed.sourceId,
                  status: 'cached',
                  retrievedAt: old.fetchedAt,
                }),
              }
            : outcome,
        );
      }),
    );
  }
  return cells.map((cell) => read.get(keyOf(cell)) as FetchOutcome<T>);
}

export const fetchMarineForecasts = (
  points: readonly GeoPoint[],
  days: number,
): Promise<Array<FetchOutcome<MarineForecast>>> =>
  fetchMany(points, days, {
    sourceId: 'open-meteo-marine',
    url: env.sources.openMeteoMarineUrl,
    variables: MARINE_VARIABLES,
    parse: toMarineForecast,
  });

export const fetchWeatherForecasts = (
  points: readonly GeoPoint[],
  days: number,
): Promise<Array<FetchOutcome<WeatherForecast>>> =>
  fetchMany(points, days, {
    sourceId: 'open-meteo-forecast',
    url: env.sources.openMeteoForecastUrl,
    variables: WEATHER_VARIABLES,
    extra: OVER_SEA,
    parse: toWeatherForecast,
  });
