import type { PfzAdvisory, Position } from '@saagardrishti/shared';
import { describe, expect, it } from 'vitest';

import { pfzForMap } from '../src/services/pfzForMap';
import { distanceToSegmentKm, thinLine } from '../src/utils/geo';

/** A bending line with a point about every 80 m, as INCOIS publishes them. */
const published: Position[] = Array.from({ length: 900 }, (_, index) => [
  74 + index * 0.00072 + Math.sin(index / 40) * 0.004,
  12.5 + Math.sin(index / 90) * 0.03,
]);
const at = ([longitude, latitude]: Position) => ({ latitude, longitude });
const furthestM = (from: readonly Position[], line: readonly Position[]): number =>
  Math.max(
    ...from.map(
      (point) =>
        1000 *
        Math.min(
          ...line
            .slice(1)
            .map((end, index) => distanceToSegmentKm(at(point), at(line[index]!), at(end))),
        ),
    ),
  );

const zone = (id: string, lines: Position[][]): PfzAdvisory =>
  ({
    id,
    advisoryDate: '2026-12-24',
    lines,
    distanceKm: 21.4,
    nearestPoint: { latitude: 12.51, longitude: 74.02 },
  }) as unknown as PfzAdvisory;

describe('lines light enough for a phone', () => {
  it('leaves out only points nobody could see', () => {
    const light = thinLine(published, 5);
    expect(light.length).toBeLessThan(published.length / 4);
    expect(light[0]).toEqual(published[0]);
    expect(light.at(-1)).toEqual(published.at(-1));
    expect(furthestM(published, light)).toBeLessThanOrEqual(5.01);
  });

  it('keeps every zone, and what was measured on the published line', () => {
    const zones = [zone('a', [published]), zone('b', [published.slice(0, 2), published])];
    const sent = pfzForMap(zones);
    expect(sent.map(({ id }) => id)).toEqual(['a', 'b']);
    expect(sent[1]?.lines).toHaveLength(2);
    expect(sent[0]).toMatchObject({ distanceKm: 21.4, nearestPoint: zones[0]!.nearestPoint });
    expect(furthestM(published, sent[0]!.lines[0]!)).toBeLessThan(7);
    // The list the server measures on is untouched.
    expect(zones[0]!.lines[0]).toBe(published);
  });

  it('does not mistake a new line under an old number for the old one', () => {
    pfzForMap([zone('same', [published])]);
    const moved = published.map(([lon, lat]): Position => [lon + 0.1, lat]);
    expect(pfzForMap([zone('same', [moved])])[0]?.lines[0]?.[0]?.[0]).toBeCloseTo(moved[0]![0], 4);
  });

  it('leaves short, closed and still lines alone', () => {
    const two = published.slice(0, 2);
    expect(thinLine(two, 5)).toBe(two);
    const ring: Position[] = [
      [74, 12],
      [74.1, 12],
      [74.1, 12.1],
      [74, 12],
    ];
    expect(thinLine(ring, 5)).toEqual(ring);
    const still: Position[] = [
      [74, 12],
      [74, 12],
      [74, 12],
    ];
    expect(thinLine(still, 5)).toEqual([still[0], still[2]]);
  });
});
