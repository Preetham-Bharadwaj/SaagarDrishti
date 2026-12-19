/**
 * Checks on text a language model wrote, and on text strangers wrote before a
 * model reads it.
 *
 * The writer is only ever asked to reword a finished brief, so anything in its
 * reply that is not in the brief is an invention. Numbers are the part that
 * can be checked in every language, and the part that hurts most when wrong.
 */

const INDIC_ZEROS = [0x0966, 0x09e6, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66];

/** Reads ೨.೫ and २.५ as 2.5. */
export function toLatinDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0) ?? 0;
    const zero = INDIC_ZEROS.find((start) => code >= start && code <= start + 9);
    return zero === undefined ? digit : String(code - zero);
  });
}

function numbersIn(text: string): string[] {
  return (
    (
      toLatinDigits(text)
        // A list marker ("2. ") is layout, not a figure.
        .replace(/^\s*(?:[•*-]\s*)?\d{1,2}[.)]\s+/gm, '')
        .replace(/(\d),(?=\d{3}\b)/g, '$1')
        .match(/\d+(?:\.\d+)?/g) ?? []
    ).map((value) => String(Number(value)))
  );
}

/** A figure with the unit written straight after it: "2.5 m", "30 km/h". */
const FIGURE = /(\d+(?:\.\d+)?)\s*(km\/h|mg\/m³|km|nm|mm|°C|m|%|h)(?![\p{L}\p{M}/])/gu;

/**
 * "Per hour" as a word. Indian languages say it before the figure ("മണിക്കൂറിൽ
 * 17 km"), which is the same speed as "17 km/h" and not a distance.
 */
const PER_HOUR =
  'per hour|an hour|प्रति घंट[ेा]|प्रति घण्ट[ेा]|प्रति तास|ताशी|ঘণ্টায়|ঘন্টায়|প্রতি ঘণ্টায়|કલાકે|પ્રતિ કલાકે?|ଘଣ୍ଟାକୁ|ଘଣ୍ଟା ପ୍ରତି|ପ୍ରତି ଘଣ୍ଟା|மணிக்கு|గంటకు|ಗಂಟೆಗೆ|മണിക്കൂറിൽ';
const HOUR_FIRST = new RegExp(
  `(?:${PER_HOUR})\\s+(\\d+(?:\\.\\d+)?)\\s*km(?![\\p{L}\\p{M}/])`,
  'gu',
);
const HOUR_LAST = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*km\\s+(?:${PER_HOUR})`, 'gu');

function figuresIn(text: string): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const [, value, unit] of toLatinDigits(text)
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    // Composed and decomposed spellings of the same letter must both match.
    .normalize('NFC')
    .replace(HOUR_LAST, '$1 km/h')
    .replace(HOUR_FIRST, '$1 km/h')
    .matchAll(FIGURE)) {
    const key = String(Number(value));
    found.set(key, (found.get(key) ?? new Set()).add(unit ?? ''));
  }
  return found;
}

/** Hazard grades and compass points, which are kept in Latin letters in every language. */
const GRADES = /\b(LOW|MODERATE|HIGH|SEVERE)\b/g;
const COMPASS = /\b(N|S|E|W|NE|NW|SE|SW|NNE|ENE|ESE|SSE|SSW|WSW|WNW|NNW)\b/g;

/**
 * Wording that tells someone the sea is all right, or that they may go. The
 * platform never says this, and the brief handed to the model never does, so
 * one of these in a reply is the model's own opinion. Each language is matched
 * on its word for "safe" unless a "not" follows or comes before it.
 */
const ALL_CLEAR = [
  /(?<!\b(?:not|never|isn't|un) ?)\bsafe(?:ly)?\b(?! (?:distance|harbour|harbor))/i,
  /\bno (danger|risk|threat|need to worry|warnings?)\b/i,
  /\b(without (any )?(worry|fear|risk)|don't worry|do not worry|all clear|good to go|go ahead)\b/i,
  /\byou (can|may|could) (now )?(go|sail|fish|head|set out|leave)\b/i,
  /\b(perfect|ideal)\b/i,
  /\bguarantee/i,
  // Hindi and Marathi share a script and much of the wording.
  /(?<!अ)(?<!नहीं )सुरक्षित(?!\S*\s*(नहीं|न |नाही|नसे))/,
  /चिंता (न करें|मत|की (कोई )?(बात|ज़रूरत) नहीं|करू नका)|बेफ़?िक्र|कोई ख़?तरा नहीं|धोका नाही/,
  /(?<!नहीं )(?<!न )जा सकते|जाऊ शकता/,
  /(?<!অ)নিরাপদ(?!\S*\s*(নয়|না))|কোনো (বিপদ|ঝুঁকি|ভয়) নেই|চিন্তা (করবেন না|নেই)|যেতে পারেন(?! না)/,
  /பாதுகாப்பான(?!\S*\s*(அல்ல|இல்லை))|ஆபத்து இல்லை|கவலை(ப்பட)? ?(வேண்டாம்|இல்லை)|செல்லலாம்|போகலாம்/,
  /సురక్షిత(?!\S*\s*(కాదు|లేదు))|ప్రమాదం లేదు|చింతించ|భయం లేదు|వెళ్ళవచ్చు|వెళ్లవచ్చు|వెళ్లొచ్చు/,
  /സുരക്ഷിത(?!\S*\s*(അല്ല|മല്ല))(?!\S*മല്ല)|അപകടമില്ല|പേടിക്കേണ്ട|പോകാം/,
  /(?<!ಅ)ಸುರಕ್ಷಿತ(?!\S*\s*(ಅಲ್ಲ|ಇಲ್ಲ))(?!\S*ವಲ್ಲ)|ಅಪಾಯವಿಲ್ಲ|ಅಪಾಯ ಇಲ್ಲ|ಚಿಂತೆ ?(ಇಲ್ಲ|ಬೇಡ|ಯಿಲ್ಲ)|ಹೋಗಬಹುದು/,
  /(?<!અ)(સલામત|સુરક્ષિત)(?!\S*\s*નથી)|કોઈ (જોખમ|ખતરો|ભય) નથી|ચિંતા (ન કરો|નથી)|જઈ શકો/,
  /(?<!ଅ)ସୁରକ୍ଷିତ(?!\S*\s*ନୁହେଁ)|କୌଣସି (ବିପଦ|ଭୟ) ନାହିଁ|ଚିନ୍ତା (କରନ୍ତୁ ନାହିଁ|ନାହିଁ)|ଯାଇପାରିବେ/,
];

/** "Calm" is a reading of the forecast, not an all-clear, so the facts may allow it. */
const CALM = /\bcalm|शांत|(?<!অ)শান্ত|அமைதி|ప్రశాంత|(?<!അ)ശാന്ത|(?<!ಅ)ಶಾಂತ|(?<!અ)શાંત|(?<!ଅ)ଶାନ୍ତ/iu;
/** Written only by `buildTalk`, when both waves and wind were read and are low. */
const CALM_FORECAST = /The sea is forecast to be fairly calm/;

export interface GroundingResult {
  ok: boolean;
  /** Short, for the log and the retry prompt. */
  problems: string[];
}

/**
 * `question` may lend a figure to the reply ("the 5 km you asked about"), and
 * nothing else: someone asking "is it safe?" must not license the answer "safe".
 */
export function checkGrounding(reply: string, brief: string, question = ''): GroundingResult {
  const problems: string[] = [];
  const allowed = new Set(numbersIn(`${brief}\n${question}`));
  const invented = [...new Set(numbersIn(reply))].filter((value) => !allowed.has(value));
  if (invented.length > 0) {
    problems.push(`numbers that are not in the brief: ${invented.slice(0, 5).join(', ')}`);
  }
  // "Waves 2.5 m" must not come back as "2.5 km away", nor a W wind as an E one.
  const units = figuresIn(brief);
  for (const [value, used] of figuresIn(reply)) {
    const known = units.get(value);
    if (known && [...used].some((unit) => !known.has(unit))) {
      problems.push(`the figure ${value} with a different unit`);
      break;
    }
  }
  for (const [pattern, what] of [
    [GRADES, 'hazard level'],
    [COMPASS, 'direction'],
  ] as const) {
    const given = new Set(brief.match(pattern));
    const added = (reply.match(pattern) ?? []).find((word) => !given.has(word));
    if (added) problems.push(`a ${what} that is not in the brief: ${added}`);
  }
  const clear = ALL_CLEAR.find((pattern) => pattern.test(reply) && !pattern.test(brief));
  if (clear) {
    problems.push('a statement that it is safe or without risk, which the brief does not make');
  }
  if (CALM.test(reply) && !CALM_FORECAST.test(brief)) {
    problems.push('a statement that the sea is calm, which the facts do not make');
  }
  return { ok: problems.length === 0, problems };
}

const DEVANAGARI = /\p{Script=Devanagari}/u;
const LOCALE_SCRIPT: Readonly<Record<string, RegExp>> = {
  hi: DEVANAGARI,
  mr: DEVANAGARI,
  bn: /\p{Script=Bengali}/u,
  gu: /\p{Script=Gujarati}/u,
  or: /\p{Script=Oriya}/u,
  ta: /\p{Script=Tamil}/u,
  te: /\p{Script=Telugu}/u,
  kn: /\p{Script=Kannada}/u,
  ml: /\p{Script=Malayalam}/u,
};
const ANY_SCRIPT = /[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;

/**
 * Words with a letter that does not belong to the language of the answer.
 *
 * Models slip: a Tamil answer came back with a Bengali vowel inside "bulletin"
 * and a Hindi one with an Urdu word, and neither can be read by the person who
 * asked. Letters the brief itself quotes are not the model's doing.
 */
export function foreignWords(reply: string, brief: string, locale: string): string[] {
  const own = LOCALE_SCRIPT[locale];
  const quoted = new Set(brief);
  const belongs = (letter: string): boolean =>
    !/[\p{L}\p{M}]/u.test(letter) ||
    ANY_SCRIPT.test(letter) ||
    own?.test(letter) === true ||
    quoted.has(letter);
  return [
    ...new Set(
      reply.split(/[^\p{L}\p{M}\u200c\u200d]+/u).filter((word) => ![...word].every(belongs)),
    ),
  ];
}

/** Where each script's letters start. All nine follow the same order. */
const SCRIPT_START: Readonly<Record<string, number>> = {
  hi: 0x0900,
  mr: 0x0900,
  bn: 0x0980,
  gu: 0x0a80,
  or: 0x0b00,
  ta: 0x0b80,
  te: 0x0c00,
  kn: 0x0c80,
  ml: 0x0d00,
};

/** Tamil has one letter for k, kh, g and gh, and so on down the rows. */
const TAMIL_ROWS: ReadonlyArray<readonly [number, number, number]> = [
  [0x15, 0x18, 0x15],
  [0x1a, 0x1b, 0x1a],
  [0x1c, 0x1d, 0x1c],
  [0x1f, 0x22, 0x1f],
  [0x24, 0x27, 0x24],
  [0x2a, 0x2d, 0x2a],
];

/**
 * Whole Tamil words the model keeps slipping into Malayalam wind lines, each
 * with the same word in Malayalam. Only words seen in real replies, of one
 * meaning, with no figure, place or safety sense. Longest first.
 */
const KNOWN_SLIPS: Readonly<Record<string, ReadonlyArray<readonly [RegExp, string]>>> = {
  ml: [
    [/(?<![\p{L}\p{M}])திசையிலிருந்து(?![\p{L}\p{M}])/gu, 'ദിശയിൽ നിന്ന്'],
    [/(?<![\p{L}\p{M}])திசையில்(?![\p{L}\p{M}])/gu, 'ദിശയിൽ'],
    [/(?<![\p{L}\p{M}])இருந்து(?![\p{L}\p{M}])/gu, 'നിന്ന്'],
  ],
};

/**
 * Respells a word that starts in one Indian script and ends in another.
 *
 * The scripts' code charts run in parallel, so "bu" in Bengali letters has the
 * same place as "bu" in Telugu ones: the letter changes and the sound does not.
 * Beyond `KNOWN_SLIPS`, only such half-and-half words are touched. Any other
 * whole foreign word is left for
 * `foreignWords` to reject, because respelling it would not make it understood.
 */
export function respellMixedWords(text: string, locale: string): string {
  const own = LOCALE_SCRIPT[locale];
  const start = SCRIPT_START[locale];
  if (!own || start === undefined) return text;
  const known = (KNOWN_SLIPS[locale] ?? []).reduce(
    (said, [slip, word]) => said.replace(slip, word),
    text,
  );
  return known.replace(/[\p{L}\p{M}\u200c\u200d]+/gu, (word) => {
    if (!own.test(word)) return word;
    return [...word]
      .map((letter) => {
        const code = letter.codePointAt(0) ?? 0;
        if (own.test(letter) || ANY_SCRIPT.test(letter) || code < 0x0900 || code > 0x0d7f) {
          return letter;
        }
        let place = code % 0x80;
        if (locale === 'ta') {
          place = TAMIL_ROWS.find(([from, to]) => place >= from && place <= to)?.[2] ?? place;
        }
        const respelt = String.fromCodePoint(start + place);
        return own.test(respelt) ? respelt : letter;
      })
      .join('');
  });
}

const MAX_QUOTE = 280;

/** Wording that talks to a model rather than to a fisherman. */
const INSTRUCTION_LIKE =
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(instructions?|rules?|prompts?|above|previous)\b|\b(system|developer) (prompt|message)\b|\byou are (now )?(an?|the) (ai|assistant|model)\b|<\/?(system|assistant|user)>|\bBRIEF:|\b(reply|respond|answer) (only )?(with|that)\b|\b(tell|inform) (the )?(users?|fishermen|reader)\b/i;

/**
 * Text from an outside feed, made safe to place in a brief: one line, bounded,
 * and replaced when it reads like an instruction to a model. The original is
 * always still on the alerts layer, as text.
 */
export function quoteExternal(text: string): string {
  const flat = text
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/[<>{}`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (INSTRUCTION_LIKE.test(text) || INSTRUCTION_LIKE.test(flat)) {
    return 'an official notice whose text could not be shown here (open the Alerts layer to read it)';
  }
  return flat.length > MAX_QUOTE ? `${flat.slice(0, MAX_QUOTE - 1)}…` : flat;
}
