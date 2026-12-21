import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { CoastalFeature, CoastalFeatureKind } from '@saagardrishti/shared';
import { describe, expect, it } from 'vitest';

import { mentionedPlace, readPlace } from '../src/services/placeService';

/** The harbours as seeded, read from the seed itself so the two cannot drift. */
const seed = readFileSync(resolve(__dirname, '../seeds/001_coastal_features.sql'), 'utf8');
const harbours: CoastalFeature[] = [
  ...seed.matchAll(
    /\('([^']+)',\s*'([^']+)',\s*'(\w+)',\s*ST_SetSRID\(ST_MakePoint\(([\d.]+), ([\d.]+)\)/g,
  ),
].map(([, name, state, kind, lon, lat]) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [Number(lon), Number(lat)] },
  properties: { id: name!, name: name!, state: state!, kind: kind as CoastalFeatureKind },
}));
const read = (text: string, hint: string | null = null) => readPlace(text, harbours, hint);

/**
 * Where each name should land, to within 25 km. These are looked-up positions
 * of the towns, used to check the answer, never to produce it.
 */
const EXPECTED: ReadonlyArray<[string, number, number]> = [
  ['Veraval', 20.91, 70.36],
  ['Mumbai', 18.94, 72.83],
  ['Bombay', 18.94, 72.83],
  ['Panaji', 15.49, 73.82],
  ['Panjim', 15.49, 73.82],
  ['Goa', 15.4, 73.8],
  ['Mangaluru', 12.91, 74.85],
  ['Mangalore', 12.91, 74.85],
  ['Karwar', 14.81, 74.13],
  ['Kochi', 9.96, 76.27],
  ['Cochin', 9.96, 76.27],
  ['Kollam', 8.88, 76.58],
  ['Quilon', 8.88, 76.58],
  ['Rameswaram', 9.28, 79.31],
  ['Thoothukudi', 8.76, 78.13],
  ['Tuticorin', 8.76, 78.13],
  ['Kanyakumari', 8.08, 77.54],
  ['Cape Comorin', 8.08, 77.54],
  ['Chennai', 13.09, 80.28],
  ['Madras', 13.09, 80.28],
  ['Visakhapatnam', 17.69, 83.28],
  ['Vizag', 17.69, 83.28],
  ['Machilipatnam', 16.18, 81.14],
  ['Paradip', 20.27, 86.67],
  ['Digha', 21.63, 87.51],
  ['Sri Vijaya Puram', 11.67, 92.74],
  ['Port Blair', 11.67, 92.74],
  ['Kavaratti', 10.57, 72.64],
  ['Okha', 22.47, 69.07],
  ['Ratnagiri', 16.99, 73.31],
  ['Minicoy', 8.28, 73.05],
  ['Calicut', 11.25, 75.78],
];

const NATIVE: ReadonlyArray<[string, number, number]> = [
  ['मुंबई के पास लहरें कैसी हैं?', 18.94, 72.83],
  ['रत्नागिरी जवळ लाटा कशा आहेत?', 16.99, 73.31],
  ['ಮಂಗಳೂರಿನಲ್ಲಿ ಅಲೆಗಳು ಹೇಗಿವೆ?', 12.91, 74.85],
  ['ಕಾರವಾರದಲ್ಲಿ ಅಲೆಗಳು ಹೇಗಿವೆ?', 14.81, 74.13],
  ['കൊച്ചിയിൽ കടൽ എങ്ങനെയുണ്ട്?', 9.96, 76.27],
  ['കൊല്ലം തീരത്ത് കടൽ എങ്ങനെയുണ്ട്?', 8.88, 76.58],
  ['சென்னையில் அலை எப்படி?', 13.09, 80.28],
  ['கன்னியாகுமரி அருகே அலை எப்படி?', 8.08, 77.54],
  // Tamil drops the final ம் before a case ending, and "from" is a long one:
  // asked this way about the Sri Lankan boundary, the town was once not found.
  ['ராமேஸ்வரத்திலிருந்து இலங்கை கடல் எல்லை எவ்வளவு தூரம்?', 9.28, 79.31],
  ['ராமேஸ்வரத்தில் அலை எப்படி?', 9.28, 79.31],
  ['சென்னையிலிருந்து எல்லை எவ்வளவு தூரம்?', 13.09, 80.28],
  ['విశాఖపట్నం దగ్గర అలలు ఎలా ఉన్నాయి?', 17.69, 83.28],
  ['મુંબઈ પાસે દરિયો કેવો છે?', 18.94, 72.83],
  ['দীঘার কাছে সমুদ্র কেমন?', 21.63, 87.51],
  ['ପାରାଦୀପ ପାଖରେ ସମୁଦ୍ର କେମିତି?', 20.27, 86.67],
];

describe('names of coastal places', () => {
  it('has the harbour list to check against', () => expect(harbours).toHaveLength(30));

  it.each(EXPECTED)('finds %s', (name, latitude, longitude) => {
    for (const text of [`What are the waves near ${name} tomorrow?`, name, name.toLowerCase()]) {
      const place = read(text);
      expect(place?.kind, text).toBe('place');
      if (place?.kind !== 'place') return;
      expect(Math.abs(place.point.latitude - latitude)).toBeLessThan(0.25);
      expect(Math.abs(place.point.longitude - longitude)).toBeLessThan(0.25);
    }
  });

  it.each(NATIVE)('finds the place in: %s', (text, latitude, longitude) => {
    const place = read(text);
    expect(place?.kind).toBe('place');
    if (place?.kind !== 'place') return;
    expect(Math.abs(place.point.latitude - latitude)).toBeLessThan(0.25);
    expect(Math.abs(place.point.longitude - longitude)).toBeLessThan(0.25);
  });

  it('keeps the name that was used in view when the list has another', () => {
    const place = read('waves near Sri Vijaya Puram');
    expect(place).toMatchObject({ kind: 'place', label: expect.stringMatching(/Port Blair/) });
    expect(place).toMatchObject({ matchedOn: 'Sri Vijaya Puram' });
  });
});

describe('a name that does not settle the place', () => {
  it.each(['Kerala', 'Lakshadweep', 'Gujarat', 'Odisha', 'Andaman and Nicobar', 'केरल'])(
    'asks which part of %s, offering real places',
    (name) => {
      const region = read(name === 'केरल' ? 'केरल में समुद्र कैसा है?' : `Any warnings in ${name}?`);
      expect(region?.kind).toBe('region');
      if (region?.kind !== 'region') return;
      expect(region.options.length).toBeGreaterThan(1);
      for (const option of region.options) expect(read(`near ${option}`)?.kind).toBe('place');
    },
  );

  it.each([
    ['What are the waves near Atlantis tomorrow?', 'Atlantis'],
    ['is it rough near xyzabad', 'xyzabad'],
    ['Any fishing zones off Colombo?', 'Colombo'],
    ['कल ज़ुमरपुर के पास लहरें कैसी होंगी?', 'ज़ुमरपुर'],
  ])('says it does not know the place: %s', (text, name) => {
    expect(read(text)).toMatchObject({ kind: 'unknown', name });
  });

  it('asks which one when two towns far apart are both called this', () => {
    // Found in Phase 8C.1: "Kovalam" was answered for Kerala's, though the one
    // near Chennai is called Kovalam too (GeoNames lists it as Covelong).
    const place = read('Are there fishing restrictions near Kovalam?');
    expect(place).toMatchObject({ kind: 'ambiguous', name: 'Kovalam' });
    if (place?.kind !== 'ambiguous') return;
    expect(place.options.join(' | ')).toMatch(/Kerala/);
    expect(place.options.join(' | ')).toMatch(/Chengalpattu/);
    // An old name of a city is still that city, with no question.
    expect(read('waves near Bombay')).toMatchObject({ kind: 'place' });
    expect(read('waves near Quilon')).toMatchObject({ kind: 'place' });
  });

  it('offers a close spelling as a question, never as the answer', () => {
    expect(read('waves near Kavaratty')).toMatchObject({
      kind: 'unknown',
      options: expect.arrayContaining(['Kavaratti']),
    });
    expect(read('waves near Ratnagari')).toMatchObject({ kind: 'unknown' });
  });

  it('takes a name from a model only to look it up', () => {
    expect(read('ಅಲ್ಲಿ ಅಲೆಗಳು ಹೇಗಿವೆ?', 'Karwar')).toMatchObject({ kind: 'place' });
    expect(read('ಅಲ್ಲಿ ಅಲೆಗಳು ಹೇಗಿವೆ?', 'Nowhereville')).toMatchObject({ kind: 'unknown' });
  });
});

describe('a question that names no place', () => {
  it.each([
    'Is it safe to go fishing tomorrow?',
    'Find potential fishing zones near me',
    'सबसे पास का मछली क्षेत्र कहाँ है?',
    'सर्वात जवळचे मासेमारी क्षेत्र कुठे आहे?',
    'সবচেয়ে কাছের মাছ ধরার এলাকা কোথায়?',
    'மிக அருகில் உள்ள மீன்பிடி மண்டலம் எங்கே?',
    'అతి దగ్గర చేపల జోన్ ఎక్కడ?',
    'ഏറ്റവും അടുത്ത് മീൻ കിട്ടുന്ന മേഖല എവിടെ?',
    'ಅತಿ ಹತ್ತಿರದ ಮೀನುಗಾರಿಕೆ ವಲಯ ಎಲ್ಲಿದೆ?',
    'સૌથી નજીક માછીમારી ઝોન ક્યાં છે?',
    'ସବୁଠାରୁ ନିକଟରେ ମାଛ ଅଞ୍ଚଳ କେଉଁଠି?',
    'मी प्रतिबंधित पाण्याजवळ आहे का?',
    'ನಾನು ನಿರ್ಬಂಧಿತ ನೀರಿನ ಹತ್ತಿರ ಇದ್ದೇನೆಯೇ?',
    'Are there fishermen near here today?',
    'Take me to the nearest harbour',
    'What is the weather in the morning at sea?',
    'Any boats around zone 2?',
    'Is there a cyclone in the Arabian Sea?',
    // "Bengal" here is a sea, not West Bengal.
    'What is the cyclone outlook for the Bay of Bengal?',
    'बंगाल की खाड़ी में कम दबाव है क्या?',
    'Find the nearest Potential Fishing Zones from my location.',
    'Show official warnings from INCOIS for Friday',
    'Why is zone 1 recommended?',
    'मेरे पास मछली कहाँ है?',
    'मेरे घर के पास समुद्र कैसा है?',
    'क्या कल सुबह जाना ठीक है?',
    'ನನ್ನ ಹತ್ತಿರ ಮೀನು ಎಲ್ಲಿದೆ?',
    'ನಾಳೆ ಸಮುದ್ರ ಹೇಗಿರುತ್ತದೆ?',
    'எனக்கு அருகில் மீன் எங்கே?',
    'నా దగ్గర చేపలు ఎక్కడ?',
    'എന്റെ അടുത്ത് മീൻ എവിടെ?',
    'আমার কাছে মাছ কোথায়?',
    'મારી પાસે માછલી ક્યાં છે?',
    'ମୋ ପାଖରେ ମାଛ କେଉଁଠି?',
    'माझ्या जवळ मासे कुठे आहेत?',
  ])('%s', (text) => {
    expect(read(text)).toBeNull();
    expect(mentionedPlace(text)).toBeNull();
  });
});
