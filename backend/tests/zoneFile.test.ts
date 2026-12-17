import { describe, expect, it } from 'vitest';

import { zoneFileProblem } from '../src/db/zoneFile';

const feature = (properties: object, type = 'Polygon') => ({
  geometry: { type },
  properties: {
    name: 'Test boundary',
    kind: 'international_boundary',
    authority: 'Responsible authority',
    source: 'https://example.org/boundary',
    version: '1',
    usage: 'Permitted for this use',
    legallyAuthoritative: true,
    ...properties,
  },
});

describe('a boundary file', () => {
  it('is official only when it says who publishes it and that it is the legal line', () => {
    expect(zoneFileProblem(feature({}))).toBeNull();
  });

  it.each([
    ['no authority', { authority: undefined }, /authority/],
    ['no source', { source: ' ' }, /source/],
    ['no licence', { usage: undefined }, /usage/],
    ['a research dataset', { legallyAuthoritative: undefined }, /legallyAuthoritative/],
    ['an unknown kind', { kind: 'border' }, /unknown kind/],
  ])('is refused with %s', (_name, change, problem) => {
    expect(zoneFileProblem(feature(change))).toMatch(problem);
  });

  it('is refused when it is only a line', () => {
    expect(zoneFileProblem(feature({}, 'LineString'))).toMatch(/polygon/);
  });
});
