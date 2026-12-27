import type {
  CoastalFeature,
  GeoPoint,
  LocationCategory,
  LocationVerification,
  PlaceMatch,
  PlaceSearchResult,
} from '@saagardrishti/shared';

import { listFeatures, matchPlaceInText } from './geoService';
import {
  locationRegistry,
  pointOf,
  portKey,
  type Region,
  type RegistryPlace as GazetteerPlace,
} from './locationRegistry';
import { findInlandTown, inlandLabel, type InlandHit } from './inlandTowns';
import { foldName, isLatin, normaliseName } from './placeNames';
import { withoutSeaNames } from '../llm/capabilities';
import { haversineKm } from '../utils/geo';

export { normaliseName } from './placeNames';

/**
 * Works out which coastal place a question names, or says that it cannot.
 *
 * Positions come from the app's harbour list or from the location registry
 * (`locationRegistry.ts`), never from a model and never from a near miss. A name that is unknown, that covers a long
 * coast, or that belongs to two distant places becomes a question with real
 * alternatives. It must not quietly turn into the last place talked about, or
 * into wherever the phone is.
 */

export type PlaceReading =
  | { kind: 'place'; label: string; state: string; point: GeoPoint; matchedOn: string }
  /** A state or district: too long a coast for one forecast. */
  | { kind: 'region'; name: string; state: string; options: string[] }
  /** Two places far apart share the name. */
  | { kind: 'ambiguous'; name: string; options: string[] }
  /** Named, and not in either list. `options` are close spellings, if any. */
  | { kind: 'unknown'; name: string; options: string[] }
  /** A city far from any sea: where they live, never where they sail from. */
  | { kind: 'inland'; name: string; point: GeoPoint; options: string[] };

const MAX_OPTIONS = 5;
/** Towns this size are recognised anywhere in a sentence. */
const WELL_KNOWN = 20_000;
/** Places this near each other are the same stretch of sea. */
const SAME_WATER_KM = 20;
/** A city this many times larger is what its old name means. */
const MUCH_BIGGER = 100;

type PlaceEntry = { place: GazetteerPlace; primary: boolean };
type Entry = PlaceEntry | { region: Region };

interface Gazetteer {
  places: GazetteerPlace[];
  index: Map<string, Entry[]>;
  /** Names in Indian scripts, longest first, for matching with case endings. */
  native: Array<{ stem: string; key: string }>;
  /** Names by `foldName`: one key for the ways a name is written in Latin letters. */
  folded: Map<string, PlaceEntry[]>;
  longest: number;
}

/** GeoNames lists these as alternative names; in a question they are words. */
const ORDINARY_WORDS = new Set(
  (
    'bed bare ran anand islands north south bad more man fort at pet band pale cola bet dari mus moti adi main road ' +
    'camp colony island beach harbour port center centre market bazar bazaar village town new old one two three ' +
    // "Harbour", which is also the name of the village of Bunder.
    'ಬಂದರು ಬಂದರ್ बंदर बन्दर बंदरगाह બંદર বন্দর ବନ୍ଦର బందరు'
  ).split(' '),
);

/** "Kanniyakumari district", as GeoNames has it in some languages. */
const DISTRICT_WORD = /\s+(district|ज़िला|जिला|जिल्हा|জেলা|மாவட்டம்|జిల్లా|ജില്ല|ಜಿಲ್ಲೆ|જિલ્લો|જીલ્લો|ଜିଲ୍ଲା)$/i;

/**
 * Everyday spellings GeoNames lacks, by its id. They add a name to a place it
 * already has; the position is still GeoNames's. Add only ones you are sure of.
 */
const MORE_SPELLINGS: ReadonlyArray<readonly [id: string, spellings: string]> = [
  [
    'geonames:1268008', // Kanniyakumari
    'कन्याकुमारी கன்னியாகுமரி കന്യാകുമാരി కన్యాకుమారి ಕನ್ಯಾಕುಮಾರಿ কন্যাকুমারী કન્યાકુમારી',
  ],
  ['geonames:1258698', 'ராமேஸ்வரம் రామేశ్వరం ರಾಮೇಶ್ವರಂ'], // Rameswaram
  ['geonames:1261066', 'ઓખા ओखा'], // Okha
  ['geonames:11185845', 'മിനിക്കോയ് मिनिकॉय'], // Minicoy
  ['geonames:1263780', 'Mangluru Mangluru_port'], // Mangaluru
  ['geonames:1275930', 'Bhimili Bheemili భీమిలి'], // Bhimunipatnam
  ['geonames:1253888', 'ಉಳ್ಳಾಲ'], // Ullal
  ['geonames:1273834', 'ಕುಂದಾಪುರ'], // Kundapura
  ['geonames:1276067', 'ಭಟ್ಕಳ'], // Bhatkal
  ['geonames:1272140', 'દ્વારકા द्वारका'], // Dwarka
  ['geonames:1264007', 'मालवण'], // Malvan
  ['geonames:1268566', 'কাকদ্বীপ'], // Kakdwip
  ['osm:n10748231638', 'Malim'], // Malim Betim
];

let loaded: Gazetteer | null = null;

const idOf = (entry: Entry): string | number =>
  'place' in entry ? entry.place.id : entry.region.id;

function gazetteer(): Gazetteer {
  if (loaded) return loaded;
  const data = locationRegistry();
  const index = new Map<string, Entry[]>();
  const add = (name: string, entry: Entry): void => {
    const key = normaliseName(name);
    if (key.length < 3 || ORDINARY_WORDS.has(key)) return;
    const there = index.get(key) ?? [];
    if (!there.some((item) => idOf(item) === idOf(entry))) index.set(key, [...there, entry]);
  };
  for (const place of data.places) {
    for (const name of place.names) {
      add(name, { place, primary: name === place.name });
      // "Havelock Island" is asked about as "Havelock".
      if (place.category === 'island') {
        add(name.replace(/\s+islands?$/i, ''), { place, primary: false });
      }
    }
  }
  for (const [id, spellings] of MORE_SPELLINGS) {
    const place = data.places.find((candidate) => candidate.id === id);
    for (const name of place ? spellings.split(' ') : []) {
      add(name.replaceAll('_', ' '), { place: place as GazetteerPlace, primary: false });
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
  const folded = new Map<string, PlaceEntry[]>();
  for (const [key, entries] of index) {
    if (!isLatin(key)) continue;
    const fold = foldName(key);
    const there = folded.get(fold) ?? [];
    for (const entry of entries) {
      if ('place' in entry && !there.some((item) => item.place.id === entry.place.id)) {
        there.push(entry);
      }
    }
    if (there.length > 0) folded.set(fold, there);
  }
  const longest = Math.max(...[...index.keys()].map((key) => key.split(' ').length));
  loaded = { places: data.places, index, native, folded, longest };
  return loaded;
}

/** Words that put a place after them. */
const CUE = /^(near|at|off|in|around|from|to|of|for|about|towards?|by|via|and)$/;
/**
 * The same said after the name, as Indian languages do, typed in Latin
 * letters: "Jakhau ke paas", "Malpe hatra", "Rameswaram pakkathula".
 */
const AFTER_CUE =
  /^(ke|ki|ka|ko|se|me|mein|mai|par|pas|paas|la|le|il|ile|alli|yalli|inda|ge|hatra|hattira|hattra|pakkathula|pakkathil|pakkam|kitta|arugil|aduthu|aduth|daggara|dagara|lo|nunchi|ku|jawal|javal|jawaḷ|madhe|chya|kache|kachhe|pase|najik|ma|thi|re|pakhare)$/;
/** The same written onto the name: "Chennaila", "Kochiyil", "Malpeyalli". */
const LATIN_ENDING =
  /^(la|le|il|yil|ile|yile|alli|yalli|nalli|dalli|lo|lonu|ma|thula|athula|ukku|kku|yku)$/;

interface Hit {
  key: string;
  /** As the user wrote it. */
  spoken: string;
  entries: Entry[];
}

/** Tamil's case endings run long: "-த்திலிருந்து" ("from") alone is twelve characters. */
const endingRoom = (token: string): number => (/[\u0B80-\u0BFF]/u.test(token) ? 13 : 8);

const PLACE_ONLY = /^\s*[\p{L}\p{M}][\p{L}\p{M}\s'’().-]*(?:,\s*[\p{L}\p{M}\s'’().-]+){1,2}$/u;

type Span = Hit & { start: number; end: number };

/** The longest name in the text that the gazetteer knows. */
function findName(text: string): Hit | null {
  const { index, native, folded, longest } = gazetteer();
  const written = text
    .replace(/[\u200c\u200d]/g, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
  const tokens = written.map(normaliseName);
  const hits: Span[] = [];
  // "Kovalam, Chengalpattu, Tamil Nadu": nothing but a place, as our own choices say it.
  const label = tokens.length <= 8 && PLACE_ONLY.test(text);
  const cuedAt = (start: number, end: number): boolean =>
    (label && start === 0) ||
    CUE.test(tokens[start - 1] ?? '') ||
    AFTER_CUE.test(tokens[end] ?? '') ||
    tokens.length <= 3 ||
    (start > 0 && /^\p{Lu}/u.test(written[start] ?? ''));

  for (let start = 0; start < tokens.length; start += 1) {
    for (let size = Math.min(longest, tokens.length - start); size > 0; size -= 1) {
      const end = start + size;
      const key = tokens.slice(start, end).join(' ');
      const entries = index.get(key);
      if (!entries) continue;
      const spoken = written.slice(start, end).join(' ');
      // "Kaun sa bandar" is "which harbour"; "Bandar" is Machilipatnam.
      if (spoken === 'bandar') continue;
      // A hamlet's name may be an ordinary word somewhere. Take it as a place
      // only where the sentence does.
      const known = entries.some(
        (entry) => 'region' in entry || (entry.place.population >= WELL_KNOWN && key.length >= 5),
      );
      if (known || !isLatin(key) || cuedAt(start, end)) {
        hits.push({ key, spoken, entries, start, end });
      }
    }
  }
  if (hits.length > 0) return settleByRegion(hits, tokens);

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

  for (let start = 0; start < tokens.length; start += 1) {
    const token = tokens[start] ?? '';
    if (!isLatin(token)) continue;
    for (let length = token.length - 2; length >= 5; length -= 1) {
      const key = token.slice(0, length);
      const entries = index.get(key);
      if (
        entries?.some((entry) => 'place' in entry && entry.place.population >= WELL_KNOWN) &&
        LATIN_ENDING.test(token.slice(length))
      ) {
        return { key, spoken: (written[start] ?? '').slice(0, length), entries };
      }
    }
  }

  // "Danushkodi", "Rameshwaram": the same letters but for an h or a doubled one.
  for (let size = Math.min(3, tokens.length); size > 0; size -= 1) {
    for (let start = 0; start + size <= tokens.length; start += 1) {
      const key = tokens.slice(start, start + size).join(' ');
      if (!isLatin(key) || key.length < 6 || NOT_A_TOWN.has(key)) continue;
      const entries = folded.get(foldName(key));
      if (!entries || !cuedAt(start, start + size)) continue;
      return { key, spoken: written.slice(start, start + size).join(' '), entries };
    }
  }
  return null;
}

const sameDistrict = (region: Region, district: string): boolean =>
  district !== '' &&
  [region.name, ...region.names].some(
    (name) => foldName(name.replace(DISTRICT_WORD, '')) === foldName(district),
  );

/**
 * The longest name, unless another says which one is meant: in "Kovalam,
 * Kerala" and "Kovalam in Tamil Nadu" the state chooses among the Kovalams and
 * is not itself what is asked about.
 */
function settleByRegion(hits: readonly Span[], tokens: readonly string[]): Hit {
  const [longestHit] = [...hits].sort((a, b) => b.key.length - a.key.length) as [Span];
  for (const place of hits) {
    const places = place.entries.filter((entry): entry is PlaceEntry => 'place' in entry);
    if (places.length === 0) continue;
    // "Gollapalem, Krishna, Andhra Pradesh": there is one in the next district too.
    const after = tokens.slice(place.end, place.end + 6).join(' ');
    const there = places.filter(
      ({ place: { district } }) => district !== '' && after.startsWith(normaliseName(district)),
    );
    if (there.length > 0) return { ...place, entries: there };
    for (const other of hits) {
      if (other.start < place.end) continue;
      const between = other.start - place.end;
      const regions = other.entries.flatMap((entry) => ('region' in entry ? [entry.region] : []));
      const inside = places.filter(({ place: { state, district } }) =>
        regions.some(
          (region) =>
            region.state === state && (region.kind === 'state' || sameDistrict(region, district)),
        ),
      );
      if (between <= 3 && inside.length > 0) return { ...place, entries: inside };
    }
  }
  return longestHit;
}

const toPoint = pointOf;

const withState = (place: GazetteerPlace): string => `${place.name}, ${place.state}`;

/** "Kovalam, Chengalpattu, Tamil Nadu": tapped, it is read back as that one. */
function optionsFor(name: string, places: readonly GazetteerPlace[]): string[] {
  const different: GazetteerPlace[] = [];
  for (const place of places) {
    const known = different.some(
      (other) =>
        (other.state === place.state && other.district === place.district) ||
        haversineKm(toPoint(other), toPoint(place)) <= SAME_WATER_KM,
    );
    if (!known) different.push(place);
  }
  const label = name.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
  return different
    .slice(0, MAX_OPTIONS)
    .map((place) => [label, place.district, place.state].filter(Boolean).join(', '));
}

function regionOptions(region: Region): string[] {
  return gazetteer()
    .places.filter(
      (place) =>
        place.state === region.state &&
        (place.coastKm ?? 0) <= 8 &&
        place.population > 0 &&
        (region.kind === 'state' || sameDistrict(region, place.district)),
    )
    .sort((a, b) => b.population - a.population)
    .slice(0, MAX_OPTIONS)
    .map((place) => place.name);
}

/**
 * How likely a place is the one meant. A harbour or a port is known far beyond
 * its size, and a village whose size nobody recorded is still a village.
 */
const weight = (place: GazetteerPlace): number =>
  Math.max(place.population, /port|harbour|landing/.test(place.category) ? 5_000 : 400);

function readHit(hit: Hit): PlaceReading {
  const region = hit.entries.flatMap((entry) => ('region' in entry ? [entry.region] : []))[0];
  let places = hit.entries
    .flatMap((entry) => ('place' in entry ? [entry] : []))
    // Lakshadweep is listed as an island as well, and is thirty-six of them.
    .filter(({ place }) => !(region?.name === place.state && place.category === 'island'));
  if (places.length === 0 && region) {
    // "रत्नागिरी" is listed for the district only, but names its town as well.
    places = (gazetteer().index.get(normaliseName(region.name)) ?? []).flatMap((entry) =>
      'place' in entry &&
      entry.primary &&
      entry.place.state === region.state &&
      entry.place.category !== 'island'
        ? [entry]
        : [],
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
  // Unless that is a hamlet, and the other a city: Calicut is Kozhikode, not
  // the settlement of the name in the Andamans.
  const heaviest = Math.max(...places.map((entry) => weight(entry.place)));
  const named = places.filter(
    (entry) => entry.primary && weight(entry.place) * MUCH_BIGGER > heaviest,
  );
  const ranked = (named.length > 0 ? named : places)
    .map((entry) => entry.place)
    .sort((a, b) => weight(b) - weight(a));
  const [first, ...others] = ranked as [GazetteerPlace, ...GazetteerPlace[]];
  // But a town far away that people still call this is asked about, never
  // passed over: "Kovalam" is in Kerala and, listed as Covelong, near Chennai.
  const alsoCalled = places.map((entry) => entry.place).filter((place) => !ranked.includes(place));
  const rivals = [...others, ...alsoCalled].filter(
    (other) =>
      weight(other) * 10 > weight(first) &&
      haversineKm(toPoint(first), toPoint(other)) > SAME_WATER_KM,
  );
  if (rivals.length > 0) {
    return {
      kind: 'ambiguous',
      name: hit.spoken,
      options: optionsFor(hit.spoken, [first, ...rivals]),
    };
  }
  // A name in another script is not repeated beside the Latin one.
  const same =
    normaliseName(hit.spoken) === normaliseName(first.name) || !isLatin(normaliseName(hit.spoken));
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

/** "near me", "near here", "near the shore", "near the zone", "near my place", by how they begin. */
const NATIVE_NOT_A_TOWN =
  /^(मेर|हमार|तुम|आपक|आपल|अपन|यह[ाँी]|वह|किनार|तट|समुद्र|बंदर|माझ्य|आमच्य|इथ|क्षेत्र|ज़ोन|जोन|झोन|मछली|मास|আমা|আপনা|তোমা|এখান|সমুদ্র|উপকূল|বন্দর|অঞ্চল|জোন|মাছ|எங்க|உங்க|நம்ம|எனக்கு|என்ன|இங்கே|கரை|கடல்|கடற்கரை|துறைமுக|மண்டல|மீன்|నాకు|మీకు|మనకు|ఇక్కడ|తీర|సముద్ర|ఓడరేవు|జోన్|చేపల|എന്റെ|ഞങ്ങ|നിങ്ങ|നമ്മ|ഇവിടെ|തീര|കടൽ|കടലി|തുറമുഖ|മേഖല|മീൻ|ನನ್|ನಮ್|ನಿಮ್|ಇಲ್ಲಿ|ತೀರ|ಕರಾವಳಿ|ಸಮುದ್ರ|ಬಂದರ|ವಲಯ|ಮೀನು|માર|અમાર|તમાર|આપણ|અહીં|કિનાર|દરિય|બંદર|ઝોન|માછ|ମୋର|ଆମ|ଆପଣ|ତୁମ|ଏଠ|କୂଳ|ସମୁଦ୍ର|ବନ୍ଦର|ମାଛ|पानी|पाण्य|जलस|सीमा|सीमे|सरहद|জলস|সীমা|எல்லை|నీటి|జలా|సరిహద్ద|അതിർത്തി|ಗಡಿ|ನೀರ|પાણી|સીમા|સરહદ|ସୀମା|ପାଣି|ଜଳସ|जगह|स्थान|इलाक|ठिकान|ठिकाण|जागे|जागा|परिसर|জায়গা|জায়গা|স্থান|এলাকা|இடத்|இடம்|பகுதி|స్థల|ప్రదేశ|ప్రాంత|చోట|സ്ഥല|സ്ഥാന|പ്രദേശ|ഭാഗ|ಸ್ಥಳ|ಜಾಗ|ಪ್ರದೇಶ|જગ્યા|સ્થળ|સ્થાન|વિસ્તાર|ସ୍ଥାନ|ଜାଗା|ଅଞ୍ଚଳ)/;
/** "Most", as in "the nearest zone", and short pronouns: whole words only. */
const NATIVE_SMALL_WORDS = new Set(
  (
    'सबसे सर्वात सगळ्यात बहुत खूप कितना সবচেয়ে সব খুব என் மிக மிகவும் அதிக அதி చాలా అతి അതി എന്‍ എന് ഏറ്റവും വളരെ ' +
    'ಅತಿ ಅತ್ಯಂತ ತುಂಬಾ ಬಹಳ સૌથી બહુ ખૂબ ସବୁଠାରୁ ସବୁଠୁ ସବୁଠା ସବୁଠ ବହୁତ'
  ).split(' '),
);
/**
 * "Today", "now", "tomorrow morning" and "where", which stand before "the nearest
 * zone" and were asked about as towns ("I couldn't find Today"). Whole words, some
 * as they are left once the ending of a place name has been taken off.
 */
const NATIVE_WHEN_WORDS = new Set(
  (
    'आजकल अभी परसों सुबह दोपहर कहाँ कहां आत्ता उद्या परवा सकाळी दुपारी संध्याकाळी रात्री कुठे ' +
    'আজকে আজক এখন আগামীকাল কালকে কালক পরশু সকালে দুপুরে বিকেলে সন্ধ্যায় সন্ধ্যায় রাতে কোথায় কোথায় ' +
    'இன்று இன்னைக்கு இன்னை இன்றைக்கு இன்றை இப்போது இப்ப நாளை நாளைக்கு காலை காலையில் மதியம் மாலை மாலையில் இரவு எங்கே ' +
    'ఈరోజు నేడు ఇవాళ ఇప్పుడు రేపు ఎల్లుండి ఉదయం మధ్యాహ్నం సాయంత్రం రాత్రి ఎక్కడ ' +
    'ഇന്ന് ഇന് ഇപ്പോൾ നാളെ മറ്റന്നാൾ രാവിലെ ഉച്ചയ്ക്ക് വൈകുന്നേരം രാത്രി എവിടെ ' +
    'ಇಂದು ಇಂದ ಇಂದಿನ ಇವತ್ತು ಇವತ್ತ ಇವತ್ತಿನ ನಾಳೆ ನಾಳೆಯ ನಾಡಿದ್ದು ಬೆಳಿಗ್ಗೆ ಬೆಳಗ್ಗೆ ಮಧ್ಯಾಹ್ನ ಸಂಜೆ ರಾತ್ರಿ ಎಲ್ಲಿ ' +
    'આજે અત્યારે હમણાં કાલે પરમદિવસે સવારે બપોરે સાંજે રાત્રે ક્યાં ' +
    'ଆଜି ଏବେ ବର୍ତ୍ତମାନ କାଲି ପଅରଦିନ ସକାଳେ ଦିନରେ ସନ୍ଧ୍ୟାରେ ରାତିରେ କେଉଁଠି'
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

const LATIN_NEAR_AFTER =
  /(?:^|\s)(\p{Lu}[\p{L}'-]+)\s+(?:ke (?:paas|pass|pas|aaspaas|kareeb)|hatra|hattira|pakkathula|pakkathil|pakkam|daggara|javal|jawal|chya javal|kache|ni pase)(?=\s|[?.!,]|$)/u;
/** "Samudra ke paas", "Mere paas": near the sea, near me. */
const NOT_NAMED_BEFORE_NEAR =
  /^(samudra?|samundar|sagar|darya|dariya|kinar[ae]|bandar(gah)?|harbou?r|port|boat|border|boundary|seema|kadal|kadalora|samudram|sea|shore|beach|coast|naav|nav|mere|hamare|mera|uske|iske|enna|nanna|namma|naa|maa|ente|en|amar|zone)$/i;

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
  // "Xyzpur ke paas", "Xyzpur hatra": the word for "near" comes after the name.
  const before = LATIN_NEAR_AFTER.exec(text)?.[1];
  if (before && before.length >= 3 && !NOT_NAMED_BEFORE_NEAR.test(before)) return before;
  for (const pattern of NATIVE_NEAR) {
    const found = pattern.exec(text)?.[1];
    if (
      found &&
      [...found].length >= 3 &&
      !NATIVE_SMALL_WORDS.has(found) &&
      !NATIVE_WHEN_WORDS.has(found) &&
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

/**
 * How a name sounds, roughly: its consonants in order, and where the vowels stand. For one
 * heard wrongly, "Malpay" or "Vera wall": a speech recogniser writes the words it knows.
 */
const soundOf = (key: string): string =>
  foldName(key)
    .replace(/ /g, '')
    .replace(/(.)\1+/g, '$1')
    .replace(/[aeiou]+y?(?![aeiou])|y$|[aeiou]+/g, '*')
    .replace(/\*+/g, '*');
/** Fewer consonants than this sound like too many places to be worth asking about. */
const MIN_CONSONANTS = 3;

/** The sound to compare by, without a last vowel; null when it is too short to say much. */
function soundKey(key: string): string | null {
  const sound = soundOf(key).replace(/\*$/, '');
  return sound.replace(/\*/g, '').length >= MIN_CONSONANTS ? sound : null;
}

let bySound: Map<string, Set<GazetteerPlace>> | null = null;

function placesSoundingLike(key: string): GazetteerPlace[] {
  if (!bySound) {
    bySound = new Map();
    for (const place of gazetteer().places) {
      for (const name of place.names.map(normaliseName).filter(isLatin)) {
        const sound = soundKey(name);
        if (sound) bySound.set(sound, (bySound.get(sound) ?? new Set()).add(place));
      }
    }
  }
  return [...(bySound.get(soundKey(key) ?? '') ?? [])];
}

/** Places spelled nearly the same or, when there are none, that sound the same. */
function placesLike(name: string): GazetteerPlace[] {
  const key = normaliseName(name);
  if (!isLatin(key) || key.length < 5) return [];
  const spelled = placesSpelledLike(key);
  return (spelled.length > 0 ? spelled : placesSoundingLike(key).sort(moreLikelyFirst)).slice(0, 3);
}

/** "Malpe Fishing Harbour" is spoken of, and misheard, as "Malpe". */
const HARBOUR_WORDS = /\s+(fishing harbou?r|harbou?r)\b.*$/i;

/** The app's own fishing harbours that are spelled or sound nearly like this. */
function harboursLike(name: string, features: readonly CoastalFeature[]): string[] {
  const key = normaliseName(name);
  if (!isLatin(key) || key.length < 5) return [];
  const sound = soundKey(key);
  return features
    .filter(({ properties }) => {
      if (properties.kind !== 'fishing_harbour') return false;
      const own = normaliseName(properties.name.replace(HARBOUR_WORDS, ''));
      return editDistance(key, own, 1) <= 1 || (sound !== null && sound === soundKey(own));
    })
    .slice(0, 3)
    .map(({ properties }) => properties.name);
}

/** The word after "from" or "at", as a recogniser writes a name it does not know. */
const SMALL_NAME = /\b(?:near|off|around|at|in|from|for|towards|to)\s+([a-z][a-z'-]{4,})\b/g;

/**
 * What was perhaps meant by a name nobody knows, offered as a question and never taken as
 * the answer. The app's own fishing harbours come first when a harbour was spoken of.
 */
function similarPlaces(
  name: string,
  features: readonly CoastalFeature[],
  saysHarbour: boolean,
): string[] {
  const towns = placesLike(name);
  const harbours = harboursLike(name, features);
  if (harbours.length > 0 && (saysHarbour || towns.length === 0)) return harbours;
  // Three Gopalpurs are told apart by where they are.
  const names = towns.map((place) =>
    towns.filter((other) => other.name === place.name).length > 1
      ? [place.name, place.district, place.state].filter(Boolean).join(', ')
      : place.name,
  );
  return [...new Set(names)];
}

/** A harbour or landing place first, then the larger town. */
const moreLikelyFirst = (a: GazetteerPlace, b: GazetteerPlace): number =>
  Number(/harbour|landing|port/.test(b.category)) -
    Number(/harbour|landing|port/.test(a.category)) || b.population - a.population;

function placesSpelledLike(key: string): GazetteerPlace[] {
  const limit = key.length >= 8 ? 2 : 1;
  const found = new Map<string, { place: GazetteerPlace; distance: number }>();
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
    .map(({ place }) => place);
}

/** The state a reply names, in any of its spellings: "ಕೇರಳ", "Kerala". */
export function stateNamed(text: string): string | null {
  const region = findName(text)?.entries.find((entry) => 'region' in entry);
  return region && 'region' in region ? region.region.state : null;
}

/** "Mangaluru port", as opposed to Mangaluru. */
const SAYS_PORT =
  /\b(port|harbou?r|docks?|jetty|landing|bandar|bunder)\b|बंदर|बन्दर|জেটি|বন্দর|துறைமுக|ఓడరేవు|രേവ|തുറമുഖ|ಬಂದರ|બંદર|ବନ୍ଦର/i;

/** "X, district, state": what comes after the name says where X is. */
function saidAsPartOf(text: string, name: string, area: string): boolean {
  const at = text.indexOf(`${name},`);
  return (
    at >= 0 &&
    normaliseName(text.slice(at + name.length)).includes(normaliseName(area)) &&
    !normaliseName(name).includes(normaliseName(area))
  );
}

/** One place of the registry, for a line of the search list that was tapped. */
export function placeById(id: string): Extract<PlaceReading, { kind: 'place' }> | null {
  const place = locationRegistry().places.find((entry) => entry.id === id);
  return place
    ? {
        kind: 'place',
        label: withState(place),
        state: place.state,
        point: toPoint(place),
        matchedOn: place.name,
      }
    : null;
}

/** Read as a town, and the harbour matched for its name is the one beside it. */
const isTown = (town: Extract<PlaceReading, { kind: 'place' }>, harbour: GeoPoint): boolean =>
  haversineKm(town.point, harbour) <= SAME_WATER_KM;

// --- Reading a question -------------------------------------------------------

/** A town with no coast, or a question when several of the name are far apart. */
function readInland({ spoken, towns }: InlandHit): PlaceReading {
  const [town] = towns as [InlandHit['towns'][number]];
  return towns.length === 1
    ? { kind: 'inland', name: spoken, point: town.point, options: [] }
    : { kind: 'ambiguous', name: spoken, options: towns.slice(0, MAX_OPTIONS).map(inlandLabel) };
}

/**
 * Whether the inland town of the text is meant rather than what the coastal list
 * found: a state said after the town ("Aurangabad, Maharashtra") only says where it
 * is, and "Rampur" is asked about when a city and a hamlet on the shore share it.
 */
function inlandOver(text: string, hit: Hit | null): PlaceReading | null {
  const inland = findInlandTown(text);
  if (!inland) return null;
  if (!hit) return readInland(inland);
  const coastal = hit.entries.flatMap((entry) => ('place' in entry ? [entry.place] : []));
  if (hit.key !== inland.key) {
    // "Sawai Madhopur" is not the village of Madhopur.
    const longer = ` ${inland.key} `.includes(` ${hit.key} `);
    return longer || coastal.length === 0 ? readInland(inland) : null;
  }
  if (coastal.length === 0) {
    // Ahmedabad is a district as well, with next to no coast to choose from, and
    // Mysore the old name of a state. Of Nellore the district's coast is offered.
    const regions = hit.entries.flatMap((entry) => ('region' in entry ? [entry.region] : []));
    const coastMeant = regions.some(
      (region) =>
        regionOptions(region).length > 1 &&
        (region.kind !== 'state' || normaliseName(region.name) === hit.key),
    );
    return coastMeant ? null : readInland(inland);
  }
  const said = ` ${normaliseName(text)} `;
  const saysState = (state: string): boolean => said.includes(` ${normaliseName(state)} `);
  if (coastal.some(({ state }) => saysState(state))) return null;
  if (inland.towns.some(({ state }) => saysState(state))) return readInland(inland);
  const heaviest = Math.max(...coastal.map(weight));
  // "Waves near Betul" is about the beach in Goa. Only a great city, Patna say, is
  // still asked about there; a name alone, or the way to a harbour, may be either.
  const aboutTheSea = /\b(near|off)\b/i.test(text) && !SAYS_PORT.test(text);
  const times = aboutTheSea ? 1_000 : 10;
  const larger = inland.towns.filter(({ population }) => population > heaviest * times);
  return larger.length === 0
    ? null
    : {
        kind: 'ambiguous',
        name: hit.spoken,
        options: [...larger.map(inlandLabel), ...optionsFor(hit.spoken, coastal)].slice(
          0,
          MAX_OPTIONS,
        ),
      };
}

/** The town of a text, for "the nearest harbour to Nellore": the town, not its coast. */
export function readInlandTown(text: string): PlaceReading | null {
  const inland = findInlandTown(text);
  return inland && readInland(inland);
}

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
  const hit = findName(text);
  // The harbour list knows few names in other scripts. The registry says which
  // town is meant, and the town's own name finds its harbour.
  const meant = hit && !isLatin(normaliseName(hit.spoken)) ? readHit(hit) : null;
  const harbour =
    matchPlaceInText(text, features) ??
    (meant?.kind === 'place'
      ? matchPlaceInText(meant.label.replace(/, [^,]+$/, ''), features)
      : null);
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
    // "Vellappallam, Nagapattinam" is a village of that district, not the town.
    if (
      !other &&
      !(town?.kind === 'place' && hit && saidAsPartOf(text, hit.spoken, harbour.matchedOn))
    ) {
      const { name, state } = harbour.feature.properties;
      if (town?.kind === 'place' && !SAYS_PORT.test(text) && isTown(town, point)) {
        // "Mangalore" is the city. The sea is read at its port, which is on it.
        return { ...town, point, matchedOn: town.matchedOn };
      }
      return {
        kind: 'place',
        label: `${name}, ${state}`,
        state,
        point,
        matchedOn: harbour.matchedOn,
      };
    }
  }
  const inland = inlandOver(text, hit);
  if (inland) return inland;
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
    return {
      kind: 'unknown',
      name: hint,
      options: similarPlaces(hint, features, SAYS_PORT.test(text)),
    };
  }
  const name = mentionedPlace(text);
  if (!name) {
    // "From malpay today": in small letters a word is a name only where a harbour sounds
    // like it. Of any other nothing is said, because it may be any word at all.
    for (const [, word = ''] of text.matchAll(SMALL_NAME)) {
      const options = NOT_A_TOWN.has(word) ? [] : harboursLike(word, features);
      if (options.length > 0) return { kind: 'unknown', name: word, options };
    }
    return null;
  }
  // "Vera wall", "Kasi medu": one name heard as two words.
  const next = /^\s+([\p{L}\p{M}]+)/u.exec(text.slice(text.indexOf(name) + name.length))?.[1];
  const joined = next && !NOT_A_TOWN.has(next.toLowerCase()) ? `${name} ${next}` : null;
  const like = (said: string): string[] => similarPlaces(said, features, SAYS_PORT.test(text));
  const together = joined ? like(joined) : [];
  return joined && together.length > 0
    ? { kind: 'unknown', name: joined, options: together }
    : { kind: 'unknown', name, options: like(name) };
}

export async function readPlaceInText(
  text: string,
  hint: string | null = null,
): Promise<PlaceReading | null> {
  return readPlace(text, await listFeatures({ limit: 500 }), hint);
}

// --- Searching for a place -------------------------------------------------------

const MAX_MATCHES = 8;
/** Two rows of a list this near each other, with one name, are one place. */
const SAME_ROW_KM = 5;
/** A harbour further off than this is no help to somebody from that village. */
const NEAR_HARBOUR_KM = 100;

/** What a fisherman most likely looks for, when the names fit equally well. */
const LOOKED_FOR: Readonly<Record<LocationCategory, number>> = {
  fishing_harbour: 6,
  fish_landing_centre: 6,
  coastal_fishing_village: 5,
  coastal_town: 5,
  coastal_village: 4,
  island: 4,
  commercial_port: 3,
  beach: 2,
  creek: 2,
  estuary: 2,
  coastal_district: 1,
  maritime_region: 1,
};
const HARBOUR_CATEGORY: Readonly<Record<CoastalFeature['properties']['kind'], LocationCategory>> = {
  fishing_harbour: 'fishing_harbour',
  landing_centre: 'fish_landing_centre',
  major_port: 'commercial_port',
};

interface Written {
  name: string;
  key: string;
  words: string[];
  fold: string;
}
const written = (name: string): Written => {
  const key = normaliseName(name);
  return { name, key, words: key.split(' '), fold: foldName(name) };
};

/** Every name ready to compare. Working them out for each letter typed took half a second. */
/** Two records of a harbour this near each other are the same one. */
const SAME_HARBOUR_KM = 10;

let prepared: Array<{ place: GazetteerPlace; names: Written[]; area: string }> | null = null;
const searchable = (): NonNullable<typeof prepared> =>
  (prepared ??= locationRegistry().places.map((place) => ({
    place,
    names: [...new Set([place.name, ...place.names])].map(written),
    area: normaliseName(place.district),
  })));

/** Reads the registry in before anybody waits for it: about half a second, once. */
export function warmPlaces(): void {
  gazetteer();
  searchable();
}

/** How well a name fits what was typed, best first; 0 is not at all. */
function fit(typed: string, folded: string, { key, words, fold }: Written): number {
  if (key === typed) return 6;
  if (key.startsWith(typed)) return 5;
  if (fold === folded) return 4;
  if (words.some((word) => word.startsWith(typed))) return 3;
  return folded.length >= 4 && fold.startsWith(folded) ? 2 : 0;
}

/** The registry's word on a harbour of the app's own list. */
function knownHarbour(
  name: string,
  state: string,
  point: GeoPoint,
): { district: string | null; verification: LocationVerification } {
  const key = portKey(name);
  let district: string | null = null;
  let nearest = 10;
  let checked = false;
  for (const place of locationRegistry().places) {
    if (Math.abs(place.lat - point.latitude) > 0.1 || place.state !== state) continue;
    const km = haversineKm(point, toPoint(place));
    if (km > 10) continue;
    if (/port|harbour|landing/.test(place.category) && portKey(place.name) === key) checked = true;
    if (/^coastal_/.test(place.category) && place.district && km < nearest) {
      nearest = km;
      district = place.district;
    }
  }
  return { district, verification: checked ? 'cross_checked' : 'single_source' };
}

/**
 * Places by the beginning of a name, for the search box. Harbours of the app's
 * own list come with their id, so a trip can start there; any other place says
 * which of them is nearest, apart from itself. Distances are straight lines.
 */
export function searchPlaces(
  query: string,
  harbours: readonly CoastalFeature[],
  near: GeoPoint | null = null,
): PlaceSearchResult {
  const typed = normaliseName(query);
  if (typed.length < 2) return { query, matches: [], similar: false };
  const folded = foldName(query);
  const listed = harbours.map(({ geometry, properties }) => ({
    written: written(properties.name),
    id: properties.id,
    name: properties.name,
    state: properties.state,
    category: HARBOUR_CATEGORY[properties.kind],
    point: { latitude: geometry.coordinates[1], longitude: geometry.coordinates[0] },
  }));
  interface Found {
    match: PlaceMatch;
    score: number;
    size: number;
  }
  const found: Found[] = [];
  const kmFrom = (point: GeoPoint): number | null => (near ? haversineKm(near, point) : null);

  // "Kollam, Kerala": the last part may be the state or the district.
  const [first = '', ...rest] = query.split(',').map((part) => part.trim());
  const within = rest.length > 0 ? foldName(rest.join(' ')) : null;
  const named = within && normaliseName(first).length >= 2 ? normaliseName(first) : typed;
  const namedFold = within ? foldName(first) : folded;
  const inside = (state: string, district: string | null): boolean =>
    within === null ||
    within
      .split(' ')
      .every((word) => `${foldName(state)} ${foldName(district ?? '')}`.includes(word));

  // The harbour list keeps the official names; people type the town's.
  const other = matchPlaceInText(first || query, harbours);
  for (const harbour of listed) {
    const score = Math.max(
      fit(named, namedFold, harbour.written),
      other && !other.stateOnly && other.feature.properties.id === harbour.id ? 5 : 0,
    );
    if (score === 0) continue;
    // Where a fishing trip can start comes before the town it is in, and the
    // commercial port after.
    const rank = score >= 5 && harbour.category !== 'commercial_port' ? 7 : score;
    const { district, verification } = knownHarbour(harbour.name, harbour.state, harbour.point);
    if (!inside(harbour.state, district)) continue;
    found.push({
      score: rank,
      size: 50_000,
      match: {
        id: `harbour:${harbour.id}`,
        name: harbour.name,
        matchedName: null,
        district,
        state: harbour.state,
        category: harbour.category,
        point: harbour.point,
        verification,
        straightKm: kmFrom(harbour.point),
        harbourId: harbour.id,
        nearestHarbour: null,
      },
    });
  }

  const wantedArea = normaliseName(query.replace(DISTRICT_WORD, ''));
  // "Cochin Port" of the list and "Kochi", the port, of another are one harbour.
  const isListed = (place: GazetteerPlace): boolean => {
    if (!/port|harbour|landing/.test(place.category)) return false;
    const named = matchPlaceInText(place.name, harbours);
    return listed.some(
      (harbour) =>
        (portKey(harbour.name) === portKey(place.name) ||
          (named && !named.stateOnly && named.feature.properties.id === harbour.id)) &&
        haversineKm(harbour.point, toPoint(place)) <= SAME_HARBOUR_KM,
    );
  };

  for (const { place, names, area } of searchable()) {
    let score = 0;
    let by = place.name;
    for (const name of names) {
      const value = fit(named, namedFold, name);
      if (value > score) {
        score = value;
        by = name.name;
      }
    }
    // "Ratnagiri district", or just the district: what lies in it.
    if (score === 0 && within === null && typed.length >= 4 && area === wantedArea) score = 1;
    if (score === 0 || !inside(place.state, place.district) || isListed(place)) continue;
    const point = toPoint(place);
    found.push({
      score,
      size: weight(place),
      match: {
        id: place.id,
        name: place.name,
        matchedName: normaliseName(by) === normaliseName(place.name) ? null : by,
        district: place.district || null,
        state: place.state,
        category: place.category,
        point,
        verification: place.verification,
        straightKm: kmFrom(point),
        harbourId: null,
        nearestHarbour: null,
      },
    });
  }

  let similar = false;
  if (found.length === 0) {
    similar = true;
    const names = new Set(placesLike(query).map((place) => place.name));
    for (const place of locationRegistry().places) {
      if (!names.has(place.name)) continue;
      const point = toPoint(place);
      found.push({
        score: 1,
        size: weight(place),
        match: {
          id: place.id,
          name: place.name,
          matchedName: null,
          district: place.district || null,
          state: place.state,
          category: place.category,
          point,
          verification: place.verification,
          straightKm: kmFrom(point),
          harbourId: null,
          nearestHarbour: null,
        },
      });
    }
  }

  const rank = ({ score, size, match }: Found): number =>
    score * 100 + LOOKED_FOR[match.category] * 4 + Math.log10(size) * 5;
  found.sort((a, b) => rank(b) - rank(a) || (a.match.straightKm ?? 0) - (b.match.straightKm ?? 0));
  const rows: PlaceMatch[] = [];
  for (const { match } of found) {
    if (rows.length === MAX_MATCHES) break;
    const kind = /port|harbour|landing/.test(match.category);
    const twice = rows.some(
      (row) =>
        /port|harbour|landing/.test(row.category) === kind &&
        haversineKm(row.point, match.point) <= SAME_ROW_KM &&
        (kind
          ? portKey(row.name) === portKey(match.name)
          : foldName(row.name.replace(/\s+islands?$/i, '')) ===
            foldName(match.name.replace(/\s+islands?$/i, ''))),
    );
    if (!twice) rows.push(match);
  }
  for (const row of rows) {
    if (row.harbourId !== null) continue;
    const nearest = listed
      // A commercial port may not let a fishing boat in.
      .filter((harbour) => harbour.category !== 'commercial_port')
      .map((harbour) => ({ harbour, km: haversineKm(harbour.point, row.point) }))
      .sort((a, b) => a.km - b.km)[0];
    if (nearest && nearest.km <= NEAR_HARBOUR_KM) {
      row.nearestHarbour = {
        id: nearest.harbour.id,
        name: nearest.harbour.name,
        straightKm: nearest.km,
      };
    }
  }
  return { query, matches: rows, similar };
}
