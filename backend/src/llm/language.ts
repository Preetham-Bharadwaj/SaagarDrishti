import { SUPPORTED_LOCALES } from '@saagardrishti/shared';

/**
 * Language detection.
 *
 * Indian languages each occupy their own Unicode block, so script detection is
 * exact and free for native-script input — no model call, no latency, no
 * failure mode. The two ambiguous cases — Devanagari (Hindi or Marathi) and
 * Latin-script spelling ("mausam kaisa hai") — are settled by everyday words
 * that only one of the languages uses. When those do not settle it, the
 * planner's model call reports the language as well (see `planQuery`), so
 * detection never costs a call of its own.
 */

interface ScriptRange {
  locale: string;
  /** Inclusive Unicode code-point range of the script block. */
  from: number;
  to: number;
  /** True when more than one supported language shares the block. */
  ambiguous?: boolean;
}

const SCRIPT_RANGES: readonly ScriptRange[] = [
  { locale: 'hi', from: 0x0900, to: 0x097f, ambiguous: true }, // Devanagari: hi, mr
  { locale: 'bn', from: 0x0980, to: 0x09ff },
  { locale: 'gu', from: 0x0a80, to: 0x0aff },
  { locale: 'or', from: 0x0b00, to: 0x0b7f },
  { locale: 'ta', from: 0x0b80, to: 0x0bff },
  { locale: 'te', from: 0x0c00, to: 0x0c7f },
  { locale: 'kn', from: 0x0c80, to: 0x0cff },
  { locale: 'ml', from: 0x0d00, to: 0x0d7f },
];

export interface LanguageDetection {
  locale: string;
  /** How the language was determined, surfaced in the answer metadata. */
  method: 'script' | 'transliteration' | 'requested' | 'model' | 'default';
  /** True when a later, better-informed reading may replace this one. */
  ambiguous: boolean;
}

export function detectScript(text: string): { locale: string; ambiguous: boolean } | null {
  const counts = new Map<string, { count: number; ambiguous: boolean }>();

  for (const character of text) {
    const code = character.codePointAt(0);
    if (code === undefined) {
      continue;
    }
    const range = SCRIPT_RANGES.find((candidate) => code >= candidate.from && code <= candidate.to);
    if (range) {
      const entry = counts.get(range.locale) ?? { count: 0, ambiguous: range.ambiguous ?? false };
      entry.count += 1;
      counts.set(range.locale, entry);
    }
  }

  let best: { locale: string; count: number; ambiguous: boolean } | null = null;
  for (const [locale, entry] of counts) {
    if (!best || entry.count > best.count) {
      best = { locale, count: entry.count, ambiguous: entry.ambiguous };
    }
  }

  // A couple of stray characters is not a language signal.
  return best && best.count >= 2 ? { locale: best.locale, ambiguous: best.ambiguous } : null;
}

const SUPPORTED_CODES = new Set<string>(SUPPORTED_LOCALES.map((entry) => entry.code));

/**
 * The supported languages that share one script block, keyed by the locale
 * `detectScript` reports for it. Only Devanagari is shared today.
 */
const SHARED_SCRIPT_LOCALES: Readonly<Record<string, readonly string[]>> = {
  hi: ['hi', 'mr'],
};

/** Marathi words Hindi does not have; enough of them settles Devanagari. */
const MARATHI_WORDS =
  /(^|\s)(आहे|आहेत|कुठे|मासे|मासेमारी|उद्या|काय|जाऊ|शकतो|शकते|शकतात|समुद्रात|जवळ|कसे|कशी|मध्ये|आणि|नाही|माझ्या|वादळ|का\?)/;
const HINDI_WORDS = /(^|\s)(है|हैं|कहाँ|कहां|मछली|क्या|कैसा|कैसी|में|और|नहीं|मेरे|कल|जाना|सकता|सकते|समुद्र में|पास)/;

/**
 * Everyday words of each language as typed in Latin letters. Words several of
 * these languages share ("aaj", "kal", "meen", "kadal") are listed under each,
 * so on their own they tie and decide nothing.
 */
const LATIN_WORDS: Readonly<Record<string, readonly string[]>> = {
  hi: [
    'hai',
    'hain',
    'mein',
    'kya',
    'kahan',
    'kaha',
    'kaisa',
    'kaisi',
    'theek',
    'thik',
    'jaana',
    'jana',
    'samundar',
    'samudra',
    'machli',
    'machhli',
    'mausam',
    'aaj',
    'kal',
    'sakte',
    'sakta',
    'hoon',
    'mere',
    'paas',
    'milegi',
    'milega',
    'lehar',
    'toofan',
    'nahi',
    'kitni',
    'ke',
    'kitna',
    'lagega',
    'lagegi',
    'subah',
    'shaam',
    'dopahar',
    'raat',
    'kab',
    'chahiye',
    'kyon',
    'kyun',
    'kyu',
    'kaise',
    'ya',
    'wapas',
    'laut',
  ],
  mr: [
    'aahe',
    'ahe',
    'kuthe',
    'udya',
    'masoli',
    'mase',
    'shakto',
    'shakte',
    'jaau',
    'jau',
    'kaay',
    'kasa',
    'kashi',
    'samudrat',
    'aaj',
    'majhya',
    'javal',
    'havaman',
    'vadal',
    'nahi',
    'ka',
    'kadhi',
    'kiti',
    'lagel',
    'sakali',
    'sandhyakali',
    'jaycha',
    'janyachi',
  ],
  kn: [
    'ivattu',
    'ivathu',
    'naale',
    'hogbahuda',
    'hogabahuda',
    'hogabahudu',
    'elli',
    'sigutte',
    'siguthe',
    'sigatte',
    'hatra',
    'hattira',
    'meenu',
    'samudra',
    'samudrakke',
    'hege',
    'hegide',
    'ide',
    'ideya',
    'beku',
    'nanna',
    'gaali',
    'ale',
    'doni',
    'yaake',
    'alli',
    'male',
    'sigodu',
    'sigutta',
    'yavaga',
    'yaavaga',
    'hogbeku',
    'hogabeku',
    'eshtu',
    'agutte',
    'aagutte',
    'yake',
    'hogbardu',
    'hogabardu',
    'nale',
    'sanje',
    'beligge',
    'gale',
    'jasti',
    'jaasti',
    'idya',
    'idiya',
    'barbeku',
    'yav',
    'yaava',
    'olledu',
  ],
  ta: [
    'naalai',
    'nalai',
    'indru',
    'innaiku',
    'innaikku',
    'enge',
    'engu',
    'meen',
    'kadal',
    'kadalukku',
    'pogalama',
    'pokalama',
    'eppadi',
    'irukku',
    'iruku',
    'kidaikkum',
    'kidaikum',
    'vaanilai',
    'alai',
    'kaatru',
    'puyal',
    'enna',
    'padagu',
    'la',
    'poga',
    'pogalam',
    'eppo',
    'eppa',
    'thirumbi',
    'varanum',
    'evlo',
    'evvalavu',
    'neram',
    'aagum',
    'aagumaa',
    'yen',
    'yaen',
    'koodathu',
    'kaalai',
    'kaalaila',
    'saayangalam',
    'ponum',
    'pokanum',
  ],
  te: [
    'repu',
    'eeroju',
    'ivala',
    'ekkada',
    'chepalu',
    'samudram',
    'samudramloki',
    'vellavacha',
    'vellocha',
    'vellavaccha',
    'undi',
    'unnayi',
    'ela',
    'dorukutayi',
    'dorukuthayi',
    'vatavaranam',
    'naaku',
    'alalu',
    'tufanu',
    'eppudu',
    'epudu',
    'entha',
    'sepu',
    'padutundi',
    'vellali',
    'enduku',
    'udayam',
    'sayantram',
    'gali',
  ],
  ml: [
    'innu',
    'nale',
    'naale',
    'evide',
    'evideya',
    'meen',
    'kadal',
    'kadalil',
    'pokamo',
    'pokaamo',
    'undo',
    'engane',
    'kittum',
    'kalavastha',
    'kaalavastha',
    'thirakal',
    'ente',
    'aduthu',
    'eppol',
    'eppozhu',
    'ethra',
    'edukkum',
    'pokanam',
    'enthukondu',
    'ravile',
    'vaikunneram',
    'nalla',
    'kaattu',
    'thirichu',
  ],
  gu: [
    'aaje',
    'kale',
    'aavtikale',
    'kyan',
    'machhli',
    'dariya',
    'dariyo',
    'dariyama',
    'chhe',
    'che',
    'shakay',
    'shakaay',
    'kevu',
    'malshe',
    'pavan',
    'moja',
    'mane',
    'najik',
    'kyare',
    'ketlo',
    'lagshe',
    'javu',
    'joie',
    'savare',
    'sanje',
    'kem',
    'aavtikaal',
  ],
  bn: [
    'aaj',
    'kal',
    'kothay',
    'mach',
    'maach',
    'jabe',
    'jawa',
    'jaoa',
    'somudro',
    'somudre',
    'shomudro',
    'kemon',
    'ache',
    'achhe',
    'pabo',
    'abohawa',
    'dheu',
    'jhor',
    'amar',
    'ki',
    'kokhon',
    'kakhon',
    'koto',
    'lagbe',
    'shokal',
    'bikel',
    'keno',
    'jabo',
  ],
  or: [
    'aji',
    'kali',
    'kouthi',
    'keuthi',
    'machha',
    'samudra',
    'samudraku',
    'jaipariba',
    'jaiparibi',
    'kemiti',
    'achhi',
    'miliba',
    'panipaga',
    'lahadi',
    'mora',
    'kebe',
    'kete',
    'lagiba',
    'sakala',
    'sandhya',
    'kahinki',
    'jibi',
  ],
};

/** English function words: their presence means the sentence is English. */
const ENGLISH_WORDS =
  /\b(the|is|are|what|where|can|should|how|my|near|me|show|which|there|to|for|of|why|any|about)\b/g;

/** The Indian language a Latin-script question is written in, or null. */
export function detectTransliteration(text: string): string | null {
  const words = new Set(
    text
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter(Boolean),
  );
  const scores = Object.entries(LATIN_WORDS)
    .map(([locale, list]) => ({ locale, score: list.filter((word) => words.has(word)).length }))
    .sort((a, b) => b.score - a.score);
  const [best, second] = scores;
  if (!best || best.score < 2 || best.score === second?.score) {
    return null;
  }
  const english = new Set(text.toLowerCase().match(ENGLISH_WORDS) ?? []).size;
  return best.score > english ? best.locale : null;
}

/** "Answer in Hindi", "reply in Tamil": an explicit request outranks everything. */
export function requestedLanguage(text: string): string | null {
  const match =
    /\b(?:answer|reply|respond|tell me|explain|speak|say it|write)\b[^.?!]*\bin ([a-z]+)\b/i.exec(
      text,
    );
  const named = match?.[1]?.toLowerCase();
  return SUPPORTED_LOCALES.find((entry) => entry.label.toLowerCase() === named)?.code ?? null;
}

/**
 * Resolves the language to answer in.
 *
 * `preferred` is the language of the app, or the one asked for in words. The
 * language a question is plainly written in, in its own script or in Latin
 * letters, decides; only `chosen: true` ("answer in Hindi", said earlier)
 * outranks it.
 *
 * `'menu'`: picked in the language menu. That is the language of the app, and
 * of questions that show none of their own. It used to count as "answer in
 * this": once the menu had been touched, even only to go back to English, a
 * question typed in Tamil was answered in English.
 */
export function detectLanguage(
  text: string,
  preferred: string | null,
  chosen: boolean | 'menu' = false,
): LanguageDetection {
  const requested = requestedLanguage(text);
  if (requested) {
    return { locale: requested, method: 'requested', ambiguous: false };
  }
  if (chosen === true && preferred !== null && SUPPORTED_CODES.has(preferred)) {
    return { locale: preferred, method: 'default', ambiguous: false };
  }

  const script = detectScript(text);
  if (script && !script.ambiguous) {
    return { locale: script.locale, method: 'script', ambiguous: false };
  }
  if (script) {
    // The session's own language settles a shared script: picking Marathi and
    // typing Devanagari leaves nothing to decide.
    if (preferred !== null && (SHARED_SCRIPT_LOCALES[script.locale] ?? []).includes(preferred)) {
      return { locale: preferred, method: 'default', ambiguous: false };
    }
    const marathi = MARATHI_WORDS.test(text);
    const hindi = HINDI_WORDS.test(text);
    return {
      locale: marathi && !hindi ? 'mr' : script.locale,
      method: 'script',
      ambiguous: marathi === hindi,
    };
  }

  const transliterated = detectTransliteration(text);
  if (transliterated) {
    return { locale: transliterated, method: 'transliteration', ambiguous: false };
  }
  if (preferred !== null && SUPPORTED_CODES.has(preferred)) {
    return {
      locale: preferred,
      method: 'default',
      // Picked by hand, English is English, and not a guess for a model to better.
      ambiguous: preferred === 'en' && chosen !== 'menu',
    };
  }
  return { locale: 'en', method: 'default', ambiguous: true };
}

export function localeLabel(code: string): string {
  return SUPPORTED_LOCALES.find((entry) => entry.code === code)?.label ?? code;
}
