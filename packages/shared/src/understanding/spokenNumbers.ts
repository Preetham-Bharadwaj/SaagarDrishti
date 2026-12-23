/**
 * Numbers said in words, as the digits the other rules read: "thirty kilometres", "at
 * half past five", "पाँच बजे". One speech recogniser writes 5:00 where another writes five.
 *
 * Only a number beside a clock word, an hour word or a kilometre word is touched, so
 * "zone one", "the first two" and "one of them" stay as they were said. What the user
 * said is never changed: this is only what the rules look at.
 */

/** The digits of the Indic scripts, as the ones a clock is read in. */
const DIGIT_ZEROS = [0x966, 0x9e6, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66];
export const asciiDigits = (text: string): string =>
  text.replace(/[\u0966-\u0d6f]/g, (letter) => {
    const code = letter.charCodeAt(0);
    const zero = DIGIT_ZEROS.find((start) => code >= start && code <= start + 9);
    return zero === undefined ? letter : String(code - zero);
  });

// --- English --------------------------------------------------------------------

const UNITS =
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const UNIT = UNITS.join('|');
const BELOW_100 = `(?:(?:${TENS.join('|')})(?:[ -](?:${UNITS.slice(0, 9).join('|')}))?|${UNITS.slice().reverse().join('|')})`;
const NUMBER = `(?:(?:(?:a|${UNITS.slice(0, 9).join('|')}) hundred(?: and)?(?: ${BELOW_100})?)|${BELOW_100})`;
/** The hours of a clock face, longest first so that "seven" does not end "seventeen". */
const HOUR = `(?:${UNITS.slice(0, 12).reverse().join('|')})`;

function valueOf(words: string): number {
  let total = 0;
  for (const word of words.split(/[ -]+/)) {
    if (word === 'hundred') total = Math.max(1, total) * 100;
    else if (UNITS.includes(word)) total += UNITS.indexOf(word) + 1;
    else if (TENS.includes(word)) total += (TENS.indexOf(word) + 2) * 10;
  }
  return total;
}
const hourWord = (word: string): number => (/^\d/.test(word) ? Number(word) : valueOf(word));

const KM = String.raw`(?:km|kms|kilomet\w+|nautical miles?)\b`;
const DISTANCE = new RegExp(String.raw`\b(${NUMBER})(?=\s*${KM})`, 'g');
const HOURS = new RegExp(String.raw`\b(${NUMBER})(?=\s*-?\s*(?:hours?|hrs?)\b)`, 'g');

const SPOKEN_HOUR = String.raw`(${HOUR}|\d{1,2})`;
const PAST = new RegExp(String.raw`\b(half|quarter)(?: an hour)? past ${SPOKEN_HOUR}\b`, 'g');
const TO = new RegExp(String.raw`\bquarter (?:to|of) ${SPOKEN_HOUR}\b`, 'g');
const MINUTES: Readonly<Record<string, string>> = {
  fifteen: '15',
  thirty: '30',
  'forty five': '45',
  'forty-five': '45',
};
const SPOKEN_MINUTES = new RegExp(
  String.raw`\b${SPOKEN_HOUR} (fifteen|thirty|forty[ -]five)(?=\s*(?:a\.?m\b|p\.?m\b|in the |at night|today|tomorrow|tonight|[?.!,]|$))`,
  'g',
);
const BESIDE_CLOCK = new RegExp(
  String.raw`\b(${HOUR})(?=\s*(?:a\.?m\b|p\.?m\b|o'?\s?clock\b|in the (?:early )?(?:morning|afternoon|evening)\b|at night\b))`,
  'g',
);
/**
 * "At five", "before six": a number alone after such a word, and only where nothing
 * follows that would make it a count ("at one of the harbours", "after two days").
 */
const AFTER_AT = new RegExp(
  String.raw`\b((?:at|before|after|until|till|around|by|from|between|and|to|or)\s+(?:about\s+|around\s+)?)(${HOUR})(?=\s*(?:[?.!,]|$|(?:and|or|to|till|until)\s+(?:${HOUR}|\d)|(?:today|tomorrow|tonight|sharp|in the|this (?:morning|afternoon|evening))\b))`,
  'g',
);
/** "5 in the morning" is 5 am: the clock reading knows the second. */
const HOUR_AND_PART =
  /\b(\d{1,2}(?:[:.]\d{2})?)(?:\s*o'?\s?clock)?\s*(?:in the (?:early )?(morning|afternoon|evening)|at (night))\b/g;
/** "Between 5 and 7 am": both are in that half of the day. */
const PAIR_BEFORE_HALF =
  /\b(between|from)\s+(\d{1,2}(?::\d{2})?)\s+(and|to|till|until)\s+(\d{1,2}(?::\d{2})?)\s*(am|pm)\b/g;

function englishNumbers(text: string): string {
  return (
    text
      .replace(
        PAST,
        (_, part: string, hour: string) => `${hourWord(hour)}:${part === 'half' ? '30' : '15'}`,
      )
      .replace(TO, (_, hour: string) => `${((hourWord(hour) + 10) % 12) + 1}:45`)
      .replace(
        SPOKEN_MINUTES,
        (_, hour: string, minutes: string) => `${hourWord(hour)}:${MINUTES[minutes]}`,
      )
      .replace(DISTANCE, (words) => String(valueOf(words)))
      .replace(HOURS, (words) => String(valueOf(words)))
      .replace(BESIDE_CLOCK, (words) => String(valueOf(words)))
      // Twice: in "between five and seven" the second follows a word the first one ends on.
      .replace(AFTER_AT, (_, before: string, hour: string) => `${before}${valueOf(hour)}`)
      .replace(AFTER_AT, (_, before: string, hour: string) => `${before}${valueOf(hour)}`)
      .replace(HOUR_AND_PART, (_, time: string, part: string | undefined) => {
        const hour = Number.parseInt(time, 10);
        if (hour > 12) return time;
        const half = part === 'morning' ? 'am' : part ? 'pm' : hour >= 6 && hour < 12 ? 'pm' : 'am';
        return `${time} ${half}`;
      })
      .replace(
        PAIR_BEFORE_HALF,
        (_, from: string, first: string, join: string, second: string, half: string) =>
          `${from} ${first} ${half} ${join} ${second} ${half}`,
      )
  );
}

// --- The other nine languages -----------------------------------------------------

/**
 * The numbers of a clock face and the round tens of a distance, only where a clock, hour
 * or kilometre word of the same language follows. One spelling may serve two languages:
 * every entry means the same number in each of them.
 */
const SAID: Readonly<Record<number, string>> = {
  1: 'एक ಒಂದು ஒரு ஒன்று ఒంటి ఒక ഒരു ഒന്ന് એક এক একটা ଏକ ek ondu',
  2: 'दो दोन ಎರಡು இரண்டு ரெண்டு రెండు രണ്ട് രണ്ടു બે দুই দুটো ଦୁଇ eradu rendu randu',
  3: 'तीन ಮೂರು மூன்று மூணு మూడు മൂന്ന് മൂന്നു ત્રણ তিন তিনটে ତିନି teen mooru moonu moodu',
  4: 'चार ನಾಲ್ಕು நான்கு நாலு నాలుగు നാല് നാലു ચાર চার ଚାରି chaar char naalku nalku naalu naalugu nalugu',
  5: 'पाँच पांच पाच ಐದು ஐந்து அஞ்சு ఐదు അഞ്ച് അഞ്ചു પાંચ পাঁচ ପାଞ୍ଚ paanch panch aidu anju ainthu anchu',
  6: 'छह छः छै सहा ಆರು ஆறு ఆరు ആറ് ആറു છ ছয় ছ ଛଅ chhe chah aaru',
  7: 'सात ಏಳು ஏழு ఏడు ഏഴ് ഏഴു સાત সাত ସାତ saat ezhu elu yelu',
  8: 'आठ ಎಂಟು எட்டு ఎనిమిది എട്ട് എട്ടു આઠ আট ଆଠ aath entu ettu enimidi',
  9: 'नौ नऊ ಒಂಬತ್ತು ஒன்பது தொன்பது తొమ్మిది ഒമ്പത് ഒമ്പതു ഒൻപത് નવ নয় ନଅ nau ombattu ombathu tommidi',
  10: 'दस दहा ಹತ್ತು பத்து పది പത്ത് പത്തു દસ দশ ଦଶ das hattu pathu padi',
  11: 'ग्यारह अकरा ಹನ್ನೊಂದು பதினொன்று பதினோரு పదకొండు പതിനൊന്ന് പതിനൊന്നു અગિયાર এগারো ଏଗାର gyarah akra hannondu pathinonnu padakondu',
  12: 'बारह बारा ಹನ್ನೆರಡು பன்னிரண்டு பன்னெண்டு పన్నెండు പന്ത്രണ്ട് പന്ത്രണ്ടു બાર বারো ବାର baarah barah hanneradu pannendu panthrandu',
  20: 'बीस वीस ಇಪ್ಪತ್ತು இருபது ఇరవై ഇരുപത് વીસ বিশ কুড়ি କୋଡ଼ିଏ bees',
  30: 'तीस ಮೂವತ್ತು முப்பது ముప్పై മുപ്പത് ત્રીસ ত্রিশ ତିରିଶ tees',
  40: 'चालीस चाळीस ನಲವತ್ತು நாற்பது నలభై നാല്പത് ચાલીસ চল্লিশ ଚାଳିଶ chaalis',
  50: 'पचास पन्नास ಐವತ್ತು ஐம்பது యాభై അമ്പത് પચાસ পঞ্চাশ ପଚାଶ pachaas',
};
const NUMBER_OF = new Map(
  Object.entries(SAID).flatMap(([value, words]) =>
    words.split(' ').map((word) => [word.normalize('NFC'), Number(value)] as const),
  ),
);
/** Clock words, hour words and kilometre words. */
const KM_WORD =
  'km|किमी|कि\\.? ?मी|किलोमीटर|ಕಿ\\.? ?ಮೀ|ಕಿಲೋ|கி\\.? ?மீ|கிலோ|కి\\.? ?మీ|కిలో|കി\\.? ?മീ|കിലോ|કિ\\.? ?મી|કિલો|কি\\.? ?মি|কিলো|କି\\.? ?ମି|କିଲୋ';
const UNIT_WORD = `${KM_WORD}|बजे|वाज|घंट|घण्ट|तास|ಗಂಟೆ|மணி|గంట|മണി|વાગ|કલાક|টা|ঘণ্ট|ঘন্ট|ଟା|ଘଣ୍ଟ|baje\\b|vajta|vajata|vagye|gant|manikk|mani neram|ghant`;
const NATIVE = new RegExp(
  `(^|[^\\p{L}\\p{M}])(${[...NUMBER_OF.keys()].sort((a, b) => b.length - a.length).join('|')})(?=[ ,-]*(?:${UNIT_WORD}))`,
  'gu',
);

/** The text the rules read, in lower case, with the numbers said beside a unit as digits. */
export function spokenNumbers(text: string): string {
  const said = asciiDigits(text.toLowerCase().normalize('NFC'));
  // "पाँच" and "নয়" may be written with their marks in another order.
  const native = said.replace(NATIVE, (match: string, before: string, word: string, at: number) => {
    const next = said[at + match.length];
    return `${before}${NUMBER_OF.get(word) ?? word}${next === ' ' || next === '-' ? '' : ' '}`;
  });
  return new RegExp(`\\b(?:${UNIT}|${TENS.join('|')}|hundred|half|quarter)\\b|\\d`).test(native)
    ? englishNumbers(native)
    : native;
}

/** Kilometres as people write and say them, for a rule that needs the figure. */
export const KM_WORDS = KM_WORD;
