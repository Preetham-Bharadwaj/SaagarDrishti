import { describe, expect, it } from 'vitest';
import type { CoastalFeature, CoastalFeatureKind } from '@saagardrishti/shared';

import {
  bearingDeg,
  compassLabel,
  destinationPoint,
  distanceToSegmentKm,
  haversineKm,
  nearestPointOnLines,
} from '../src/utils/geo';
import { matchPlaceInText } from '../src/services/geoService';

describe('haversineKm', () => {
  it('measures a known coastal leg', () => {
    // Chennai Port to Kamarajar (Ennore) Port, about 18 km up the coast.
    const chennai = { latitude: 13.1, longitude: 80.299 };
    const ennore = { latitude: 13.257, longitude: 80.331 };
    expect(haversineKm(chennai, ennore)).toBeGreaterThan(16);
    expect(haversineKm(chennai, ennore)).toBeLessThan(20);
  });

  it('is zero for the same point and symmetric', () => {
    const a = { latitude: 9.9667, longitude: 76.2667 };
    const b = { latitude: 8.7642, longitude: 78.1348 };
    expect(haversineKm(a, a)).toBe(0);
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 6);
  });

  it('matches the India-wide span within a percent', () => {
    // Kandla to Port Blair: roughly 2,700 km across the subcontinent.
    const distance = haversineKm(
      { latitude: 23.0333, longitude: 70.2167 },
      { latitude: 11.6683, longitude: 92.7378 },
    );
    expect(distance).toBeGreaterThan(2550);
    expect(distance).toBeLessThan(2800);
  });
});

describe('bearingDeg and compassLabel', () => {
  it('reads due east and due north correctly', () => {
    expect(bearingDeg({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 })).toBeCloseTo(
      90,
      1,
    );
    expect(bearingDeg({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 })).toBeCloseTo(
      0,
      1,
    );
  });

  it('labels the sixteen compass points', () => {
    expect(compassLabel(0)).toBe('N');
    expect(compassLabel(90)).toBe('E');
    expect(compassLabel(180)).toBe('S');
    expect(compassLabel(270)).toBe('W');
    expect(compassLabel(202.5)).toBe('SSW');
    // Wraps rather than throwing.
    expect(compassLabel(359.9)).toBe('N');
    expect(compassLabel(-90)).toBe('W');
  });
});

describe('destinationPoint', () => {
  it('round-trips with haversineKm', () => {
    const origin = { latitude: 15.3, longitude: 73.8 };
    const moved = destinationPoint(origin, 135, 50);
    expect(haversineKm(origin, moved)).toBeCloseTo(50, 1);
    expect(bearingDeg(origin, moved)).toBeCloseTo(135, 0);
  });
});

describe('distanceToSegmentKm', () => {
  it('returns zero on the segment and the perpendicular distance beside it', () => {
    const start = { latitude: 13.0, longitude: 80.0 };
    const end = { latitude: 13.0, longitude: 81.0 };
    expect(distanceToSegmentKm({ latitude: 13.0, longitude: 80.5 }, start, end)).toBeLessThan(0.01);

    const beside = distanceToSegmentKm({ latitude: 13.1, longitude: 80.5 }, start, end);
    expect(beside).toBeGreaterThan(10);
    expect(beside).toBeLessThan(12);
  });

  it('clamps to the endpoints rather than extending the line', () => {
    const start = { latitude: 13.0, longitude: 80.0 };
    const end = { latitude: 13.0, longitude: 80.1 };
    const far = { latitude: 13.0, longitude: 81.0 };
    expect(distanceToSegmentKm(far, start, end)).toBeCloseTo(haversineKm(far, end), 0);
  });
});

describe('nearestPointOnLines', () => {
  it('finds the closest segment across a multi-line string', () => {
    const lines: Array<Array<[number, number]>> = [
      [
        [80.0, 13.0],
        [80.5, 13.0],
      ],
      [
        [81.0, 14.0],
        [81.5, 14.0],
      ],
    ];
    const result = nearestPointOnLines({ latitude: 13.05, longitude: 80.25 }, lines);
    expect(result).not.toBeNull();
    expect(result?.distanceKm).toBeLessThan(7);
  });

  it('returns null when there is no geometry', () => {
    expect(nearestPointOnLines({ latitude: 13, longitude: 80 }, [])).toBeNull();
  });
});

describe('matchPlaceInText', () => {
  /** A slice of the seeded gazetteer, which holds Latin names only. */
  function feature(
    name: string,
    state: string,
    kind: CoastalFeatureKind = 'major_port',
  ): CoastalFeature {
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [74.807, 12.92] },
      properties: { id: name, name, state, kind },
    };
  }

  const features: CoastalFeature[] = [
    feature('New Mangalore Port', 'Karnataka'),
    feature('Malpe Fishing Harbour', 'Karnataka', 'fishing_harbour'),
    feature('Chennai Port', 'Tamil Nadu'),
    feature('Cochin Port', 'Kerala'),
    feature('Mormugao Port', 'Goa'),
    feature('Puri Landing Centre', 'Odisha', 'landing_centre'),
    feature('Digha Mohana', 'West Bengal', 'fishing_harbour'),
  ];

  function resolved(text: string): { name: string; matchedOn: string } | null {
    const match = matchPlaceInText(text, features);
    return match ? { name: match.feature.properties.name, matchedOn: match.matchedOn } : null;
  }

  it('still resolves Latin names and historical aliases', () => {
    expect(resolved('is it safe near Chennai tomorrow?')?.name).toBe('Chennai Port');
    // "New Mangalore Port" — the place name is not the first word.
    expect(resolved('fishing off Mangalore')?.name).toBe('New Mangalore Port');
    expect(resolved('weather at Kochi')?.name).toBe('Cochin Port');
    expect(resolved('what about Goa')?.name).toBe('Mormugao Port');
  });

  it('resolves a place named in Devanagari', () => {
    const match = resolved('क्या कल सुबह मंगलोर के पास मछली पकड़ना सुरक्षित है?');
    expect(match?.name).toBe('New Mangalore Port');
    // Reported back in the script the user typed, not our Latin lookup key.
    expect(match?.matchedOn).toBe('मंगलोर');
  });

  it.each(['न्यू मैंगलोर पोर्ट', 'न्यू मंगलौर बंदरगाह', 'न्यू मंगळूर बंदरात'])(
    'knows the other spellings of Mangalore: %s',
    (text) => {
      expect(resolved(text)?.name).toBe('New Mangalore Port');
    },
  );

  it('tolerates the case endings Indian languages attach to a place name', () => {
    // Kannada "in Mangaluru": the final ು of ಮಂಗಳೂರು is replaced, so only the
    // stem survives.
    expect(resolved('ಮಂಗಳೂರಿನಲ್ಲಿ ಮೀನು ಹಿಡಿಯಲು ಸುರಕ್ಷಿತವೇ?')?.name).toBe('New Mangalore Port');
    // Tamil "in Chennai".
    expect(resolved('சென்னையில் அலை நிலை எப்படி?')?.name).toBe('Chennai Port');
    // Malayalam "in Kerala" — a state, not a harbour.
    expect(resolved('കേരളത്തിൽ കടൽ എങ്ങനെയുണ്ട്?')?.name).toBe('Cochin Port');
  });

  it('requires a short alias in full rather than matching its stem', () => {
    expect(resolved('ପୁରୀରେ ମଛ ଧରିବା')?.name).toBe('Puri Landing Centre');
    // "पुरुष" begins with पुर, the stem of पुरी, but names no place.
    expect(resolved('यह पुरुष कौन है')).toBeNull();
  });

  it('returns null rather than guessing when no place is named', () => {
    expect(resolved('is it safe to go out tomorrow?')).toBeNull();
    expect(resolved('क्या मौसम ठीक है?')).toBeNull();
  });
});
