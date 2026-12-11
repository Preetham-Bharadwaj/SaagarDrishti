import type {
  GeoPoint,
  MarineForecast,
  MarineHour,
  WeatherForecast,
  WeatherHour,
} from '@saagardrishti/shared';

import { buildUrl, fetchJson, type FetchOutcome } from './httpClient';
import { env } from '../config/env';
import { roundTo } from '../utils/geo';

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

function times(response: OpenMeteoResponse): string[] {
  const value = response.hourly?.time;
  return Array.isArray(value) ? (value as string[]) : [];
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
    cacheKey: cacheKey('om-marine', location, forecastDays),
    ttlSeconds: 1800,
    parse: (raw) => {
      const response = parseOrThrow(raw);
      const timeline = times(response);

      const hours: MarineHour[] = timeline.map((time, index) => ({
        time,
        waveHeightM: numbersAt(response, 'wave_height', index),
        waveDirectionDeg: numbersAt(response, 'wave_direction', index),
        wavePeriodS: numbersAt(response, 'wave_period', index),
        windWaveHeightM: numbersAt(response, 'wind_wave_height', index),
        swellWaveHeightM: numbersAt(response, 'swell_wave_height', index),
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
    },
  });
}

export async function fetchWeatherForecast(
  location: GeoPoint,
  forecastDays = 3,
): Promise<FetchOutcome<WeatherForecast>> {
  const url = buildUrl(env.sources.openMeteoForecastUrl, {
    latitude: roundTo(location.latitude, 4),
    longitude: roundTo(location.longitude, 4),
    hourly: WEATHER_VARIABLES,
    timezone: 'auto',
    forecast_days: forecastDays,
  });

  return fetchJson<WeatherForecast>({
    sourceId: 'open-meteo-forecast',
    url,
    cacheKey: cacheKey('om-weather', location, forecastDays),
    ttlSeconds: 1800,
    parse: (raw) => {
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
    },
  });
}

/** Restricts a forecast to the hours inside a window, for "tomorrow" style questions. */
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
  const within = hours.filter((hour) => {
    const t = Date.parse(hour.time);
    return !Number.isNaN(t) && t >= from && t <= to;
  });
  return within.length > 0 ? within : hours;
}
