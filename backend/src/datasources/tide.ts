import type { GeoPoint, TideReading } from '@saagardrishti/shared';

import { buildUrl, fetchJson } from './httpClient';
import { env } from '../config/env';
import { roundTo } from '../utils/geo';

/**
 * Times of high and low water, from Open-Meteo's sea-level model.
 *
 * No free, official tide table covers the Indian coast, so this is a model
 * estimate and says so wherever it is shown. Its grid is several kilometres
 * wide: inside a river mouth or a creek the real tide can turn at another time.
 */

const HOUR = 3_600_000;
/** Smaller wiggles than this are noise in the model, not a turn of the tide. */
const MIN_RANGE_M = 0.05;

export const TIDE_NOTE =
  'A computer model estimate (Open-Meteo), not an official tide table. Inside a creek or river mouth the tide can turn at another time.';

interface SeaLevel {
  time: string;
  heightM: number;
}

/**
 * Turning points of an hourly series. The top of the curve lies between two
 * readings, so a parabola through three of them places it within the hour.
 */
export function tideEvents(levels: readonly SeaLevel[]): TideReading['events'] {
  const events: TideReading['events'] = [];
  for (let i = 1; i < levels.length - 1; i += 1) {
    const [before, here, after] = [levels[i - 1], levels[i], levels[i + 1]] as [
      SeaLevel,
      SeaLevel,
      SeaLevel,
    ];
    if (Date.parse(after.time) - Date.parse(before.time) !== 2 * HOUR) continue;
    const [a, b, c] = [before.heightM, here.heightM, after.heightM];
    const kind = b > a && b >= c ? 'high' : b < a && b <= c ? 'low' : null;
    if (!kind) continue;
    const bend = a - 2 * b + c;
    const shift = bend === 0 ? 0 : (a - c) / (2 * bend);
    const event = {
      kind,
      time: new Date(Date.parse(here.time) + shift * HOUR).toISOString(),
      heightM: roundTo(b - ((a - c) * shift) / 4, 2),
    } as const;
    const last = events.at(-1);
    if (last && last.kind === kind) {
      // Two tops with no low between them: keep the higher one.
      if (kind === 'high' ? event.heightM > last.heightM : event.heightM < last.heightM) {
        events[events.length - 1] = event;
      }
    } else if (last && Math.abs(last.heightM - event.heightM) < MIN_RANGE_M) {
      events.pop();
    } else {
      events.push(event);
    }
  }
  return events;
}

export function parseSeaLevel(raw: unknown): SeaLevel[] {
  const hourly = (raw as { hourly?: { time?: unknown; sea_level_height_msl?: unknown } } | null)
    ?.hourly;
  if (!Array.isArray(hourly?.time) || !Array.isArray(hourly.sea_level_height_msl)) {
    throw new Error('Unexpected Open-Meteo sea-level response shape');
  }
  const heights = hourly.sea_level_height_msl as unknown[];
  return (hourly.time as unknown[]).flatMap((time, index) => {
    const height = heights[index];
    const at = Date.parse(`${String(time)}Z`);
    return typeof height === 'number' && Number.isFinite(height) && !Number.isNaN(at)
      ? [{ time: new Date(at).toISOString(), heightM: height }]
      : [];
  });
}

export async function fetchTide(
  location: GeoPoint,
  days = 3,
  now = new Date(),
): Promise<TideReading> {
  const unavailable = (note: string): TideReading => ({
    location,
    status: 'unavailable',
    events: [],
    nextHigh: null,
    nextLow: null,
    note,
  });

  const outcome = await fetchJson<SeaLevel[]>({
    sourceId: 'tide',
    url: buildUrl(env.sources.openMeteoMarineUrl, {
      latitude: roundTo(location.latitude, 2),
      longitude: roundTo(location.longitude, 2),
      hourly: 'sea_level_height_msl',
      timezone: 'GMT',
      // One more, so that the last turn of the last day has an hour after it.
      forecast_days: days + 1,
    }),
    cacheKey: `om-sea-level:${location.latitude.toFixed(2)}:${location.longitude.toFixed(2)}:${days}`,
    ttlSeconds: 21_600,
    retries: 1,
    parse: parseSeaLevel,
  });
  if (!outcome.ok) {
    return unavailable(`The tide estimate could not be read. ${outcome.source.note ?? ''}`.trim());
  }
  const events = tideEvents(outcome.value);
  if (events.length === 0) {
    return unavailable('The sea-level model has no tide for this spot.');
  }
  const next = (kind: 'high' | 'low') =>
    events.find((event) => event.kind === kind && Date.parse(event.time) >= now.getTime());
  const turn = (event: ReturnType<typeof next>) =>
    event ? { time: event.time, heightM: event.heightM } : null;
  return {
    location,
    status: 'live',
    events,
    nextHigh: turn(next('high')),
    nextLow: turn(next('low')),
    note: TIDE_NOTE,
  };
}
