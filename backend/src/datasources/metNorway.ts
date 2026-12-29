import type { GeoPoint, WeatherForecast, WeatherHour } from '@saagardrishti/shared';

import { buildUrl, fetchJson, type FetchOutcome } from './httpClient';
import { env } from '../config/env';
import { roundTo } from '../utils/geo';

/**
 * MET Norway's forecast, for when Open-Meteo cannot be read.
 *
 * For India it gives the steady wind, rain and a weather symbol, hour by hour
 * for about two and a half days. It gives no gusts, no visibility and no chance
 * of thunder: those stay null, "not read", and so a sea read with it alone is
 * never called calm. It is a model, and never stands in for an official warning.
 */
interface Entry {
  time?: unknown;
  data?: {
    instant?: { details?: Record<string, unknown> };
    next_1_hours?: { summary?: { symbol_code?: unknown }; details?: Record<string, unknown> };
  };
}

const KMH_PER_MS = 3.6;
const THUNDERSTORM = 95;
/** The world outside the Nordic area is updated every six hours; they ask to wait half of that. */
const KEEP_SECONDS = 3 * 3600;

const numberIn = (details: Record<string, unknown> | undefined, key: string): number | null => {
  const value = details?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

/** Pure. Exported for tests. */
export function parseMetNorway(raw: unknown, location: GeoPoint): WeatherForecast {
  const properties = (raw as { properties?: { meta?: unknown; timeseries?: unknown } } | null)
    ?.properties;
  const units = (properties?.meta as { units?: Record<string, unknown> } | undefined)?.units;
  if (!Array.isArray(properties?.timeseries)) throw new Error('Unexpected MET Norway reply');
  // Read in another unit, a gale would look like a breeze.
  if (units?.wind_speed !== 'm/s') throw new Error('MET Norway wind is not in m/s');

  const hours = (properties.timeseries as Entry[]).flatMap((entry): WeatherHour[] => {
    const at = typeof entry?.time === 'string' ? Date.parse(entry.time) : Number.NaN;
    const next = entry?.data?.next_1_hours;
    // Later steps are six hours apart: what happens between them is not known.
    if (Number.isNaN(at) || !next) return [];
    const now = entry.data?.instant?.details;
    const wind = numberIn(now, 'wind_speed');
    const symbol = next.summary?.symbol_code;
    return [
      {
        time: new Date(at).toISOString(),
        temperatureC: numberIn(now, 'air_temperature'),
        windSpeedKmh: wind === null ? null : roundTo(wind * KMH_PER_MS, 1),
        windGustKmh: null,
        windDirectionDeg: numberIn(now, 'wind_from_direction'),
        precipitationMm: numberIn(next.details, 'precipitation_amount'),
        visibilityM: null,
        // Thunder it names is used. A symbol without it is not a promise of none.
        weatherCode: typeof symbol === 'string' && symbol.includes('thunder') ? THUNDERSTORM : null,
      },
    ];
  });
  const read = (pick: (hour: WeatherHour) => number | null): number[] =>
    hours.map(pick).filter((value) => value !== null);
  const winds = read((hour) => hour.windSpeedKmh);
  const rain = read((hour) => hour.precipitationMm);
  if (winds.length === 0) throw new Error('MET Norway reply contained no hourly wind');

  return {
    sourceId: 'met-norway',
    location,
    timezone: 'UTC',
    hours,
    summary: {
      maxWindSpeedKmh: Math.max(...winds),
      maxWindGustKmh: null,
      totalPrecipitationMm:
        rain.length > 0
          ? roundTo(
              rain.reduce((sum, value) => sum + value, 0),
              2,
            )
          : null,
      minVisibilityM: null,
    },
  };
}

/** Null when this server has no contact to give, which MET Norway's terms ask for. */
export async function fetchMetNorway(
  location: GeoPoint,
): Promise<FetchOutcome<WeatherForecast> | null> {
  const contact = env.sources.metNorwayContact;
  if (!contact) return null;
  // To about 1 km, like the cache: nearby boats share one request.
  const point = {
    latitude: roundTo(location.latitude, 2),
    longitude: roundTo(location.longitude, 2),
  };
  const outcome = await fetchJson<WeatherForecast>({
    sourceId: 'met-norway',
    places: 1,
    timeoutMs: 8_000,
    url: buildUrl(env.sources.metNorwayUrl, { lat: point.latitude, lon: point.longitude }),
    headers: { 'User-Agent': `SaagarDrishti/1.0 ${contact}` },
    cacheKey: `met-norway:${point.latitude}:${point.longitude}`,
    ttlSeconds: KEEP_SECONDS,
    untilExpires: true,
    retries: 0,
    parse: (raw) => parseMetNorway(raw, point),
  });
  if (!outcome.ok) return outcome;
  const note = 'Used because Open-Meteo could not be read. It gives no gusts and no visibility.';
  return {
    ...outcome,
    source: { ...outcome.source, note: [outcome.source.note, note].filter(Boolean).join(' ') },
  };
}
