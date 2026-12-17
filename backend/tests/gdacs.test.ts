import { describe, expect, it } from 'vitest';

import { parseGdacsCyclones } from '../src/datasources/gdacs';
import { withDistances } from '../src/datasources/imd';

const event = (overrides: Record<string, unknown>, coordinates = [86.5, 17.2]) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates },
  properties: {
    eventtype: 'TC',
    eventname: 'TESTSTORM-26',
    iscurrent: 'true',
    alertlevel: 'Orange',
    todate: '2026-12-12T06:00:00',
    severitydata: { severity: 120, severitytext: 'Tropical storm', severityunit: 'km/h' },
    ...overrides,
  },
});

describe('GDACS cyclone fallback', () => {
  it('keeps current North Indian Ocean systems, labelled as GDACS', () => {
    const [track, ...rest] = parseGdacsCyclones({ features: [event({})] });
    expect(rest).toHaveLength(0);
    expect(track?.sourceId).toBe('gdacs-cyclone');
    expect(track?.observed[0]).toMatchObject({
      position: { latitude: 17.2, longitude: 86.5 },
      category: 'Tropical storm',
      meanWindKmh: 120,
      observedAt: '2026-12-12T06:00:00.000Z',
    });
    expect(track?.forecast).toEqual([]);
  });

  it('drops ended systems and storms far from India', () => {
    expect(parseGdacsCyclones({ features: [event({ iscurrent: false })] })).toEqual([]);
    // South-west Indian Ocean, off Madagascar.
    expect(parseGdacsCyclones({ features: [event({}, [50, -18])] })).toEqual([]);
    expect(parseGdacsCyclones({ features: [event({ eventtype: 'EQ' })] })).toEqual([]);
  });

  it('treats an empty search as no systems, not an error', () => {
    expect(parseGdacsCyclones({})).toEqual([]);
    // HTTP 204 No Content reaches the parser as null.
    expect(parseGdacsCyclones(null)).toEqual([]);
    expect(() => parseGdacsCyclones('nope')).toThrow();
  });

  it('computes distance per caller, so a cached track never carries another boat’s distance', () => {
    const tracks = parseGdacsCyclones({ features: [event({})] });
    expect(tracks[0]?.nearestDistanceKm).toBeNull();
    const fromChennai = withDistances(tracks, { latitude: 13.08, longitude: 80.27 })[0];
    const fromKochi = withDistances(tracks, { latitude: 9.93, longitude: 76.26 })[0];
    expect(fromChennai?.nearestDistanceKm).toBeLessThan(fromKochi?.nearestDistanceKm ?? 0);
  });
});
