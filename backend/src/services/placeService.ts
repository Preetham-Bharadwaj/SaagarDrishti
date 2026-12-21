import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { CoastalFeature, GeoPoint } from '@saagardrishti/shared';

import { listFeatures, matchPlaceInText } from './geoService';
import { withoutSeaNames } from '../llm/capabilities';
import { haversineKm } from '../utils/geo';

/**
 * Works out which coastal place a question names, or says that it cannot.
 *
 * Positions come from the app's harbour list or from GeoNames
 * (`seeds/data/coastal_places.json`, see `db/buildPlaces.ts`), never from a
 * model and never from a near miss. A name that is unknown, that covers a long
 * coast, or that belongs to two distant places becomes a question with real
 * alternatives. It must not quietly turn into the last place talked about, or
 * into wherever the phone is.
 */

interface GazetteerPlace {
  id: number;
  name: string;
  state: string;
  district: string;
  lat: number;
  lon: number;
  population: number;
  coastKm: number;
  names: string[];
}
interface Region {
  id: number;
  name: string;
  kind: 'state' | 'district';
  state: string;
  names: string[];
}

export type PlaceReading =
  | { kind: 'place'; label: string; state: string; point: GeoPoint; matchedOn: string }
  /** A state or district: too long a coast for one forecast. */
  | { kind: 'region'; name: string; state: string; options: string[] }
  /** Two places far apart share the name. */
  | { kind: 'ambiguous'; name: string; options: string[] }
  /** Named, and not in either list. `options` are close spellings, if any. */
  | { kind: 'unknown'; name: string; options: string[] }
  /** A city far from any sea: where they live, never where they sail from. */
  | { kind: 'inland'; name: string; options: string[] };

const DATA = resolve(__dirname, '../../seeds/data/coastal_places.json');
const MAX_OPTIONS = 5;
/** Towns this size are recognised anywhere in a sentence. */
const WELL_KNOWN = 20_000;
/** Places this near each other are the same stretch of sea. */
const SAME_WATER_KM = 20;

type Entry = { place: GazetteerPlace; primary: boolean } | { region: Region };

interface Gazetteer {
  places: GazetteerPlace[];
  index: Map<string, Entry[]>;
  /** Names in Indian scripts, longest first, for matching with case endings. */
  native: Array<{ stem: string; key: string }>;
  longest: number;
}

/** Lower case, without accents on Latin letters. Indic vowel signs are kept. */
export const normaliseName = (text: string): string =>
  text
    .toLowerCase()
    // Joiners change how an Indic word is drawn, not which word it is.
    .replace(/[\u200c\u200d]/g, '')
    .normalize('NFD')
    .replace(/(?<=\p{Script=Latin})\p{M}+/gu, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();

const isLatin = (text: string): boolean => /^[\p{Script=Latin}\d ]+$/u.test(text);

/** GeoNames lists these as alternative names; in a question they are words. */
const ORDINARY_WORDS = new Set(['bed', 'bare', 'ran', 'anand', 'islands', 'north', 'south']);

/** "Kanniyakumari district", as GeoNames has it in some languages. */
const DISTRICT_WORD = /\s+(district|ज़िला|जिला|जिल्हा|জেলা|மாவட்டம்|జిల్లా|ജില്ല|ಜಿಲ್ಲೆ|જિલ્લો|જીલ્લો|ଜିଲ୍ଲା)$/i;

/**
 * Everyday spellings GeoNames lacks, by its id. They add a name to a place it
 * already has; the position is still GeoNames's. Add only ones you are sure of.
 */
const MORE_SPELLINGS: ReadonlyArray<readonly [number, string]> = [
  [
    1268008, // Kanniyakumari
    'कन्याकुमारी கன்னியாகுமரி കന്യാകുമാരി కన్యాకుమారి ಕನ್ಯಾಕುಮಾರಿ কন্যাকুমারী કન્યાકુમારી',
  ],
  [1258698, 'ராமேஸ்வரம் రామేశ్వరం ರಾಮೇಶ್ವರಂ'], // Rameswaram
  [1261066, 'ઓખા ओखा'], // Okha
  [11185845, 'മിനിക്കോയ് मिनिकॉय'], // Minicoy
];

let loaded: Gazetteer | null = null;

function gazetteer(): Gazetteer {
  if (loaded) return loaded;
  const data = JSON.parse(readFileSync(DATA, 'utf8')) as {
    places: GazetteerPlace[];
    regions: Region[];
  };
  const index = new Map<string, Entry[]>();
  const add = (name: string, entry: Entry): void => {
    const key = normaliseName(name);
    if (key.length < 3 || ORDINARY_WORDS.has(key)) return;
    const there = index.get(key) ?? [];
    const id = (item: Entry): number => ('place' in item ? item.place.id : item.region.id);
    if (!there.some((item) => id(item) === id(entry))) index.set(key, [...there, entry]);
  };
  for (const place of data.places) {
    for (const name of place.names) add(name, { place, primary: name === place.name });
  }
  for (const [id, spellings] of MORE_SPELLINGS) {
    const place = data.places.find((candidate) => candidate.id === id);
    for (const name of place ? spellings.split(' ') : []) {
      add(name, { place: place as GazetteerPlace, primary: false });
    }
  }
  for (const region of data.regions) {
    for (const name of region.names) {
      add(name, { region });
      add(name.replace(DISTRICT_WORD, ''), { region });
    }
  }

  const native = [...index.keys()]
    .filter((key) => !isLatin(key) && !key.includes(' '))
    // Tamil drops a final ம் before a case ending: ராமேஸ்வரம், ராமேஸ்வரத்தில்.
    .map((key) => ({ key, stem: key.replace(/ம்$/u, '').replace(/[\p{Mn}\p{Mc}]+$/u, '') }))
    // A short stem is the beginning of too many other words.
    .filter(({ stem }) => [...stem].length >= 4)
    .sort((a, b) => b.stem.length - a.stem.length);
  const longest = Math.max(...[...index.keys()].map((key) => key.split(' ').length));
  loaded = { places: data.places, index, native, longest };
  return loaded;
}

/** Words that put a place after them. */
const CUE = /^(near|at|off|in|around|from|to|of|for|about|towards?|by|via|and)$/;

interface Hit {
  key: string;
  /** As the user wrote it. */
  spoken: string;
  entries: Entry[];
}

/** The longest name in the text that the gazetteer knows. */
/** Tamil's case endings run long: "-த்திலிருந்து" ("from") alone is twelve characters. */
const endingRoom = (token: string): number => (/[\u0B80-\u0BFF]/u.test(token) ? 13 : 8);

function findName(text: string): Hit | null {
  const { index, native, longest } = gazetteer();
  const written = text
    .replace(/[\u200c\u200d]/g, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
  const tokens = written.map(normaliseName);
  let best: Hit | null = null;

  for (let start = 0; start < tokens.length; start += 1) {
    for (let size = Math.min(longest, tokens.length - start); size > 0; size -= 1) {
      const key = tokens.slice(start, start + size).join(' ');
      const entries = index.get(key);
      if (!entries || (best && best.key.length >= key.length)) continue;
      const spoken = written.slice(start, start + size).join(' ');
      // A hamlet's name may be an ordinary word somewhere. Take it as a place
      // only where the sentence does.
      const known = entries.some(
        (entry) => 'region' in entry || (entry.place.population >= WELL_KNOWN && key.length >= 5),
      );
      const cued =
        !isLatin(key) ||
        CUE.test(tokens[start - 1] ?? '') ||
        tokens.length <= 3 ||
        (start > 0 && /^\p{Lu}/u.test(spoken));
      if (known || cued) best = { key, spoken, entries };
    }
  }
  if (best) return best;

  for (const token of tokens) {
    if (isLatin(token)) continue;
    // "ಕಾರವಾರದಲ್ಲಿ": the case ending is part of the word.
    const match = native.find(
      ({ stem }) => token.startsWith(stem) && token.length <= stem.length + endingRoom(token),
    );
    if (match) {
      return { key: match.key, spoken: match.key, entries: index.get(match.key) ?? [] };
    }
  }
  return null;
}

const toPoint = (place: GazetteerPlace): GeoPoint => ({
  latitude: place.lat,
  longitude: place.lon,
});

const withState = (place: GazetteerPlace): string => `${place.name}, ${place.state}`;

function regionOptions(region: Region): string[] {
  return gazetteer()
    .places.filter(
      (place) =>
        place.state === region.state &&
        place.coastKm <= 8 &&
        (region.kind === 'state' || region.names.includes(place.district)),
    )
    .sort((a, b) => b.population - a.population)
    .slice(0, MAX_OPTIONS)
    .map((place) => place.name);
}

function readHit(hit: Hit): PlaceReading {
  const region = hit.entries.flatMap((entry) => ('region' in entry ? [entry.region] : []))[0];
  let places = hit.entries.flatMap((entry) => ('place' in entry ? [entry] : []));
  if (places.length === 0 && region) {
    // "रत्नागिरी" is listed for the district only, but names its town as well.
    places = (gazetteer().index.get(normaliseName(region.name)) ?? []).flatMap((entry) =>
      'place' in entry && entry.primary && entry.place.state === region.state ? [entry] : [],
    );
  }
  if (places.length === 0 && region) {
    return {
      kind: 'region',
      name: hit.spoken,
      state: region.state,
      options: regionOptions(region),
    };
  }
  // The place actually called this beats one that merely used to be.
  const named = places.filter((entry) => entry.primary);
  const ranked = (named.length > 0 ? named : places)
    .map((entry) => entry.place)
    .sort((a, b) => b.population - a.population);
  const [first, ...others] = ranked as [GazetteerPlace, ...GazetteerPlace[]];
  // But a town far away that people still call this is asked about, never
  // passed over: "Kovalam" is in Kerala and, listed as Covelong, near Chennai.
  const alsoCalled = places.map((entry) => entry.place).filter((place) => !ranked.includes(place));
  const rivals = [...others, ...alsoCalled].filter(
    (other) =>
      other.population * 10 > first.population &&
      haversineKm(toPoint(first), toPoint(other)) > SAME_WATER_KM,
  );
  if (rivals.length > 0) {
    return {
      kind: 'ambiguous',
      name: hit.spoken,
      options: [first, ...rivals]
        .slice(0, MAX_OPTIONS)
        .map((place) => `${place.name} (${place.district || place.state})`),
    };
  }
  const same = normaliseName(hit.spoken) === normaliseName(first.name);
  return {
    kind: 'place',
    // The name they used stays in view: "Panaji (Panjim), Goa".
    label: same ? withState(first) : `${hit.spoken} (${first.name}), ${first.state}`,
    state: first.state,
    point: toPoint(first),
    matchedOn: hit.spoken,
  };
}

// --- Names nobody knows -------------------------------------------------------

/** Capitalised or ordinary words after "near" and the like that name no town. */
const NOT_A_TOWN = new Set(
  (
    'a an the this that these those my our your his her their me us you him them it here there home house shore coast ' +
    'coastline sea ocean water waters beach port harbour harbor landing boat ship zone zones area areas region place ' +
    'places spot spots point fishing fish fishery reef reefs island islands river mouth estuary border boundary line ' +
    'current position location gps any some all each every where which what noon midnight dawn dusk sunrise sunset ' +
    'morning afternoon evening night today tonight tomorrow yesterday now soon later next last week weekend month ' +
    'hour hours minutes day days monday tuesday wednesday thursday friday saturday sunday january february march april ' +
    'may june july august september october november december india indian bharat arabian bay bengal laccadive gulf ' +
    'mannar palk strait incois imd gdacs eez pfz sst nasa restricted prohibited protected forbidden banned unsafe dangerous marine maritime international sanctuary ' +
    'english hindi marathi tamil telugu kannada malayalam ' +
    'gujarati bengali odia high low deep shallow safe rough danger one two three first second third'
  ).split(' '),
);

/** "near me", "near here", "near the shore", "near the zone", by how they begin. */
const NATIVE_NOT_A_TOWN =
  /^(मेर|हमार|तुम|आपक|आपल|अपन|यह[ाँी]|वह|किनार|तट|समुद्र|बंदर|माझ्य|आमच्य|इथ|क्षेत्र|ज़ोन|जोन|झोन|मछली|मास|আমা|আপনা|তোমা|এখান|সমুদ্র|উপকূল|বন্দর|অঞ্চল|জোন|মাছ|எங்க|உங்க|நம்ம|எனக்கு|என்ன|இங்கே|கரை|கடல்|கடற்கரை|துறைமுக|மண்டல|மீன்|నాకు|మీకు|మనకు|ఇక్కడ|తీర|సముద్ర|ఓడరేవు|జోన్|చేపల|എന്റെ|ഞങ്ങ|നിങ്ങ|നമ്മ|ഇവിടെ|തീര|കടൽ|കടലി|തുറമുഖ|മേഖല|മീൻ|ನನ್|ನಮ್|ನಿಮ್|ಇಲ್ಲಿ|ತೀರ|ಕರಾವಳಿ|ಸಮುದ್ರ|ಬಂದರ|ವಲಯ|ಮೀನು|માર|અમાર|તમાર|આપણ|અહીં|કિનાર|દરિય|બંદર|ઝોન|માછ|ମୋର|ଆମ|ଆପଣ|ତୁମ|ଏଠ|କୂଳ|ସମୁଦ୍ର|ବନ୍ଦର|ମାଛ|पानी|पाण्य|जलस|सीमा|सीमे|सरहद|জলস|সীমা|எல்லை|నీటి|జలా|సరిహద్ద|അതിർത്തി|ಗಡಿ|ನೀರ|પાણી|સીમા|સરહદ|ସୀମା|ପାଣି|ଜଳସ)/;
/** "Most", as in "the nearest zone", and short pronouns: whole words only. */
const NATIVE_SMALL_WORDS = new Set(
  (
    'सबसे सर्वात सगळ्यात बहुत खूप कितना সবচেয়ে সব খুব என் மிக மிகவும் அதிக அதி చాలా అతి അതി എന്‍ എന് ഏറ്റവും വളരെ ' +
    'ಅತಿ ಅತ್ಯಂತ ತುಂಬಾ ಬಹಳ સૌથી બહુ ખૂબ ସବୁଠାରୁ ସବୁଠୁ ସବୁଠା ସବୁଠ ବହୁତ'
  ).split(' '),
);
const NATIVE_NEAR = [
  /(\S+)\s+के\s+(?:पास|निकट|नज़दीक|नजदीक|आसपास)/,
  /(\S+?)(?:च्या|ाच्या)?\s*जवळ/,
  /(\S+?)(?:ের|র|-এর)?\s+(?:কাছে|কাছাকাছি)/,
  /(\S+?)(?:க்கு)?\s+(?:அருகே|அருகில்|பக்கத்தில்)/,
  /(\S+)\s+(?:దగ్గర|సమీపంలో|దగ్గరలో)/,
  /(\S+?)(?:ക്ക്|യ്ക്ക്|ിന്|ന്)?\s+(?:അടുത്ത്|സമീപം|അരികെ)/,
  /(\S+?)(?:ದ|ನ|ಿನ)?\s+(?:ಹತ್ತಿರ|ಬಳಿ|ಸಮೀಪ)/,
  /(\S+?)\s*(?:ની|ના|ને)?\s+(?:પાસે|નજીક)/,
  /(\S+?)(?:ର)?\s+(?:ପାଖରେ|ନିକଟରେ)/,
];

/**
 * Large cities with no coast. Someone writing from one is asked for a harbour;
 * offering a coastal hamlet with a similar spelling would be no help. Only
 * consulted for a name the coastal list does not hold.
 */
const INLAND_CITIES = new Set(
  (
    'bengaluru bangalore banglore mysuru mysore hubballi hubli dharwad belagavi belgaum ballari bellary tumakuru shivamogga ' +
    'shimoga hassan mandya kalaburagi gulbarga davangere hyderabad secunderabad warangal vijayawada tirupati kurnool ' +
    'coimbatore madurai salem erode vellore tiruchirappalli trichy hosur pune nashik nagpur aurangabad solapur kolhapur ' +
    'satara delhi gurugram gurgaon noida faridabad chandigarh jaipur jodhpur udaipur kota ajmer lucknow kanpur agra ' +
    'varanasi allahabad prayagraj patna gaya ranchi jamshedpur dhanbad bhopal indore gwalior jabalpur raipur bilaspur ' +
    'ahmedabad gandhinagar rajkot vadodara cuttack rourkela sambalpur asansol durgapur siliguri guwahati dehradun ' +
    'amritsar ludhiana srinagar jammu shimla'
  ).split(' '),
);

const isInlandCity = (name: string): boolean =>
  INLAND_CITIES.has(normaliseName(name).replace(/^new /, ''));

/** A name the sentence uses as a place, whether or not anyone knows it. */
export function mentionedPlace(text: string): string | null {
  const name = "\\p{L}[\\p{L}\\p{M}'-]+";
  const capitalised = new RegExp(
    `\\b(?:near|off|around|at|in|from|for|towards|close to)\\s+((?:\\p{Lu}[\\p{L}\\p{M}'-]+)(?:\\s+\\p{Lu}[\\p{L}\\p{M}'-]+){0,2})`,
    'u',
  ).exec(text)?.[1];
  const plain = new RegExp(`\\b(?:near|around|close to)\\s+(${name})`, 'iu').exec(text)?.[1];
  for (const found of [capitalised, plain]) {
    if (!found || !/^\p{Script=Latin}/u.test(found)) continue;
    const words = found.split(/\s+/).filter((word) => !NOT_A_TOWN.has(word.toLowerCase()));
    if (words.length > 0 && words[0] === found.split(/\s+/)[0] && words[0]!.length >= 3) {
      return words.join(' ');
    }
  }
  for (const pattern of NATIVE_NEAR) {
    const found = pattern.exec(text)?.[1];
    if (
      found &&
      [...found].length >= 3 &&
      !NATIVE_SMALL_WORDS.has(found) &&
      !NATIVE_NOT_A_TOWN.test(found)
    ) {
      return found;
    }
  }
  return null;
}

function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next.push(
        Math.min(
          (row[j] ?? 0) + 1,
          (next[j - 1] ?? 0) + 1,
          (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
        ),
      );
    }
    row = next;
  }
  return row[b.length] ?? limit + 1;
}

/** Close spellings, offered as a question and never taken as the answer. */
function similarPlaces(name: string): string[] {
  const key = normaliseName(name);
  if (!isLatin(key) || key.length < 5) return [];
  const limit = key.length >= 8 ? 2 : 1;
  const found = new Map<number, { place: GazetteerPlace; distance: number }>();
  for (const [candidate, entries] of gazetteer().index) {
    const distance = editDistance(key, candidate, limit);
    if (distance > limit) continue;
    for (const entry of entries) {
      if (!('place' in entry)) continue;
      const before = found.get(entry.place.id);
      if (!before || before.distance > distance) {
        found.set(entry.place.id, { place: entry.place, distance });
      }
    }
  }
  return [...found.values()]
    .sort((a, b) => a.distance - b.distance || b.place.population - a.place.population)
    .slice(0, 3)
    .map(({ place }) => place.name);
}

// --- Reading a question -------------------------------------------------------

/** Pure, so the whole behaviour can be tested without a database. */
export function readPlace(
  text: string,
  features: readonly CoastalFeature[],
  /** A place a model read in the text. It supplies a name, never a position. */
  hint: string | null = null,
): PlaceReading | null {
  text = withoutSeaNames(text);
  // A model may hand back the sea itself as the place.
  if (hint && withoutSeaNames(hint).trim() === '') hint = null;
  const harbour = matchPlaceInText(text, features);
  const hit = findName(text);
  if (harbour && !harbour.stateOnly) {
    const [longitude, latitude] = harbour.feature.geometry.coordinates;
    const point = { latitude, longitude };
    const town = hit ? readHit(hit) : null;
    // "Puri" inside a longer name the gazetteer knows is not Puri.
    const other =
      town?.kind === 'place' &&
      hit !== null &&
      hit.key.length > normaliseName(harbour.matchedOn).length &&
      haversineKm(town.point, point) > SAME_WATER_KM;
    if (!other) {
      const { name, state } = harbour.feature.properties;
      return {
        kind: 'place',
        label: `${name}, ${state}`,
        state,
        point,
        matchedOn: harbour.matchedOn,
      };
    }
  }
  if (hit) return readHit(hit);
  if (harbour) {
    // Known by its state alone, in a spelling only the harbour list has.
    const { state } = harbour.feature.properties;
    const region = gazetteer()
      .index.get(normaliseName(state))
      ?.find((entry) => 'region' in entry);
    return {
      kind: 'region',
      name: harbour.matchedOn,
      state,
      options: region && 'region' in region ? regionOptions(region.region) : [],
    };
  }

  if (hint && !NOT_A_TOWN.has(normaliseName(hint).split(' ')[0] ?? '')) {
    const read = readPlace(hint, features);
    if (read) return read;
    if (isInlandCity(hint)) return { kind: 'inland', name: hint, options: [] };
    return { kind: 'unknown', name: hint, options: similarPlaces(hint) };
  }
  const name = mentionedPlace(text);
  if (!name) return null;
  if (isInlandCity(name)) return { kind: 'inland', name, options: [] };
  return { kind: 'unknown', name, options: similarPlaces(name) };
}

export async function readPlaceInText(
  text: string,
  hint: string | null = null,
): Promise<PlaceReading | null> {
  return readPlace(text, await listFeatures({ limit: 500 }), hint);
}
