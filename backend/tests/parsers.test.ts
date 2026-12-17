import { describe, expect, it } from 'vitest';

import { parseImdDateTime } from '../src/datasources/imd';
import { deriveAdvisoryDate } from '../src/datasources/incois';
import {
  centroidOf,
  classifyAlertKind,
  normaliseSeverity,
  parseCapDocument,
  parseCapPolygon,
} from '../src/datasources/sachet';

describe('parseImdDateTime', () => {
  it('reads IMD cyclone fix times in DD.MM.YY/HHMM form', () => {
    expect(parseImdDateTime('05.11.19/1200')).toBe('2019-11-05T12:00:00.000Z');
  });

  it('falls back to anything Date can parse, and rejects the rest', () => {
    expect(parseImdDateTime('2026-05-01T06:00:00Z')).toBe('2026-05-01T06:00:00.000Z');
    expect(parseImdDateTime('not a date')).toBeNull();
    expect(parseImdDateTime(null)).toBeNull();
    expect(parseImdDateTime('')).toBeNull();
  });
});

describe('deriveAdvisoryDate', () => {
  it('reads an explicit date field', () => {
    expect(deriveAdvisoryDate({ advisory_date: '2026-03-14' })).toBe('2026-03-14');
  });

  it('reconstructs a date from year and day-of-year', () => {
    expect(deriveAdvisoryDate({ year: 2026, doy: 60 })).toBe('2026-03-01');
    expect(deriveAdvisoryDate({ YEAR: 2025, DOY: 1 })).toBe('2025-01-01');
  });

  it('reads the live INCOIS pfzlines fields (Year + string Julian_day)', () => {
    expect(deriveAdvisoryDate({ Year: 2026, Julian_day: '346' })).toBe('2026-12-12');
  });

  it('returns null rather than guessing', () => {
    expect(deriveAdvisoryDate(null)).toBeNull();
    expect(deriveAdvisoryDate({})).toBeNull();
    expect(deriveAdvisoryDate({ year: 2026, doy: 400 })).toBeNull();
    expect(deriveAdvisoryDate({ advisory_date: 'soon' })).toBeNull();
  });
});

describe('CAP parsing', () => {
  it('maps CAP severities and leaves anything else unknown', () => {
    expect(normaliseSeverity('Extreme')).toBe('extreme');
    expect(normaliseSeverity('severe')).toBe('severe');
    expect(normaliseSeverity('Moderate')).toBe('moderate');
    expect(normaliseSeverity('Minor')).toBe('minor');
    expect(normaliseSeverity('Catastrophic')).toBe('unknown');
    expect(normaliseSeverity(undefined)).toBe('unknown');
  });

  it('classifies marine hazards from headline text', () => {
    expect(classifyAlertKind('Cyclonic storm over Bay of Bengal')).toBe('cyclone');
    expect(classifyAlertKind('High wave alert for Kerala coast')).toBe('high_wave');
    expect(classifyAlertKind('Kallakkadal warning')).toBe('high_wave');
    expect(classifyAlertKind('Heavy rainfall warning')).toBe('rain');
    expect(classifyAlertKind('Thunderstorm with lightning')).toBe('thunderstorm');
    expect(classifyAlertKind('Public notice about a fair')).toBe('other');
  });

  it('reads CAP polygons in lat,lon order and rejects short rings', () => {
    const polygon = parseCapPolygon('13.0,80.0 13.5,80.0 13.5,80.5 13.0,80.0');
    expect(polygon).not.toBeNull();
    // GeoJSON order is [lon, lat].
    expect(polygon?.[0]).toEqual([80.0, 13.0]);
    expect(parseCapPolygon('13.0,80.0 13.5,80.0')).toBeNull();
    expect(parseCapPolygon('garbage')).toBeNull();
    expect(parseCapPolygon(undefined)).toBeNull();
  });

  it('computes a centroid', () => {
    const centroid = centroidOf([
      [80, 13],
      [81, 13],
      [81, 14],
      [80, 14],
    ]);
    expect(centroid?.longitude).toBeCloseTo(80.5, 6);
    expect(centroid?.latitude).toBeCloseTo(13.5, 6);
  });

  it('extracts the fields the platform needs from a CAP 1.2 document', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
        <identifier>NDMA-TEST-1</identifier>
        <sender>ndma@gov.in</sender>
        <sent>2026-05-20T06:30:00+05:30</sent>
        <info>
          <event>Cyclone</event>
          <severity>Severe</severity>
          <headline>Cyclonic storm approaching Tamil Nadu coast</headline>
          <description>Fishermen advised not to venture into the sea.</description>
          <effective>2026-05-20T06:00:00+05:30</effective>
          <expires>2026-05-21T06:00:00+05:30</expires>
          <area>
            <areaDesc>Chennai, Tiruvallur</areaDesc>
            <polygon>13.0,80.0 13.5,80.0 13.5,80.5 13.0,80.5 13.0,80.0</polygon>
          </area>
        </info>
      </alert>`;

    const alert = parseCapDocument(xml, { id: 'fallback', headline: 'fallback', link: null });
    expect(alert).not.toBeNull();
    expect(alert?.id).toBe('NDMA-TEST-1');
    expect(alert?.severity).toBe('severe');
    expect(alert?.kind).toBe('cyclone');
    expect(alert?.areas).toEqual(['Chennai, Tiruvallur']);
    expect(alert?.polygon).toHaveLength(5);
    expect(alert?.centroid).not.toBeNull();
    expect(alert?.expiresAt).toBe('2026-05-21T00:30:00.000Z');
  });

  it('returns null for XML that is not a CAP alert', () => {
    expect(
      parseCapDocument('<html><body>nope</body></html>', {
        id: 'x',
        headline: 'x',
        link: null,
      }),
    ).toBeNull();
  });
});
