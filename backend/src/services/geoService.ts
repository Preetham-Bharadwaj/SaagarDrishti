import type {
  BoundingBox,
  CoastalFeature,
  CoastalFeatureKind,
  GeoPoint,
} from '@saagardrishti/shared';

import { referenceQuery } from '../db/referenceQuery';

interface FeatureRow {
  id: string;
  name: string;
  state: string;
  kind: CoastalFeatureKind;
  longitude: number;
  latitude: number;
  distance_km: number | null;
}

/** Shared projection so every query returns an identically shaped row. */
const FEATURE_COLUMNS = `
  f.id,
  f.name,
  f.state,
  f.kind,
  ST_X(f.geom::geometry) AS longitude,
  ST_Y(f.geom::geometry) AS latitude
`;

function toFeature(row: FeatureRow): CoastalFeature {
  return {
    type: 'Feature',
    geometry: {
      type: 'Point',
      coordinates: [row.longitude, row.latitude],
    },
    properties: {
      id: row.id,
      name: row.name,
      state: row.state,
      kind: row.kind,
      ...(row.distance_km === null ? {} : { distanceKm: Math.round(row.distance_km * 100) / 100 }),
    },
  };
}

export interface ListFeaturesOptions {
  /** [west, south, east, north]; omit for the whole dataset. */
  bbox?: BoundingBox;
  kind?: CoastalFeatureKind;
  limit: number;
}

export async function listFeatures(options: ListFeaturesOptions): Promise<CoastalFeature[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (options.bbox) {
    const [west, south, east, north] = options.bbox;
    params.push(west, south, east, north);
    conditions.push(
      `ST_Intersects(
         f.geom,
         ST_MakeEnvelope($${params.length - 3}, $${params.length - 2}, $${params.length - 1}, $${params.length}, 4326)::geography
       )`,
    );
  }

  if (options.kind) {
    params.push(options.kind);
    conditions.push(`f.kind = $${params.length}`);
  }

  params.push(options.limit);

  const { rows } = await referenceQuery<FeatureRow>(
    `SELECT ${FEATURE_COLUMNS}, NULL::double precision AS distance_km
       FROM coastal_features f
       ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY f.name
      LIMIT $${params.length}`,
    params,
  );

  return rows.map(toFeature);
}

export interface NearbyFeaturesOptions {
  origin: GeoPoint;
  radiusKm: number;
  kind?: CoastalFeatureKind;
  limit: number;
}

/**
 * Features within `radiusKm` of `origin`, nearest first.
 *
 * ST_DWithin on a geography column uses metres and is index-accelerated by the
 * GiST index; `<->` then orders by true geodesic distance.
 */
export async function findFeaturesNearby(
  options: NearbyFeaturesOptions,
): Promise<CoastalFeature[]> {
  const params: unknown[] = [
    options.origin.longitude,
    options.origin.latitude,
    options.radiusKm * 1000,
  ];

  let kindCondition = '';
  if (options.kind) {
    params.push(options.kind);
    kindCondition = `AND f.kind = $${params.length}`;
  }

  params.push(options.limit);

  const { rows } = await referenceQuery<FeatureRow>(
    `WITH origin AS (
       SELECT ST_SetSRID(ST_MakePoint($1::double precision, $2::double precision), 4326)::geography AS g
     )
     SELECT ${FEATURE_COLUMNS},
            ST_Distance(f.geom, o.g) / 1000.0 AS distance_km
       FROM coastal_features f
       CROSS JOIN origin o
      WHERE ST_DWithin(f.geom, o.g, $3::double precision)
        ${kindCondition}
      ORDER BY f.geom <-> o.g
      LIMIT $${params.length}`,
    params,
  );

  return rows.map(toFeature);
}

/** The single closest reference point, regardless of distance. */
export async function findNearestFeature(origin: GeoPoint): Promise<CoastalFeature | null> {
  const { rows } = await referenceQuery<FeatureRow>(
    `WITH origin AS (
       SELECT ST_SetSRID(ST_MakePoint($1::double precision, $2::double precision), 4326)::geography AS g
     )
     SELECT ${FEATURE_COLUMNS},
            ST_Distance(f.geom, o.g) / 1000.0 AS distance_km
       FROM coastal_features f
       CROSS JOIN origin o
      ORDER BY f.geom <-> o.g
      LIMIT 1`,
    [origin.longitude, origin.latitude],
  );

  const row = rows[0];
  return row ? toFeature(row) : null;
}

/**
 * Resolves a place name the user typed to a harbour in the list.
 *
 * An exact name wins, then the same name matching a question gets, so "Kochi"
 * finds Cochin Port and "Kolkata" does not find whatever happens to contain
 * it. A state names a harbour only when the list has just one there. Returns
 * null rather than a weak guess: the caller says so and asks, instead of
 * sailing someone to a place they did not name.
 */
export async function findFeatureByName(name: string): Promise<CoastalFeature | null> {
  const wanted = name.trim().toLowerCase();
  if (wanted.length < 3) {
    return null;
  }
  const features = await listFeatures({ limit: 500 });
  const exact = features.find((feature) => feature.properties.name.toLowerCase() === wanted);
  if (exact) {
    return exact;
  }
  const match = matchPlaceInText(wanted, features);
  if (!match) {
    return null;
  }
  const sameState = features.filter(
    (feature) => feature.properties.state === match.feature.properties.state,
  );
  return match.stateOnly && sameState.length > 1 ? null : match.feature;
}

/**
 * Native-script spellings of the seeded places, mapped to the Latin spelling
 * the rest of this resolver already understands (either a word in a feature's
 * name, a state name, or a key in PLACE_ALIASES below, which is applied
 * afterwards — so "ಗೋವಾ" needs only to reach "goa").
 *
 * Without this a fisherman asking entirely in their own language got a
 * correct answer in that language but for nowhere in particular, because the
 * gazetteer holds Latin names only. Only spellings worth trusting are listed:
 * a guessed transliteration that resolves to the wrong harbour is worse than
 * asking the user for their position.
 */
const SCRIPT_ALIASES: Readonly<Record<string, string>> = {
  // Gujarat
  गुजरात: 'gujarat',
  ગુજરાત: 'gujarat',
  कांडला: 'kandla',
  કંડલા: 'kandla',
  मुंद्रा: 'mundra',
  મુન્દ્રા: 'mundra',
  वेरावल: 'veraval',
  વેરાવળ: 'veraval',
  पोरबंदर: 'porbandar',
  પોરબંદર: 'porbandar',

  // Maharashtra
  महाराष्ट्र: 'maharashtra',
  मुंबई: 'mumbai',
  મુંબઈ: 'mumbai',
  जवाहरलाल: 'jawaharlal',
  न्हावा: 'jawaharlal',
  ससून: 'sassoon',
  मिरकरवाडा: 'mirkarwada',

  // Goa
  गोवा: 'goa',
  ಗೋವಾ: 'goa',

  // Karnataka
  कर्नाटक: 'karnataka',
  ಕರ್ನಾಟಕ: 'karnataka',
  मंगलोर: 'mangalore',
  मंगलुरु: 'mangalore',
  मंगलौर: 'mangalore',
  मैंगलोर: 'mangalore',
  मैंगलूर: 'mangalore',
  मंगळूर: 'mangalore',
  मंगळुरू: 'mangalore',
  ಮಂಗಳೂರು: 'mangalore',
  मल्पे: 'malpe',
  ಮಲ್ಪೆ: 'malpe',

  // Kerala
  केरल: 'kerala',
  കേരളം: 'kerala',
  कोच्चि: 'kochi',
  കൊച്ചി: 'kochi',
  बेपोर: 'beypore',
  ബേപ്പൂർ: 'beypore',
  // The chillu ർ and the ordinary ര are different characters, so the
  // inflected "ബേപ്പൂരിൽ" needs its own entry.
  ബേപ്പൂര: 'beypore',
  विझिंजम: 'vizhinjam',
  വിഴിഞ്ഞം: 'vizhinjam',
  मुनंबम: 'munambam',
  മുനമ്പം: 'munambam',

  // Tamil Nadu and Puducherry
  तमिलनाडु: 'tamil nadu',
  தமிழ்நாடு: 'tamil nadu',
  चेन्नई: 'chennai',
  சென்னை: 'chennai',
  कासिमेडु: 'kasimedu',
  காசிமேடு: 'kasimedu',
  नागपट्टिनम: 'nagapattinam',
  நாகப்பட்டினம்: 'nagapattinam',
  तूतुकुडी: 'thoothukudi',
  தூத்துக்குடி: 'thoothukudi',
  एन्नोर: 'ennore',
  எண்ணூர்: 'ennore',
  पुडुचेरी: 'puducherry',
  புதுச்சேரி: 'puducherry',
  कराईकल: 'karaikal',
  காரைக்கால்: 'karaikal',

  // Andhra Pradesh
  आंध्र: 'andhra pradesh',
  ఆంధ్రప్రదేశ్: 'andhra pradesh',
  विशाखापत्तनम: 'visakhapatnam',
  విశాఖపట్నం: 'visakhapatnam',
  काकीनाडा: 'kakinada',
  కాకినాడ: 'kakinada',

  // Odisha
  ओडिशा: 'odisha',
  ଓଡ଼ିଶା: 'odisha',
  पारादीप: 'paradip',
  ପାରାଦୀପ: 'paradip',
  पुरी: 'puri',
  ପୁରୀ: 'puri',
  गोपालपुर: 'gopalpur',
  ଗୋପାଳପୁର: 'gopalpur',
  चिलिका: 'chilika',
  ଚିଲିକା: 'chilika',

  // West Bengal
  बंगाल: 'west bengal',
  পশ্চিমবঙ্গ: 'west bengal',
  हल्दिया: 'haldia',
  হলদিয়া: 'haldia',
  दीघा: 'digha',
  দীঘা: 'digha',

  // Andaman and Nicobar
  अंडमान: 'andaman and nicobar',
  ब्लेयर: 'blair',
};

/**
 * Common alternate and historical names for Indian coastal cities, so a
 * question that says "Kochi" still finds "Cochin Port". Keys and values are
 * compared lowercase.
 */
const PLACE_ALIASES: Readonly<Record<string, string>> = {
  kochi: 'cochin',
  ernakulam: 'cochin',
  madras: 'chennai',
  // How the name is often typed.
  manglore: 'mangalore',
  bombay: 'mumbai',
  calcutta: 'kolkata',
  vizag: 'visakhapatnam',
  // The seeded port keeps its older name.
  mangaluru: 'mangalore',
  trivandrum: 'thiruvananthapuram',
  tuticorin: 'v.o. chidambaranar',
  thoothukudi: 'v.o. chidambaranar',
  kandla: 'deendayal',
  goa: 'mormugao',
  haldia: 'syama prasad mookerjee',
  ennore: 'kamarajar',
};

export interface ResolvedPlace {
  feature: CoastalFeature;
  /** The word in the user's question that matched. */
  matchedOn: string;
  /** Only the state was named, so the feature is just one point on its coast. */
  stateOnly: boolean;
}

/**
 * Port-naming words too generic to identify a place on their own — matching
 * against these would make "Port" match nearly every row in the table.
 */
const GENERIC_NAME_WORDS = new Set([
  'port',
  'harbour',
  'harbor',
  'landing',
  'centre',
  'center',
  'fishing',
  'mouth',
  'dock',
  'mohana',
  'new',
  'old',
]);

/**
 * The significant words in a feature's name: punctuation split off, generic
 * port-type words and short tokens dropped. "New Mangalore Port" yields
 * `["mangalore"]`, not `["new"]` — matching only the first word (the previous
 * approach) missed this and every other "New "/"Old "/parenthesised-alias
 * name in the dataset, since the real place name is rarely word #1.
 */
function significantWords(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 4 && !GENERIC_NAME_WORDS.has(word));
}

/**
 * Strips the trailing vowel sign from an Indic word to leave a stem that
 * survives inflection.
 *
 * Indian languages attach case endings to the place name itself: Kannada
 * "ಮಂಗಳೂರು" becomes "ಮಂಗಳೂರಿನಲ್ಲಿ" ("in Mangaluru") and Tamil "சென்னை"
 * becomes "சென்னையில்". Those endings replace the final vowel sign, so a
 * whole-word comparison never matches; the stem is a prefix of both forms.
 */
function scriptStem(word: string): string {
  return word.replace(/[\p{Mn}\p{Mc}]+$/u, '');
}

/**
 * Whether `tokens` contains a native-script alias, allowing for a case ending
 * attached to it.
 *
 * A stem of three characters or fewer is too blunt to match on as a prefix —
 * Hindi "पुरी" stems to "पुर", which begins a great many unrelated words — so
 * short aliases must appear in full.
 */
function containsScriptAlias(tokens: readonly string[], alias: string): boolean {
  const stem = scriptStem(alias);
  const needle = stem.length >= 4 ? stem : alias;
  return tokens.some((token) => token.startsWith(needle));
}

interface AliasHit {
  /** The word the user actually typed, which is what we report back. */
  spoken: string;
  /** The dataset spellings it stands for. */
  canonicals: string[];
}

/**
 * Finds a coastal place named inside free text, so "is it safe near Chennai?"
 * can be answered without the browser's position.
 *
 * Matches any significant word of a feature's name ("Mangalore" in "New
 * Mangalore Port") or a state name ("Kerala coast"), preferring the most
 * specific match. Only 30 reference rows exist, so this scores them in code
 * rather than in fragile SQL that can't cleanly tokenise names with
 * punctuation ("V.O. Chidambaranar", "Deendayal Port (Kandla)"). Returns null
 * rather than a weak guess — the caller then asks for a position instead of
 * answering about somewhere the user never mentioned.
 *
 * Separated from the database so the matching rules can be tested directly.
 */
export function matchPlaceInText(
  text: string,
  features: readonly CoastalFeature[],
): ResolvedPlace | null {
  const normalised = ` ${text
    .toLowerCase()
    // \p{M} keeps Indic vowel signs and anusvara, which are combining marks
    // rather than letters: dropping them turned "मंगलोर" into "म ग ल र" and
    // made every non-Latin question unresolvable.
    .replace(/[^\p{L}\p{N}\p{M}.\s]/gu, ' ')
    .replace(/\s+/g, ' ')} `;

  // Expand aliases so the match sees the name the dataset actually uses.
  // Native-script names resolve to a Latin spelling first, which the Latin
  // alias pass below can then canonicalise further ("ಗೋವಾ" → "goa" →
  // "mormugao").
  let expanded = normalised;
  const aliasHits: AliasHit[] = [];
  const tokens = normalised.split(' ');

  for (const [native, latin] of Object.entries(SCRIPT_ALIASES)) {
    if (containsScriptAlias(tokens, native)) {
      expanded += `${latin} `;
      const canonical = PLACE_ALIASES[latin];
      aliasHits.push({
        spoken: native,
        canonicals: canonical ? [latin, canonical] : [latin],
      });
    }
  }

  for (const [alias, canonical] of Object.entries(PLACE_ALIASES)) {
    if (expanded.includes(` ${alias} `)) {
      expanded += `${canonical} `;
      aliasHits.push({ spoken: alias, canonicals: [canonical] });
    }
  }

  let best: {
    feature: CoastalFeature;
    score: number;
    matched: string;
    stateOnly: boolean;
  } | null = null;

  for (const feature of features) {
    const { name, state } = feature.properties;

    // A name match is biased +2 over a state match of similar length, so a
    // specific place name wins over a same-length state name when both hit.
    let nameScore = 0;
    let nameMatch = '';
    for (const word of significantWords(name)) {
      if (word.length > nameScore && expanded.includes(` ${word} `)) {
        nameScore = word.length;
        nameMatch = word;
      }
    }
    const score = nameScore > 0 ? nameScore + 2 : 0;

    const stateScore = expanded.includes(` ${state.toLowerCase()} `) ? state.length : 0;

    const effectiveScore = Math.max(score, stateScore);
    if (effectiveScore === 0) {
      continue;
    }

    const matched = score >= stateScore ? nameMatch : state;
    if (
      !best ||
      effectiveScore > best.score ||
      (effectiveScore === best.score && name < best.feature.properties.name)
    ) {
      best = { feature, score: effectiveScore, matched, stateOnly: score < stateScore };
    }
  }

  if (!best) {
    return null;
  }

  // Report the user's own word when an alias got us there — someone who typed
  // "ಮಂಗಳೂರು" should be told that, not our Latin lookup key. Script hits are
  // recorded first, so they win over the Latin spelling they expanded into.
  const target = `${best.feature.properties.name} ${best.feature.properties.state}`.toLowerCase();
  const spoken = aliasHits.find((hit) =>
    hit.canonicals.some((canonical) => target.includes(canonical)),
  );

  return {
    feature: best.feature,
    matchedOn: spoken?.spoken ?? best.matched,
    stateOnly: best.stateOnly,
  };
}
