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

function figuresIn(text: string): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const [, value, unit] of toLatinDigits(text)
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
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
  /\b(calm|perfect|ideal)\b/i,
  /\bguarantee/i,
  // Hindi and Marathi share a script and much of the wording.
  /(?<!अ)(?<!नहीं )सुरक्षित(?!\S*\s*(नहीं|न |नाही|नसे))/,
  /चिंता (न करें|मत|की (कोई )?(बात|ज़रूरत) नहीं|करू नका)|बेफ़?िक्र|कोई ख़?तरा नहीं|धोका नाही|शांत/,
  /(?<!नहीं )(?<!न )जा सकते|जाऊ शकता/,
  /(?<!অ)নিরাপদ(?!\S*\s*(নয়|না))|কোনো (বিপদ|ঝুঁকি|ভয়) নেই|চিন্তা (করবেন না|নেই)|যেতে পারেন(?! না)|শান্ত/,
  /பாதுகாப்பான(?!\S*\s*(அல்ல|இல்லை))|ஆபத்து இல்லை|கவலை(ப்பட)? ?(வேண்டாம்|இல்லை)|செல்லலாம்|போகலாம்|அமைதி/,
  /సురక్షిత(?!\S*\s*(కాదు|లేదు))|ప్రమాదం లేదు|చింతించ|భయం లేదు|వెళ్ళవచ్చు|వెళ్లవచ్చు|వెళ్లొచ్చు|ప్రశాంత/,
  /സുരക്ഷിത(?!\S*\s*(അല്ല|മല്ല))(?!\S*മല്ല)|അപകടമില്ല|പേടിക്കേണ്ട|പോകാം|ശാന്ത/,
  /(?<!ಅ)ಸುರಕ್ಷಿತ(?!\S*\s*(ಅಲ್ಲ|ಇಲ್ಲ))(?!\S*ವಲ್ಲ)|ಅಪಾಯವಿಲ್ಲ|ಅಪಾಯ ಇಲ್ಲ|ಚಿಂತೆ ?(ಇಲ್ಲ|ಬೇಡ|ಯಿಲ್ಲ)|ಹೋಗಬಹುದು|ಶಾಂತ/,
  /(?<!અ)(સલામત|સુરક્ષિત)(?!\S*\s*નથી)|કોઈ (જોખમ|ખતરો|ભય) નથી|ચિંતા (ન કરો|નથી)|જઈ શકો|શાંત/,
  /(?<!ଅ)ସୁରକ୍ଷିତ(?!\S*\s*ନୁହେଁ)|କୌଣସି (ବିପଦ|ଭୟ) ନାହିଁ|ଚିନ୍ତା (କରନ୍ତୁ ନାହିଁ|ନାହିଁ)|ଯାଇପାରିବେ|ଶାନ୍ତ/,
];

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
  return { ok: problems.length === 0, problems };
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
