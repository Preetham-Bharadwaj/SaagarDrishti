import { pfzAvailability } from '@saagardrishti/shared';
import { Router } from 'express';
import { z } from 'zod';

import {
  fetchChlorophyll,
  fetchMarineForecast,
  fetchPfzAdvisories,
  fetchWeatherForecast,
} from '../datasources';
import { sampleOceanField } from '../services/oceanFieldService';
import { asyncRoute } from '../utils/asyncRoute';
import { HttpError } from '../utils/httpError';
import { parseOrThrow } from '../utils/validate';

export const marineRouter: Router = Router();

const PointQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
});

const ForecastQuery = PointQuery.extend({
  days: z.coerce.number().int().min(1).max(7).default(3),
});

const OptionalPointQuery = z.object({
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
});

/** Combined marine + atmospheric forecast for one point. */
marineRouter.get(
  '/forecast',
  asyncRoute(async (req, res) => {
    const { lat, lon, days } = parseOrThrow(ForecastQuery, req.query);
    const location = { latitude: lat, longitude: lon };

    const [marine, weather] = await Promise.all([
      fetchMarineForecast(location, days),
      fetchWeatherForecast(location, days),
    ]);

    if (!marine.ok && !weather.ok) {
      throw new HttpError(
        503,
        'DATABASE_UNAVAILABLE',
        'No forecast provider could be reached right now.',
      );
    }

    res.json({
      marine: marine.ok ? marine.value : null,
      weather: weather.ok ? weather.value : null,
      sources: [marine.source, weather.source],
    });
  }),
);

/**
 * PFZ advisories. Always 200: an unconfigured or unreachable INCOIS source is
 * reported in `source`, so the client can say so rather than showing nothing.
 */
marineRouter.get(
  '/pfz',
  asyncRoute(async (req, res) => {
    const { lat, lon } = parseOrThrow(OptionalPointQuery, req.query);
    const origin =
      lat !== undefined && lon !== undefined ? { latitude: lat, longitude: lon } : null;
    const result = await fetchPfzAdvisories(origin);
    const { advisories, source, stored, unreadable } = result;
    res.json({
      advisories,
      source,
      availability: pfzAvailability(
        {
          advisories,
          available: source.status !== 'unavailable',
          stored,
          unreadable,
          retrievedAt: source.retrievedAt,
        },
        { from: new Date() },
      ),
    });
  }),
);

const FieldQuery = PointQuery.extend({
  radiusKm: z.coerce.number().positive().max(200).default(80),
});

/**
 * Coarse grid of sampled sea conditions (SST, surface current, wave height)
 * for the map overlays. Always 200; points with no data are simply omitted.
 */
marineRouter.get(
  '/field',
  asyncRoute(async (req, res) => {
    const { lat, lon, radiusKm } = parseOrThrow(FieldQuery, req.query);
    const field = await sampleOceanField({ latitude: lat, longitude: lon }, radiusKm);
    res.json(field);
  }),
);

marineRouter.get(
  '/ocean',
  asyncRoute(async (req, res) => {
    const { lat, lon } = parseOrThrow(PointQuery, req.query);
    const location = { latitude: lat, longitude: lon };

    const [marine, chlorophyll] = await Promise.all([
      fetchMarineForecast(location, 2),
      fetchChlorophyll(location),
    ]);

    const temperatures = marine.ok
      ? marine.value.hours
          .map((hour) => hour.seaSurfaceTemperatureC)
          .filter((value): value is number => value !== null)
      : [];

    res.json({
      location,
      seaSurfaceTemperatureC:
        temperatures.length > 0
          ? Math.round((temperatures.reduce((a, b) => a + b, 0) / temperatures.length) * 100) / 100
          : null,
      chlorophyllMgM3: chlorophyll.value,
      chlorophyllFrom: chlorophyll.from,
      sources: [marine.source, chlorophyll.source],
    });
  }),
);
