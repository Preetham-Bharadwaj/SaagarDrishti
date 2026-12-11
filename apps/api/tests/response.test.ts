import type { AgentFindings } from '@saagardrishti/shared';
import { SAFETY_DISCLAIMER } from '@saagardrishti/shared';
import { describe, expect, it } from 'vitest';

import { buildBrief, renderBrief } from '../src/agents/responseAgent';
import type { AgentContext } from '../src/agents/types';
import { planWithRules } from '../src/llm/planner';

function context(question: string, withLocation = true): AgentContext {
  return {
    question,
    location: withLocation ? { latitude: 13.05, longitude: 80.45 } : null,
    locale: 'en',
    plan: planWithRules(question),
    history: [],
    findings: {},
    assumedPlace: null,
  };
}

const ROUGH: AgentFindings = {
  marine: {
    location: { latitude: 13.05, longitude: 80.45 },
    timezone: 'Asia/Kolkata',
    hours: [
      {
        time: '2026-05-20T06:00:00Z',
        waveHeightM: 3.4,
        waveDirectionDeg: 200,
        wavePeriodS: 8,
        windWaveHeightM: 2.1,
        swellWaveHeightM: 2.6,
        seaSurfaceTemperatureC: 29.1,
        currentVelocityKmh: null,
        currentDirectionDeg: null,
      },
    ],
    summary: { maxWaveHeightM: 3.4, maxSwellHeightM: 2.6, meanSeaSurfaceTemperatureC: 29.1 },
  },
  weather: {
    location: { latitude: 13.05, longitude: 80.45 },
    timezone: 'Asia/Kolkata',
    hours: [
      {
        time: '2026-05-20T06:00:00Z',
        temperatureC: 31,
        windSpeedKmh: 58,
        windGustKmh: 74,
        windDirectionDeg: 225,
        precipitationMm: 4,
        visibilityM: 3000,
        weatherCode: 80,
      },
    ],
    summary: {
      maxWindSpeedKmh: 58,
      maxWindGustKmh: 74,
      totalPrecipitationMm: 4,
      minVisibilityM: 3000,
    },
  },
  risk: {
    level: 'severe',
    score: 88,
    factors: [
      {
        id: 'wave_height',
        label: 'Significant wave height',
        level: 'high',
        observed: '3.4 m peak',
        threshold: 'severe >= 4 m',
        sourceId: 'open-meteo-marine',
      },
    ],
    advice: 'Dangerous conditions. Follow IMD and your harbour authority.',
    incomplete: false,
  },
};

describe('buildBrief', () => {
  it('leads with the hazard reading when one exists', () => {
    const brief = buildBrief(context('is it safe to go out'), ROUGH);
    expect(brief.headline).toContain('SEVERE');
  });

  it('carries every retrieved number through unchanged', () => {
    const text = renderBrief(buildBrief(context('conditions?'), ROUGH));
    expect(text).toContain('3.4 m');
    expect(text).toContain('58 km/h');
    expect(text).toContain('74 km/h');
    expect(text).toContain('2.6 m');
  });

  it('always carries the safety disclaimer', () => {
    for (const findings of [ROUGH, {} as AgentFindings]) {
      const brief = buildBrief(context('anything'), findings);
      expect(brief.caveats).toContain(SAFETY_DISCLAIMER);
    }
  });

  it('never tells the user it is safe to sail', () => {
    const text = renderBrief(buildBrief(context('can I go fishing'), ROUGH)).toLowerCase();
    expect(text).not.toMatch(/\bit is safe\b|\bsafe to (go|sail)\b|\byou can go\b/);
  });

  it('says plainly when there is no data rather than inventing any', () => {
    const text = renderBrief(buildBrief(context('conditions?'), {}));
    expect(text).toMatch(/no marine data could be retrieved/i);
    expect(text).not.toMatch(/\d+\.\d+\s*m\b/);
  });

  it('names the assumed place and says a position was not shared', () => {
    const assumed = {
      ...context('is it safe near Chennai?', false),
      assumedPlace: 'Chennai Port, Tamil Nadu',
    };
    const brief = buildBrief(assumed, ROUGH);
    const text = renderBrief(brief);

    expect(brief.headline).toContain('Chennai Port, Tamil Nadu');
    expect(text).toMatch(/did not share a position/i);
    // The caveat must come before the generic disclaimer so it is read first.
    expect(brief.caveats[0]).toContain('Chennai Port');
  });

  it('does not claim an assumed place when the position was real', () => {
    const text = renderBrief(buildBrief(context('is it safe?'), ROUGH));
    expect(text).not.toMatch(/did not share a position/i);
  });

  it('asks for a position when none was given', () => {
    const text = renderBrief(buildBrief(context('is it safe', false), {}));
    expect(text).toMatch(/share your position/i);
  });

  it('names what is driving the hazard rating, without the arithmetic', () => {
    const text = renderBrief(buildBrief(context('why'), ROUGH));
    expect(text).toContain('Why:');
    expect(text).toContain('Significant wave height');
    // The threshold a factor was judged against belongs in the Evidence tab,
    // not in an answer read on a phone at sea (gisRiskAgent emits it there).
    expect(text).not.toContain('severe >= 4 m');
  });

  it('flags a derived boundary as approximate', () => {
    const brief = buildBrief(context('am I near the border'), {
      geofence: {
        location: { latitude: 9.1, longitude: 79.4 },
        requiresAttention: true,
        checks: [
          {
            zone: {
              id: 'z1',
              name: 'Indian EEZ (approx.)',
              kind: 'eez',
              authority: 'Derived approximation — not an official boundary',
              description: null,
            },
            inside: true,
            distanceToBoundaryKm: 8,
            warning: 'You are about 8 km inside the outer limit.',
          },
        ],
      },
    });
    expect(brief.caveats.some((caveat) => /approximation/i.test(caveat))).toBe(true);
  });

  it('answers only what was asked, and keeps the hazard verdict', () => {
    // "Where is the nearest fishing zone" used to come back with the wave and
    // wind forecast, the sea temperature and the tide as well. The zones and
    // the hazard verdict stay; the supporting detail moves to the Evidence tab.
    const brief = buildBrief(context('nearest fishing zone'), {
      ...ROUGH,
      pfz: [
        {
          id: 'pfz-1',
          advisoryDate: '2026-05-20',
          issuedBy: 'INCOIS',
          description: null,
          nearestPoint: { latitude: 13.4, longitude: 80.2 },
          distanceKm: 42,
          bearingDeg: 340,
          geometry: null,
          geofenceWarning: null,
        },
      ],
    } as AgentFindings);

    expect(brief.sections.map((section) => section.key)).toContain('pfz');
    expect(brief.sections.map((section) => section.key)).not.toContain('conditions');
    // The verdict is the headline, so scoping the sections never hides it.
    expect(brief.headline).toContain('SEVERE');
    expect(brief.caveats).toContain(SAFETY_DISCLAIMER);
  });

  it('never drops a warning or a boundary, whatever was asked', () => {
    const brief = buildBrief(context('nearest fishing zone'), {
      ...ROUGH,
      geofence: {
        location: { latitude: 13.05, longitude: 80.45 },
        requiresAttention: true,
        checks: [
          {
            zone: {
              id: 'z1',
              name: 'Indian EEZ (approx.)',
              kind: 'eez',
              authority: 'Derived approximation — not an official boundary',
              description: null,
            },
            inside: true,
            distanceToBoundaryKm: 2,
            warning: 'You are about 2 km inside the outer limit.',
          },
        ],
      },
    });
    expect(brief.sections.map((section) => section.key)).toContain('zones');
  });

  it('carries every route caveat into the answer', () => {
    const brief = buildBrief(context('route to Kochi'), {
      route: {
        origin: { latitude: 9.9, longitude: 76.0 },
        destination: { latitude: 9.9667, longitude: 76.2667 },
        destinationName: 'Cochin Port',
        legs: [],
        path: [
          [76.0, 9.9],
          [76.2667, 9.9667],
        ],
        totalDistanceKm: 31.2,
        estimatedHours: 2.08,
        assumedSpeedKmh: 15,
        risk: 'low',
        avoided: ['land and restricted areas (42 grid cells excluded)'],
        caveats: ['No bathymetry, draft, tide, current or traffic-separation data is used.'],
      },
    });
    expect(brief.caveats).toContain(
      'No bathymetry, draft, tide, current or traffic-separation data is used.',
    );
    expect(renderBrief(brief)).toContain('31 km');
  });
});
