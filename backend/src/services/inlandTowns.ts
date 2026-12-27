import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { GeoPoint } from '@saagardrishti/shared';

import { haversineKm } from '../utils/geo';
import { foldName, isLatin, normaliseName } from './placeNames';

/**
 * Towns with no coast, so that somebody who names one can be offered the harbours
 * closest to it. Names, positions and sizes are GeoNames's own; none is typed in.
 * `placeService.ts` asks here only for a name that is not a place on the coast.
 */
export interface InlandTown {
  id: number;
  name: string;
  state: string;
  point: GeoPoint;
  population: number;
}

export interface InlandHit {
  key: string;
  spoken: string;
  /** The one meant or, when several fit equally well, all of them. Largest first. */
  towns: InlandTown[];
}

/** Other spellings, by GeoNames id. They add a name, never a position. */
const SPELLINGS: ReadonlyArray<readonly [id: number, names: string]> = [
  [
    1275004,
    'calcutta कोलकाता कलकत्ता কলকাতা কোলকাতা கொல்கத்தா కోల్‌కతా കൊൽക്കത്ത ಕೋಲ್ಕತ್ತಾ ಕೊಲ್ಕತ್ತಾ કોલકાતા କୋଲକାତା କଲିକତା',
  ], // Kolkata
  [1270396, 'howrah हावड़ा হাওড়া'], // Haora
  [
    1277333,
    'bangalore banglore बेंगलुरु बैंगलोर बंगळुरू বেঙ্গালুরু பெங்களூரு பெங்களூர் బెంగళూరు ബെംഗളൂരു ബാംഗ്ലൂർ ಬೆಂಗಳೂರು બેંગલુરુ ବେଙ୍ଗାଲୁରୁ',
  ], // Bengaluru
  [1269843, 'हैदराबाद হায়দরাবাদ ஹைதராபாத் హైదరాబాద్ ഹൈദരാബാദ് ಹೈದರಾಬಾದ್ હૈદરાબાદ ହାଇଦ୍ରାବାଦ'], // Hyderabad
  [1273294, 'dilli दिल्ली দিল্লি டெல்லி ఢిల్లీ ഡൽഹി ದೆಹಲಿ દિલ્હી ଦିଲ୍ଲୀ'], // Delhi
  [1259229, 'poona पुणे পুনে புனே పూణే പൂനെ ಪುಣೆ પુણે ପୁଣେ'], // Pune
  [1262180, 'नागपुर नागपूर'], // Nagpur
  [1261731, 'nasik नासिक नाशिक'], // Nashik
  [1256436, 'sholapur सोलापुर सोलापूर'], // Solapur
  [1266285, 'कोल्हापुर कोल्हापूर'], // Kolhapur
  [1262321, 'mysuru मैसूर म्हैसूर மைசூர் మైసూరు മൈസൂർ ಮೈಸೂರು'], // Mysore
  [1269920, 'hubballi ಹುಬ್ಬಳ್ಳಿ dharwad dharwar ಧಾರವಾಡ'], // Hubli, one city with Dharwad, which the list lacks
  [1276533, 'belagavi बेळगाव ಬೆಳಗಾವಿ'], // Belgaum
  [1276509, 'ballari ಬಳ್ಳಾರಿ'], // Bellary
  [1254089, 'tumakuru ತುಮಕೂರು'], // Tumkur
  [1256515, 'shivamogga ಶಿವಮೊಗ್ಗ'], // Shimoga
  [1270752, 'kalaburagi ಕಲಬುರಗಿ'], // Gulbarga
  [1273368, 'davanagere ದಾವಣಗೆರೆ'], // Davangere
  [1270239, 'ಹಾಸನ'], // Hassan
  [1264521, 'மதுரை मदुरै'], // Madurai
  [1273865, 'kovai கோயம்புத்தூர் கோவை'], // Coimbatore
  [1254388, 'trichy tiruchi திருச்சி திருச்சிராப்பள்ளி'], // Tiruchirappalli
  [1257629, 'சேலம்'], // Salem
  [1253286, 'வேலூர்'], // Vellore
  [1269934, 'ஓசூர்'], // Hosur
  [1253184, 'bezawada విజయవాడ'], // Vijayawada
  [1254360, 'తిరుపతి திருப்பதி तिरुपति'], // Tirupati
  [1252948, 'వరంగల్'], // Warangal
  [1265491, 'కర్నూలు'], // Kurnool
  [1279233, 'amdavad अहमदाबाद અમદાવાદ'], // Ahmedabad
  [1253573, 'baroda વડોદરા वडोदरा'], // Vadodara
  [1258847, 'રાજકોટ राजकोट'], // Rajkot
  [1271715, 'ગાંધીનગર'], // Gandhinagar
  [1273780, 'କଟକ कटक'], // Cuttack
  [1275817, 'bhubaneshwar ଭୁବନେଶ୍ୱର भुवनेश्वर'], // Bhubaneswar
  [1258315, 'rourkela ରାଉରକେଲା'], // Raurkela
  [1257542, 'ସମ୍ବଲପୁର'], // Sambalpur
  [1278314, 'আসানসোল'], // Asansol
  [1272175, 'দুর্গাপুর'], // Durgapur
  [1256525, 'siliguri শিলিগুড়ি'], // Siliguri
  [1269515, 'जयपुर'], // Jaipur
  [1264733, 'लखनऊ'], // Lucknow
  [1267995, 'cawnpore कानपुर'], // Kanpur
  [1253405, 'banaras benares वाराणसी बनारस'], // Varanasi
  [1278994, 'prayagraj प्रयागराज इलाहाबाद'], // Allahabad
  [1260086, 'पटना'], // Patna
  [1258526, 'रांची राँची'], // Ranchi
  [1275841, 'भोपाल'], // Bhopal
  [1269743, 'इंदौर इन्दौर'], // Indore
  [1258980, 'रायपुर'], // Raipur
  [1279259, 'आगरा'], // Agra
  [1270642, 'gurugram गुरुग्राम गुड़गांव'], // Gurgaon
  [1272979, 'धनबाद'], // Dhanbad
  [1264728, 'लुधियाना'], // Ludhiana
  [1278710, 'अमृतसर'], // Amritsar
  [1274746, 'चंडीगढ़'], // Chandigarh
  [1271476, 'gauhati गुवाहाटी গুয়াহাটি'], // Guwahati
  [1273313, 'dehradun देहरादून'], // Dehra Dun
];

/** Words of a question that are also the names of towns. */
const ORDINARY = new Set(
  (
    'sagar anand nagar along hills khed bandar mandi moth safe near sea wave waves wind rain tide fish boat zone zones ' +
    'harbour harbor port route today tomorrow morning evening night here there where when what which this that home'
  ).split(' '),
);
/** Towns this size are recognised anywhere in a sentence, others after "near" and the like. */
const WELL_KNOWN = 100_000;
const CUE = /^(near|around|at|in|from|to|of|off|for|by|nearby)$/;
const AFTER_CUE =
  /^(ke|se|mein|me|hatra|hattira|daggara|pakkathula|pakkam|javal|jawal|kache|ni|la|lo|le|il)$/;
/** One town of a name must be this many times larger to be the one meant. */
const MUCH_LARGER = 10;
const SAME_TOWN_KM = 20;
/** How much longer than the name a word may be: its case ending. */
const ENDING_ROOM = 8;

interface Index {
  names: Map<string, InlandTown[]>;
  folded: Map<string, InlandTown[]>;
  native: Array<{ stem: string; key: string }>;
}
let loaded: Index | null = null;

function index(): Index {
  if (loaded) return loaded;
  const file = resolve(__dirname, '../../seeds/data/inland_towns.json');
  const { towns } = JSON.parse(readFileSync(file, 'utf8')) as {
    towns: Array<[number, string, string, number, number, number]>;
  };
  const names = new Map<string, InlandTown[]>();
  const folded = new Map<string, InlandTown[]>();
  const add = (map: Map<string, InlandTown[]>, key: string, town: InlandTown): void => {
    const there = map.get(key) ?? [];
    if (!there.includes(town)) map.set(key, [...there, town]);
  };
  const name = (said: string, town: InlandTown): void => {
    const key = normaliseName(said);
    if (key.length < 3 || ORDINARY.has(key)) return;
    add(names, key, town);
    if (isLatin(key) && key.length >= 6) add(folded, foldName(key), town);
  };
  const byId = new Map<number, InlandTown>();
  for (const [id, title, state, latitude, longitude, population] of towns) {
    const town = { id, name: title, state, point: { latitude, longitude }, population };
    byId.set(id, town);
    name(title, town);
  }
  for (const [id, spellings] of SPELLINGS) {
    const town = byId.get(id);
    if (town) for (const spelling of spellings.split(' ')) name(spelling, town);
  }
  const native = [...names.keys()]
    .filter((key) => !isLatin(key))
    .map((key) => ({ key, stem: key.replace(/ம்$/u, '').replace(/[\p{Mn}\p{Mc}]+$/u, '') }))
    .sort((a, b) => b.stem.length - a.stem.length);
  loaded = { names, folded, native };
  return loaded;
}

/** The one meant by its state or its size; several when neither tells. */
function settle(towns: readonly InlandTown[], text: string): InlandTown[] {
  const said = ` ${normaliseName(text)} `;
  const there = towns.filter(({ state }) => said.includes(` ${normaliseName(state)} `));
  const sorted = [...(there.length > 0 ? there : towns)].sort(
    (a, b) => b.population - a.population,
  );
  const [first] = sorted as [InlandTown];
  const states = new Set<string>();
  return sorted.filter((town) => {
    const rival =
      town === first ||
      (town.population * MUCH_LARGER > first.population &&
        haversineKm(town.point, first.point) > SAME_TOWN_KM);
    // Two of a name in one state cannot be told apart by a label: the larger one.
    if (!rival || states.has(town.state)) return false;
    states.add(town.state);
    return true;
  });
}

/** The inland town a sentence names, or null. */
export function findInlandTown(text: string): InlandHit | null {
  const { names, folded, native } = index();
  const tokens = normaliseName(text).split(' ').filter(Boolean);
  const hit = (key: string, spoken: string, towns: readonly InlandTown[]): InlandHit => ({
    key,
    spoken,
    towns: settle(towns, text),
  });
  /** As it was written: "Kolkata", not "kolkata". */
  const written = (key: string): string =>
    key.replace(/(?<![\p{L}\p{M}])\p{Ll}/gu, (letter) => letter.toUpperCase());

  for (let size = Math.min(3, tokens.length); size > 0; size -= 1) {
    for (let start = 0; start + size <= tokens.length; start += 1) {
      const end = start + size;
      const key = tokens.slice(start, end).join(' ');
      if (ORDINARY.has(key)) continue;
      const towns = names.get(key) ?? (key.length >= 6 ? folded.get(foldName(key)) : undefined);
      if (!towns) continue;
      const rest = tokens.slice(end).join(' ');
      const alone =
        start === 0 && (rest === '' || towns.some((t) => rest === normaliseName(t.state)));
      const cued =
        key.length >= 4 && (CUE.test(tokens[start - 1] ?? '') || AFTER_CUE.test(tokens[end] ?? ''));
      const known = key.length >= 5 && towns.some((town) => town.population >= WELL_KNOWN);
      if (alone || cued || known || !isLatin(key)) return hit(key, written(key), towns);
    }
  }
  for (const token of tokens) {
    if (isLatin(token)) continue;
    const match = native.find(
      ({ stem }) =>
        stem.length >= 3 && token.startsWith(stem) && token.length <= stem.length + ENDING_ROOM,
    );
    if (match) return hit(match.key, match.key, names.get(match.key) ?? []);
  }
  return null;
}

/** "Aurangabad, Bihar": tapped, it is read back as that one. */
export const inlandLabel = (town: InlandTown): string => `${town.name}, ${town.state}`;
