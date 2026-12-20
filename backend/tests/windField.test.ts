import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchWeatherForecasts = vi.hoisted(() => vi.fn());
vi.mock('../src/datasources', () => ({ fetchWeatherForecasts, fetchMarineForecast: vi.fn() }));

import { sampleWindField } from '../src/services/windFieldService';

const CHENNAI = { latitude: 13.1, longitude: 80.3 };
const read = (windSpeedKmh: number | null) => ({
  ok: true,
  value: {
    hours: [
      {
        time: new Date().toISOString(),
        windSpeedKmh,
        windGustKmh: 30,
        windDirectionDeg: 45,
      },
    ],
  },
});

// Braces: a function returned from beforeEach is run again as its clean-up.
beforeEach(() => {
  fetchWeatherForecasts.mockReset();
});

describe('the wind grid for the map', () => {
  it('asks for every point of one grid in a single request', async () => {
    fetchWeatherForecasts.mockImplementation(async (points: unknown[]) =>
      points.map(() => read(20)),
    );
    const field = await sampleWindField(CHENNAI);
    expect(fetchWeatherForecasts).toHaveBeenCalledTimes(1);
    expect(field.cells).toHaveLength(field.rows * field.cols);
    expect(field).toMatchObject({ south: 11.5, west: 79, stepDeg: 0.5 });
    expect(field.forecastFor).not.toBeNull();
    // The first point asked about is the first cell: the south-west corner.
    expect(fetchWeatherForecasts.mock.calls[0]?.[0][0]).toEqual({ latitude: 11.5, longitude: 79 });
  });

  it('leaves a point that was not read empty, and never fills it', async () => {
    fetchWeatherForecasts.mockImplementation(async (points: unknown[]) =>
      points.map((_, index) => (index === 0 ? { ok: false } : read(index === 1 ? null : 20))),
    );
    const { cells } = await sampleWindField(CHENNAI);
    expect(cells.slice(0, 3)).toEqual([null, null, expect.objectContaining({ speedKmh: 20 })]);
  });

  it('is read for the day that was asked about, or not at all', async () => {
    // Only today's hours come back: they must not be drawn as tomorrow's.
    fetchWeatherForecasts.mockImplementation(async (points: unknown[]) =>
      points.map(() => read(20)),
    );
    const field = await sampleWindField(CHENNAI, new Date(Date.now() + 86_400_000));
    expect(field.forecastFor).toBeNull();
    expect(field.cells.every((cell) => cell === null)).toBe(true);
  });

  it('gives no hour when nothing was read', async () => {
    fetchWeatherForecasts.mockImplementation(async (points: unknown[]) =>
      points.map(() => ({ ok: false })),
    );
    const field = await sampleWindField(CHENNAI);
    expect(field.forecastFor).toBeNull();
    expect(field.cells.every((cell) => cell === null)).toBe(true);
  });
});
