import type { MarineForecast, WeatherForecast } from '@saagardrishti/shared';
import { describe, expect, it } from 'vitest';

import { assessRisk } from '../src/services/riskService';

function marine(maxWaveHeightM: number | null): MarineForecast {
  return {
    location: { latitude: 13, longitude: 80.5 },
    timezone: 'Asia/Kolkata',
    hours: [],
    summary: { maxWaveHeightM, maxSwellHeightM: null, meanSeaSurfaceTemperatureC: 28 },
  };
}

function weather(
  maxWindSpeedKmh: number | null,
  maxWindGustKmh = maxWindSpeedKmh,
): WeatherForecast {
  return {
    location: { latitude: 13, longitude: 80.5 },
    timezone: 'Asia/Kolkata',
    hours: [],
    summary: {
      maxWindSpeedKmh,
      maxWindGustKmh,
      totalPrecipitationMm: 0,
      minVisibilityM: 10_000,
    },
  };
}

describe('assessRisk', () => {
  it('rates calm conditions low and complete', () => {
    const result = assessRisk({ marine: marine(0.6), weather: weather(18) });
    expect(result.level).toBe('low');
    expect(result.incomplete).toBe(false);
    expect(result.factors.map((factor) => factor.id)).toContain('wave_height');
  });

  it('takes the worst factor, never an average', () => {
    // Flat sea, gale-force wind. Averaging would hide the wind.
    const result = assessRisk({ marine: marine(0.3), weather: weather(70) });
    expect(result.level).toBe('severe');
  });

  it('never improves the rating when an input is missing', () => {
    const complete = assessRisk({ marine: marine(3.0), weather: weather(50) });
    const partial = assessRisk({ marine: marine(3.0) });
    expect(partial.incomplete).toBe(true);
    // Dropping the wind reading must not make the sea look safer.
    expect(partial.level).toBe(complete.level);
  });

  it('reports unknown rather than low when nothing is available', () => {
    const result = assessRisk({});
    expect(result.level).toBe('unknown');
    expect(result.incomplete).toBe(true);
    expect(result.factors).toHaveLength(0);
  });

  it('treats an official IMD warning as at least high', () => {
    const result = assessRisk({
      marine: marine(0.4),
      weather: weather(12),
      bulletins: [
        {
          id: 'sea_area:1',
          kind: 'sea_area',
          issuedBy: 'IMD',
          validFrom: null,
          validity: null,
          area: 'Southwest Bay of Bengal',
          warning: 'Squally weather likely; fishermen advised not to venture into the sea.',
          wind: null,
          seaCondition: null,
          weather: null,
          visibility: null,
        },
      ],
    });
    expect(['high', 'severe']).toContain(result.level);
    expect(result.factors.some((factor) => factor.id === 'imd_bulletin')).toBe(true);
  });

  it('escalates for a nearby cyclone', () => {
    const result = assessRisk({
      marine: marine(0.5),
      weather: weather(15),
      cyclones: [
        {
          name: 'TEST',
          observed: [],
          forecast: [],
          nearestDistanceKm: 180,
        },
      ],
    });
    expect(result.level).toBe('severe');
  });

  it('never advises that it is safe to sail', () => {
    for (const waveHeight of [0.2, 1.5, 3.0, 5.0]) {
      const result = assessRisk({ marine: marine(waveHeight), weather: weather(10) });
      expect(result.advice.toLowerCase()).not.toMatch(/\bit is safe\b|\bsafe to (go|sail)\b/);
      expect(result.advice).toMatch(/IMD|official/i);
    }
  });

  it('says nothing in its advice about the wind or the waves it did not read', () => {
    const both = assessRisk({ marine: marine(0.6), weather: weather(18) });
    expect(both.advice).toMatch(/no strong wind or high waves/);
    for (const part of [
      { marine: marine(0.6) },
      { weather: weather(18) },
      // The steady wind alone: the gusts were not read.
      { marine: marine(0.6), weather: weather(18, null) },
    ]) {
      const result = assessRisk(part);
      expect(result).toMatchObject({ level: 'low', incomplete: true });
      expect(result.advice).toMatch(/^Only part of the sea forecast could be read\./);
      expect(result.advice).not.toMatch(/no strong wind|high waves/);
    }
    // A bad reading made from one of them is still a bad one.
    expect(assessRisk({ marine: marine(3) }).advice).toMatch(/^Better not to go/);
  });

  it('shows the threshold behind every factor so the reasoning is auditable', () => {
    const result = assessRisk({ marine: marine(2.8), weather: weather(48) });
    for (const factor of result.factors) {
      expect(factor.threshold.length).toBeGreaterThan(0);
      expect(factor.observed.length).toBeGreaterThan(0);
      expect(factor.sourceId.length).toBeGreaterThan(0);
    }
  });
});
