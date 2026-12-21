import {
  coverageGap,
  describeSafetyAlert,
  safetyLimitation,
  SUPPORTED_LOCALES,
  type SafetyAlert,
  type TrackFix,
} from '@saagardrishti/shared';
import { describe, expect, it } from 'vitest';

import {
  DATASET_SOURCES,
  featureProblems,
  fromMarineRegions,
  parsePosition,
  type BoundaryFeature,
} from '../src/db/boundarySources';
import { checksumOf } from '../src/db/importBoundaries';
import { crossedLine, readTrack, type Fix, type TrackLeg } from '../src/services/track';

const NOW = Date.parse('2026-12-20T06:00:00Z');
/** Simulated positions: test data. One degree of latitude is about 111 km. */
const fix = (minutesAgo: number, latitude: number, accuracyM = 15): TrackFix => ({
  latitude,
  longitude: 79.5,
  accuracyM,
  at: new Date(NOW - minutesAgo * 60_000).toISOString(),
});
const at = (latitude: number, accuracyKm = 0.015): Fix => ({
  point: { latitude, longitude: 79.5 },
  accuracyKm,
  atMs: NOW,
});

describe('the last few positions of a phone', () => {
  it('keeps an ordinary trip, oldest first, with the position now at the end', () => {
    const track = readTrack([fix(4, 9.02), fix(8, 9.0)], at(9.04));
    expect(track.jumped).toBe(false);
    expect(track.fixes.map(({ point }) => point.latitude)).toEqual([9.0, 9.02, 9.04]);
  });

  it('calls a position no boat could have reached a jump, and compares nothing', () => {
    expect(readTrack([fix(8, 9.0), fix(4, 9.01)], at(9.6))).toEqual({ fixes: [], jumped: true });
  });

  it('throws out one wild reading among good ones', () => {
    const track = readTrack([fix(12, 9.0), fix(8, 9.5), fix(4, 9.01)], at(9.02));
    expect(track.jumped).toBe(false);
    expect(track.fixes.map(({ point }) => point.latitude)).toEqual([9.0, 9.01, 9.02]);
  });

  it('does not use an old, a very inaccurate or a future position', () => {
    const track = readTrack([fix(40, 9.0), fix(6, 9.0, 5000), fix(-5, 9.0)], at(9.0));
    expect(track.fixes).toEqual([]);
  });
});

describe('whether a line was crossed', () => {
  const fixes = (count: number, accuracyKm = 0.02): Fix[] =>
    Array.from({ length: count }, (_, index) => ({
      point: { latitude: 9, longitude: 79.5 },
      accuracyKm,
      atMs: NOW - (count - 1 - index) * 60_000,
    }));
  const legs = (cuts: number[], distanceKm = 1): TrackLeg[] =>
    cuts.map((cut, index) => ({
      lineId: 'l',
      dataClass: 'research_grade',
      fix: index,
      cuts: cut,
      distanceKm,
    }));

  it('takes two clear positions on the other side', () => {
    expect(crossedLine(fixes(4), legs([0, 0, 1, 0]), 0)).toBe(true);
    expect(crossedLine(fixes(3), legs([0, 0, 1]), 0)).toBe(false);
  });
  it('does not count going across and back', () => {
    expect(crossedLine(fixes(5), legs([0, 0, 1, 1, 0]), 0)).toBe(false);
  });
  it('says nothing when the GPS error is larger than the distance to the line', () => {
    expect(crossedLine(fixes(4, 2), legs([0, 0, 1, 0]), 0)).toBe(false);
  });
});

describe('water the data does not speak for', () => {
  it('knows that no boundary was agreed off Sir Creek, whatever is loaded', () => {
    expect(coverageGap({ latitude: 23.2, longitude: 67.8 }, ['PK'])).toEqual({
      neighbour: 'PK',
      reason: 'unresolved',
    });
  });
  it('says a line is missing only while it is', () => {
    const rameswaram = { latitude: 9.28, longitude: 79.31 };
    expect(coverageGap(rameswaram, [])?.reason).toBe('not_loaded');
    expect(coverageGap(rameswaram, ['LK'])).toBeNull();
  });
});

describe('boundary data before it is imported', () => {
  const line = (coordinates: number[][], key = 'a'): BoundaryFeature => ({
    type: 'Feature',
    properties: { key, name: 'TEST line', kind: 'international_boundary', neighbour: 'LK' },
    geometry: { type: 'LineString', coordinates },
  });
  const good = line([
    [79.5, 9.5],
    [79.6, 9.6],
  ]);

  it('accepts a good line and refuses what is wrong with the others', () => {
    expect(featureProblems([good])).toEqual([]);
    expect(featureProblems([]).join()).toContain('nothing in it');
    expect(featureProblems([good, good]).join()).toContain('same key twice');
    expect(featureProblems([line([[79.5, 9.5]])]).join()).toContain('unfinished');
    expect(
      featureProblems([
        line([
          [9.5, 79.5],
          [9.6, 79.6],
        ]),
      ]).join(),
    ).toContain('wrong way round');
    expect(
      featureProblems([
        line([
          [-40, 20],
          [-41, 21],
        ]),
      ]).join(),
    ).toContain('far from India');
  });

  it('gives changed data another checksum', () => {
    const moved = line([
      [79.5, 9.5],
      [79.6, 9.61],
    ]);
    expect(checksumOf([good])).toBe(checksumOf([structuredClone(good)]));
    expect(checksumOf([good])).not.toBe(checksumOf([moved]));
  });

  it('reads positions as the agreements write them', () => {
    const [lon, lat] = parsePosition('10 05.00 N 80 03.00 E');
    expect(lon).toBeCloseTo(80.05, 6);
    expect(lat).toBeCloseTo(10.0833, 3);
    expect(() => parsePosition('somewhere near Rameswaram')).toThrow();
  });

  it('leaves out a line VLIZ worked out for itself, such as the one with Pakistan', () => {
    const feature = (line_type: string, territory2: string) => ({
      geometry: good.geometry,
      properties: { line_id: 1, line_type, territory1: 'India', territory2 },
    });
    expect(fromMarineRegions([feature('Median line', 'Pakistan')] as never)).toEqual([]);
    expect(
      fromMarineRegions([feature('Treaty', 'Sri Lanka')] as never)[0]?.properties.neighbour,
    ).toBe('LK');
  });

  it('holds every built-in line in order, and lets none of it clear anybody', () => {
    for (const { definition, builtIn } of DATASET_SOURCES) {
      if (builtIn) expect(featureProblems(builtIn()), definition.id).toEqual([]);
      expect(definition.authority, definition.id).not.toBe('authoritative_operational');
      expect(
        Object.entries(definition.capabilities).filter(
          ([name, on]) => on && /clear|legal|operational/i.test(name),
        ),
        definition.id,
      ).toEqual([]);
      expect(definition.licence, definition.id).not.toBe('');
    }
  });
});

describe('what is said about a boundary', () => {
  it('has the gaps in all ten languages, without English left in them', () => {
    for (const code of [
      'boundary_not_loaded',
      'boundary_unresolved',
      'position_inaccurate',
    ] as const) {
      const said = SUPPORTED_LOCALES.map((locale) => safetyLimitation(code, locale.code));
      expect(new Set(said).size, code).toBe(10);
      said.forEach((text) => expect(text).not.toMatch(/https?:|undefined|\{/));
    }
  });

  it('never says that somebody did cross', () => {
    // Every code a mapped line can raise, in English: a crossing is only ever "may have".
    for (const code of [
      'zone_near',
      'zone_approaching',
      'zone_leaving',
      'zone_uncertain',
      'boundary_crossing',
    ] as const) {
      const alert = {
        code,
        params: { neighbour: 'LK', d: 1.2, m: 25, a: 40, approximate: 1 },
      } as unknown as SafetyAlert;
      const said = describeSafetyAlert(alert, 'en');
      expect(said, code).not.toMatch(/you (have )?crossed|undefined|\{/i);
      SUPPORTED_LOCALES.forEach((locale) =>
        expect(describeSafetyAlert(alert, locale.code), `${code} ${locale.code}`).not.toMatch(
          /undefined|\{/,
        ),
      );
    }
  });

  it('gives no distance while the GPS is too poor to measure one, and no GPS figure either', () => {
    // 1.2 km would be a figure the position cannot support at 900 m accuracy;
    // the 900 m itself is for Details, not for the warning.
    for (const code of ['zone_uncertain', 'line_uncertain'] as const) {
      const alert = {
        code,
        params: { neighbour: 'LK', name: 'TEST AREA', d: 1.2, a: 900, m: 25 },
      } as unknown as SafetyAlert;
      SUPPORTED_LOCALES.forEach((locale) => {
        const said = describeSafetyAlert(alert, locale.code);
        expect(said, `${code} ${locale.code}`).not.toMatch(/1\.2|900|25/);
        expect(said, `${code} ${locale.code}`).toMatch(/^GPS /);
      });
    }
    expect(
      describeSafetyAlert(
        { code: 'zone_uncertain', params: { name: 'TEST AREA', a: 900 } } as unknown as SafetyAlert,
        'en',
      ),
    ).toBe("GPS signal is weak. I can't tell how close you are to TEST AREA.");
  });

  it('says minutes only for movement that was measured', () => {
    const ahead = (params: Record<string, number | string>) =>
      describeSafetyAlert(
        {
          code: 'zone_approaching',
          params: { name: 'TEST AREA', d: 4, ...params },
        } as unknown as SafetyAlert,
        'en',
      );
    expect(ahead({ m: 12 })).toBe(
      'TEST AREA is ahead, about 4 km away. About 12 minutes at this speed.',
    );
    expect(ahead({})).toBe('TEST AREA is ahead, about 4 km away.');
    expect(ahead({ m: Number.NaN })).not.toMatch(/minutes/);
  });
});
