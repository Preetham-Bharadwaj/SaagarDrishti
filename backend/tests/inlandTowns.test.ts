import type { CoastalFeature } from '@saagardrishti/shared';
import { describe, expect, it } from 'vitest';

import { findInlandTown } from '../src/services/inlandTowns';
import { readInlandTown, readPlace } from '../src/services/placeService';

const HARBOURS: CoastalFeature[] = [];
const read = (text: string) => readPlace(text, HARBOURS);

describe('a town with no coast', () => {
  it.each([
    ['kolkata', 22.56, 88.36],
    ['check nearest harbour to kolkata', 22.56, 88.36],
    ['Can I go fishing from Calcutta today?', 22.56, 88.36],
    ['कोलकाता के पास बंदरगाह', 22.56, 88.36],
    ['কলকাতার কাছে কোন বন্দর?', 22.56, 88.36],
    ['ಬೆಂಗಳೂರಿನಲ್ಲಿ ಇದ್ದೇನೆ', 12.97, 77.59],
    ['nearest port to banglore', 12.97, 77.59],
    ['ahmedabad', 23.03, 72.59],
    ['mysore', 12.3, 76.64],
    ['howrah', 22.58, 88.32],
    ['nearest harbour to Sawai Madhopur', 25.98, 76.36],
    ['nearest harbour to dharwad', 15.35, 75.13],
  ])('is known, with where it is: %s', (text, latitude, longitude) => {
    const place = read(text);
    expect(place?.kind).toBe('inland');
    if (place?.kind !== 'inland') return;
    expect(place.point.latitude).toBeCloseTo(latitude, 1);
    expect(place.point.longitude).toBeCloseTo(longitude, 1);
  });

  it('is told apart by its state, and asked about when a town shares the name', () => {
    expect(read('Aurangabad, Bihar')).toMatchObject({
      kind: 'inland',
      point: { latitude: 24.752 },
    });
    expect(read('Aurangabad, Maharashtra')).toMatchObject({ point: { latitude: 19.878 } });
    expect(read('kota')).toMatchObject({
      kind: 'ambiguous',
      options: ['Kota, Rajasthan', 'Kota, Udupi, Karnataka'],
    });
    // About the sea, the beach in Goa is meant and not the town in Madhya Pradesh.
    expect(read('How are the waves near Betul?')).toMatchObject({ state: 'Goa' });
    // Tapped, each choice is read back as itself.
    expect(read('Kota, Rajasthan')?.kind).toBe('inland');
    expect(read('Kota, Udupi, Karnataka')?.kind).toBe('place');
  });

  it('does not read the word for a harbour as the village of Bunder', () => {
    expect(read('ಹತ್ತಿರದ ಬಂದರು ಯಾವುದು?')).toBeNull();
    expect(read('ಬೆಂಗಳೂರಿಗೆ ಹತ್ತಿರದ ಬಂದರು ಯಾವುದು?')?.kind).toBe('inland');
    expect(read('पुण्याच्या जवळचे बंदर कोणते?')?.kind).toBe('inland');
  });

  it('never takes the place of one on the coast', () => {
    for (const text of ['Digha', 'waves near Puri', 'route from kolkata to digha', 'Kochi']) {
      expect(read(text)?.kind).toBe('place');
    }
    expect(read('Any warnings in Kerala?')?.kind).toBe('region');
    // The district's coast for a forecast, the town itself for the way to a harbour.
    expect(read('waves near Thrissur')?.kind).toBe('region');
    expect(readInlandTown('nearest harbour to Thrissur')?.kind).toBe('inland');
  });

  it.each([
    'Is it safe tomorrow morning?',
    'best time to go fishing',
    'kal main gaya tha, mausam kaisa hai',
    'is the sagar calm near me',
    'Where is the nearest harbour?',
    'How do you know?',
    'मछली पकड़ने जाने का सही समय क्या है?',
  ])('is not read into an ordinary question: %s', (text) => {
    expect(findInlandTown(text)).toBeNull();
  });
});
