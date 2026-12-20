import type { GeoPoint, WindCell, WindField } from '@saagardrishti/shared';

import { fetchWeatherForecasts } from '../datasources';
import { daysUntil, hourFor } from './oceanFieldService';

/**
 * Forecast wind around one place, for the map's wind layer.
 *
 * Moving particles need a wind at every point they cross, so this reads a
 * complete grid of real forecast points rather than stretching one forecast
 * over the sea. The map may fill in between neighbouring points of the grid;
 * it has nothing to draw outside it, or beside a point that was not read.
 */

/** Half a degree is about 55 km: wider than the model, narrower than a front. */
const STEP_DEG = 0.5;
/** Seven points a side, some 330 km across, in a single Open-Meteo request. */
const SIDE = 7;

export async function sampleWindField(center: GeoPoint, at = new Date()): Promise<WindField> {
  // Snapped to the grid, so that boats off the same coast share cached points.
  const snap = (value: number): number => Math.round(value / STEP_DEG) * STEP_DEG;
  const reach = ((SIDE - 1) / 2) * STEP_DEG;
  const south = snap(center.latitude) - reach;
  const west = snap(center.longitude) - reach;
  const points = Array.from({ length: SIDE * SIDE }, (_, index) => ({
    latitude: south + Math.floor(index / SIDE) * STEP_DEG,
    longitude: west + (index % SIDE) * STEP_DEG,
  }));

  const outcomes = await fetchWeatherForecasts(points, daysUntil(at));
  let forecastFor: string | null = null;
  const cells = outcomes.map((outcome): WindCell | null => {
    const hour = outcome.ok ? hourFor(outcome.value.hours, at) : null;
    if (!hour || hour.windSpeedKmh === null || hour.windDirectionDeg === null) return null;
    forecastFor ??= hour.time;
    return {
      speedKmh: hour.windSpeedKmh,
      gustKmh: hour.windGustKmh,
      directionDeg: hour.windDirectionDeg,
    };
  });
  return { south, west, stepDeg: STEP_DEG, rows: SIDE, cols: SIDE, forecastFor, cells };
}
