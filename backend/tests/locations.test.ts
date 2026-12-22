import { LOCATION_CATEGORIES, SUPPORTED_LOCALES } from '@saagardrishti/shared';
import { describe, expect, it } from 'vitest';

import {
  ASKED_BACK,
  NAMED_PLACES,
  REGIONAL,
  SETTLED_BY_STATE,
  SPELLINGS,
  type LocationQuery,
} from './fixtures/locationQueries';
import { HARBOURS } from './helpers/harbours';
import { checkLocations } from '../src/db/importLocations';
import { detectLanguage } from '../src/llm/language';
import { localText } from '../src/llm/localText';
import { departureNamed } from '../src/llm/vocabulary';
import { locationRegistry, type RegistryPlace } from '../src/services/locationRegistry';
import { readPlace, searchPlaces } from '../src/services/placeService';
import { haversineKm } from '../src/utils/geo';

/**
 * Which place a question names, over the whole coast, with the real registry
 * and the real harbour list. No model, no network and no database.
 */

const ALL = [...NAMED_PLACES, ...SPELLINGS, ...REGIONAL, ...ASKED_BACK, ...SETTLED_BY_STATE];

describe('names people use for places on the coast', () => {
  it('covers every coastal state and territory with at least a hundred questions', () => {
    expect(HARBOURS).toHaveLength(30);
    expect(new Set(ALL.map(({ text }) => text)).size).toBeGreaterThanOrEqual(100);
    const states = new Set(ALL.map(({ state }) => state).filter(Boolean));
    expect(states.size).toBeGreaterThanOrEqual(13);
  });

  it.each(ALL.map((query): [string, LocationQuery] => [query.text, query]))(
    '"%s"',
    (text, query) => {
      const read = readPlace(text, HARBOURS);
      if (query.kind) {
        expect(read?.kind).toBe(query.kind);
        return;
      }
      if (read?.kind !== 'place' || !query.at) throw new Error(`read as ${JSON.stringify(read)}`);
      const [latitude, longitude] = query.at;
      expect(haversineKm(read.point, { latitude, longitude })).toBeLessThanOrEqual(query.km ?? 15);
      if (query.state) expect(read.state).toBe(query.state);
    },
  );

  it('asks which Kovalam, with both to tap, and understands the one tapped', () => {
    const read = readPlace('Can I fish near Kovalam tomorrow?', HARBOURS);
    if (read?.kind !== 'ambiguous') throw new Error('not asked');
    for (const state of ['Kerala', 'Tamil Nadu']) {
      const option = read.options.find((entry) => entry.endsWith(state));
      expect(option).toMatch(/^Kovalam/);
      expect(readPlace(option ?? '', HARBOURS)).toMatchObject({ kind: 'place', state });
    }
    expect(localText('en', 'askWhichOne', { name: 'Kovalam' })).toBe('Which Kovalam do you mean?');
  });

  it.each(['Xyzpur ke paas fishing ja sakte hain?', 'Can I fish near Abcdpatnam?'])(
    'says it does not know the place in "%s"',
    (text) => {
      expect(readPlace(text, HARBOURS)?.kind).toBe('unknown');
    },
  );

  it.each(['Samudra ke paas mausam kaisa hai?', 'Mere paas kaun sa bandar hai?'])(
    'takes no name out of "%s"',
    (text) => {
      expect(readPlace(text, HARBOURS)).toBeNull();
    },
  );

  it('never gives a village of a district as the town the district is named after', () => {
    expect(
      readPlace('Can I go fishing near Vellappallam, Nagapattinam, Tamil Nadu?', HARBOURS),
    ).toMatchObject({ label: 'Vellappallam, Tamil Nadu' });
    expect(readPlace('waves near Nagapattinam, Tamil Nadu', HARBOURS)).toMatchObject({
      label: expect.stringMatching(/^Nagapattinam/),
    });
  });

  it('tells a town from its port', () => {
    expect(readPlace('waves in Mangalore', HARBOURS)).toMatchObject({
      label: expect.not.stringContaining('Port'),
    });
    expect(readPlace('waves at New Mangalore Port', HARBOURS)).toMatchObject({
      label: 'New Mangalore Port, Karnataka',
    });
  });

  it('puts Karaikal, Mahe and Yanam in Puducherry, far apart as they are', () => {
    for (const name of ['Karaikal', 'Mahe', 'Yanam']) {
      expect(readPlace(`waves near ${name}`, HARBOURS)).toMatchObject({ state: 'Puducherry' });
    }
  });

  it('words the questions back in every language, with the name in them', () => {
    for (const { code } of SUPPORTED_LOCALES) {
      for (const key of ['askWhichOne', 'askUnknownPlace'] as const) {
        expect(localText(code, key, { name: 'Kovalam' })).toContain('Kovalam');
      }
    }
  });
});

describe('the language of a question with a place in it', () => {
  it.each([
    ['Mangalore alli ivattu fishing hogbahuda?', 'kn'],
    ['Malpe hatra fish sigutta?', 'kn'],
    ['ಮಲ್ಪೆ ಹತ್ತಿರ ಮೀನುಗಾರಿಕೆಗೆ ಹೋಗಬಹುದಾ?', 'kn'],
    ['Chennai la fishing pogalama?', 'ta'],
    ['Rameswaram pakkathula sea eppadi irukku?', 'ta'],
    ['Kochi il innu fishing pokamo?', 'ml'],
    ['Vizag daggara waves ela unnayi?', 'te'],
    ['Aaj Veraval se fishing ja sakte hain?', 'hi'],
    ['Jakhau ke paas border kitna door hai?', 'hi'],
  ])('"%s" is %s, whatever the menu says', (text, locale) => {
    expect(detectLanguage(text, 'gu', 'menu').locale).toBe(locale);
  });

  it.each(['Chennai', 'Malpe', 'Rameswaram', 'Kochi'])(
    'a name alone ("%s") does not decide the language',
    (text) => {
      expect(detectLanguage(text, 'or', 'menu').locale).toBe('or');
    },
  );
});

describe('changing the harbour in words', () => {
  it.each([
    ['Leave from Malpe instead.', 'Malpe'],
    ['leave from Kasimedu Fishing Harbour', 'Kasimedu Fishing Harbour'],
    ["I'll leave from Kochi now", 'Kochi'],
    ['Change my harbour to Veraval', 'Veraval'],
  ])('"%s"', (text, name) => {
    expect(departureNamed(text)).toBe(name);
  });

  it.each([
    'Can I leave from Malpe tomorrow?',
    'What about Malpe?',
    'Is it safe to leave from Malpe at 5?',
    'Show me the route from Malpe',
  ])('is not what "%s" asks', (text) => {
    expect(departureNamed(text)).toBeNull();
  });
});

describe('searching for a village or harbour', () => {
  const search = (query: string, near?: { latitude: number; longitude: number }) =>
    searchPlaces(query, HARBOURS, near ?? null);

  it('gives a harbour of the list its id, and a village only the nearest one', () => {
    const [malpe] = search('Malpe').matches;
    expect(malpe).toMatchObject({ category: 'fishing_harbour', nearestHarbour: null });
    expect(malpe?.harbourId).toBeTruthy();
    for (const match of search('Gangolli').matches.filter((entry) => !entry.harbourId)) {
      expect(match.nearestHarbour?.name).toBeTruthy();
      expect(match.nearestHarbour?.name).not.toMatch(/Port$/);
    }
  });

  it('finds old names, other scripts and near spellings', () => {
    expect(search('Tuticorin').matches[0]?.state).toBe('Tamil Nadu');
    expect(search('ಮಲ್ಪೆ').matches[0]?.name).toContain('Malpe');
    const close = search('Ratnagari');
    expect(close.matches[0]?.name).toContain('Ratnagiri');
  });

  it('says district, state and a straight distance, few at a time', () => {
    const { matches } = search('ko', { latitude: 9.97, longitude: 76.26 });
    expect(matches.length).toBeGreaterThan(0);
    expect(matches.length).toBeLessThanOrEqual(8);
    for (const match of matches) {
      expect(match.state).toBeTruthy();
      expect(match.straightKm).not.toBeNull();
    }
    expect(search('Kochi').matches[0]?.straightKm).toBeNull();
  });

  it('lists a harbour once, however many sources have it', () => {
    for (const [query, name] of [
      ['cochin', 'Cochin Port'],
      ['Tuticorin', 'V.O. Chidambaranar Port'],
    ] as const) {
      const ports = search(query).matches.filter(({ category }) => category === 'commercial_port');
      expect(ports.map((match) => match.name)).toEqual([name]);
    }
  });

  it('finds nothing for a name that is nowhere', () => {
    expect(search('Qqzzxx')).toMatchObject({ matches: [] });
    expect(search('a').matches).toEqual([]);
  });
});

describe('what is in the registry', () => {
  const { places } = locationRegistry();
  const one: RegistryPlace = places.find((place) => place.name === 'Malpe') as RegistryPlace;
  const problems = (over: Partial<RegistryPlace>, ...more: RegistryPlace[]) =>
    checkLocations([{ ...one, ...over }, ...more]).errors.map(({ problem }) => problem);

  it('passes its own checks, with a source and a state for every place', () => {
    expect(checkLocations(places).errors).toEqual([]);
    expect(places.length).toBeGreaterThan(5_000);
    const odd = places.filter(
      ({ id, category, state }) =>
        !/^(geonames|wikidata|osm):/.test(id) || !LOCATION_CATEGORIES.includes(category) || !state,
    );
    expect(odd).toEqual([]);
  });

  it('refuses a missing, swapped or impossible position, an unknown state and a double id', () => {
    expect(problems({})).toEqual([]);
    expect(problems({ lat: Number.NaN })).not.toEqual([]);
    expect(problems({ lat: one.lon, lon: one.lat })).not.toEqual([]);
    const neighbour = places.find(({ name }) => name === 'Kundapura') as RegistryPlace;
    expect(problems({}, neighbour)).toEqual([]);
    expect(problems({ lat: 0, lon: 0 }, neighbour)).not.toEqual([]);
    expect(problems({ lat: 900 })).not.toEqual([]);
    expect(problems({ state: 'Atlantis' })).not.toEqual([]);
    expect(problems({}, one)).not.toEqual([]);
  });

  it('claims no village to be a fishing village, because no source says so', () => {
    expect(places.filter(({ category }) => category === 'coastal_fishing_village')).toEqual([]);
  });
});
