import { RESCUE_CONTACTS } from '@saagardrishti/shared';

import { isStandingNote } from '@/lib/standingNote';

/**
 * An answer as it is said rather than as it is written: "0.8 m" is "zero point eight
 * metres". Only the written answer is used, sentence by sentence, and no figure is ever
 * rounded or changed. What is said is therefore exactly as well checked as what is shown.
 *
 * The words for units and hours in the nine Indian languages have not been reviewed by
 * native speakers.
 */

export interface SpokenPart {
  text: string;
  /** The voice it needs: an official notice quoted in English is read by an English one. */
  locale: string;
  /** The sentence as it is written in the chat, to be shown while it is said. */
  shown: string;
}

export interface SpokenParagraph {
  parts: SpokenPart[];
  /** An official notice in its own words, or the standing "advice only" note. */
  kind: 'notice' | 'standing' | null;
}

/**
 * The part of an answer that is for hearing: the answer and its safety lines. A block of
 * English details (a paragraph that opens with a heading such as "Full details in
 * English:") and any web address are for reading on screen.
 */
export function spokenAnswer(content: string): string {
  return content
    .split(/\n{2,}/)
    .filter((paragraph) => !/:\s*$/.test(paragraph.split('\n')[0] ?? ''))
    .map((paragraph) =>
      paragraph
        .replace(/https?:\/\/\S+/g, '')
        // A voice says "warning sign" for it, or nothing at all.
        .replace(/⚠\uFE0F?/g, '')
        // Marks for the eye: headings, bold, bullets. Each line of a list is said on its own.
        .replace(/[*_`#]+/g, '')
        .replace(/^\s*[•·▪-]\s+/, '')
        .replace(/([^.!?:;,।\s])\s*\n\s*[•·▪-]\s+/g, '$1. ')
        .replace(/\n\s*[•·▪-]\s+/g, '\n')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
    .join('\n\n');
}

// --- Numbers in English words --------------------------------------------------------

const SMALL =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');

function wholeInWords(value: number): string {
  if (value < 20) return SMALL[value] ?? String(value);
  if (value < 100) {
    const rest = value % 10;
    return `${TENS[Math.floor(value / 10) - 2]}${rest ? `-${SMALL[rest]}` : ''}`;
  }
  const [size, name] = value < 1_000 ? [100, 'hundred'] : [1_000, 'thousand'];
  const rest = value % size;
  const joined =
    rest === 0 ? '' : rest < 100 ? ` and ${wholeInWords(rest)}` : ` ${wholeInWords(rest)}`;
  return `${wholeInWords(Math.floor(value / size))} ${name}${joined}`;
}

/** "0.85" is "zero point eight five": digit by digit, as written, never rounded. */
export function numberInWords(written: string): string {
  const [whole = '0', decimals] = written.replace(/,/g, '').split('.');
  if (whole.length > 6) return written;
  const point = decimals
    ? ` point ${[...decimals].map((digit) => SMALL[Number(digit)]).join(' ')}`
    : '';
  return `${wholeInWords(Number(whole))}${point}`;
}

// --- Hours ------------------------------------------------------------------------------

type DayPart = 'night' | 'morning' | 'afternoon' | 'evening';

const dayPart = (hour24: number): DayPart =>
  hour24 < 4 || hour24 >= 20
    ? 'night'
    : hour24 < 12
      ? 'morning'
      : hour24 < 16
        ? 'afternoon'
        : 'evening';

function clockInEnglish(hour: number, minute: number, half: 'am' | 'pm'): string {
  const hour24 = (hour % 12) + (half === 'pm' ? 12 : 0);
  if (minute === 0 && hour24 === 0) return 'midnight';
  if (minute === 0 && hour24 === 12) return 'twelve noon';
  const minutes =
    minute === 0 ? '' : minute < 10 ? ` oh ${SMALL[minute]}` : ` ${wholeInWords(minute)}`;
  const part = dayPart(hour24);
  return `${SMALL[hour]}${minutes} ${part === 'night' ? 'at night' : `in the ${part}`}`;
}

// --- Dates ------------------------------------------------------------------------------

/** "Tue, 29 Dec" and its forms in the other languages, to be said "Tuesday, 29 December". */
const fullDates = new Map<string, (text: string) => string>();

function datesInFull(locale: string): (text: string) => string {
  const known = fullDates.get(locale);
  if (known) return known;
  const names = (type: 'weekday' | 'month', length: 'short' | 'long'): string[] => {
    const format = new Intl.DateTimeFormat(`${locale}-IN`, {
      day: 'numeric',
      [type]: length,
      timeZone: 'UTC',
    });
    return Array.from({ length: type === 'month' ? 12 : 7 }, (_, n) => {
      const day = type === 'month' ? Date.UTC(2026, n, 15) : Date.UTC(2026, 0, 4 + n);
      return format.formatToParts(day).find((part) => part.type === type)?.value ?? '';
    });
  };
  const full = new Map<string, string>();
  const oneOf = (type: 'weekday' | 'month'): string => {
    const [short, long] = [names(type, 'short'), names(type, 'long')];
    short.forEach((name, n) => full.set(name, long[n] ?? name));
    return short.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  };
  const [weekday, month] = [oneOf('weekday'), oneOf('month')];
  // Only beside the day of the month: "मंगल" and "May" are words as well.
  const date = new RegExp(
    `(?<![\\p{L}\\p{M}])(?:(${weekday})(,?\\s+))?` +
      `(?:(\\p{Nd}{1,2}\\s+)(${month})|(${month})(\\s+\\p{Nd}{1,2}))` +
      `(?:(,\\s+)(${weekday}))?(?![\\p{L}\\p{M}])`,
    'gu',
  );
  /** "Thu 9 am": a day beside an hour. */
  const dayAndHour = new RegExp(
    `(?<![\\p{L}\\p{M}])(${weekday})(?=,?\\s+\\d{1,2}(?::\\d{2})?\\s*[ap]\\.?m)`,
    'giu',
  );
  const inFull = (text: string): string =>
    text
      .replace(date, (_, ...found: Array<string | undefined>) =>
        found
          .slice(0, 8)
          .map((piece) => (piece === undefined ? '' : (full.get(piece) ?? piece)))
          .join(''),
      )
      .replace(dayAndHour, (day: string) => full.get(day) ?? day);
  fullDates.set(locale, inFull);
  return inFull;
}

// --- The nine Indian languages -----------------------------------------------------------

interface Words {
  /** night, morning, afternoon, evening */
  parts: Readonly<Record<DayPart, string>>;
  /** The hour with its word: "5 बजे". */
  clock: (time: string, wordFollows: boolean) => string;
  kmh: (figure: string) => string;
  km: string;
  m: string;
  /** Telugu alone writes these two in another form at the end of a sentence. */
  last?: { km: string; m: string };
  celsius: string;
  mgm3: (figure: string) => string;
  percent: (figure: string) => string;
  mm: string;
  /** Between the two figures of a range: "1.8 से 2.1". */
  to: string;
}

const WORDS: Readonly<Record<string, Words>> = {
  hi: {
    parts: { night: 'रात', morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम' },
    clock: (time) => `${time} बजे`,
    kmh: (n) => `${n} किलोमीटर प्रति घंटा`,
    km: 'किलोमीटर',
    m: 'मीटर',
    celsius: 'डिग्री सेल्सियस',
    mgm3: (n) => `${n} मिलीग्राम प्रति घन मीटर`,
    percent: (n) => `${n} प्रतिशत`,
    mm: 'मिलीमीटर',
    to: ' से ',
  },
  mr: {
    parts: { night: 'रात्री', morning: 'सकाळी', afternoon: 'दुपारी', evening: 'संध्याकाळी' },
    clock: (time) => time,
    kmh: (n) => `ताशी ${n} किलोमीटर`,
    km: 'किलोमीटर',
    m: 'मीटर',
    celsius: 'अंश सेल्सिअस',
    mgm3: (n) => `${n} मिलिग्रॅम प्रति घनमीटर`,
    percent: (n) => `${n} टक्के`,
    mm: 'मिलिमीटर',
    to: ' ते ',
  },
  bn: {
    parts: { night: 'রাত', morning: 'সকাল', afternoon: 'দুপুর', evening: 'সন্ধ্যা' },
    clock: (time) => (time.includes(':') ? time : `${time}টা`),
    kmh: (n) => `ঘণ্টায় ${n} কিলোমিটার`,
    km: 'কিলোমিটার',
    m: 'মিটার',
    celsius: 'ডিগ্রি সেলসিয়াস',
    mgm3: (n) => `প্রতি ঘনমিটারে ${n} মিলিগ্রাম`,
    percent: (n) => `${n} শতাংশ`,
    mm: 'মিলিমিটার',
    to: ' থেকে ',
  },
  ta: {
    parts: { night: 'இரவு', morning: 'காலை', afternoon: 'மதியம்', evening: 'மாலை' },
    clock: (time) => `${time} மணி`,
    kmh: (n) => `மணிக்கு ${n} கிலோமீட்டர்`,
    km: 'கிலோமீட்டர்',
    m: 'மீட்டர்',
    celsius: 'டிகிரி செல்சியஸ்',
    mgm3: (n) => `ஒரு கன மீட்டருக்கு ${n} மில்லிகிராம்`,
    percent: (n) => `${n} சதவீதம்`,
    mm: 'மில்லிமீட்டர்',
    to: ' முதல் ',
  },
  te: {
    parts: { night: 'రాత్రి', morning: 'ఉదయం', afternoon: 'మధ్యాహ్నం', evening: 'సాయంత్రం' },
    clock: (time, wordFollows) => `${time} ${wordFollows ? 'గంటల' : 'గంటలు'}`,
    kmh: (n) => `గంటకు ${n}`,
    km: 'కిలోమీటర్ల',
    m: 'మీటర్ల',
    last: { km: 'కిలోమీటర్లు', m: 'మీటర్లు' },
    celsius: 'డిగ్రీల సెల్సియస్',
    mgm3: (n) => `ఘనపు మీటరుకు ${n} మిల్లీగ్రాములు`,
    percent: (n) => `${n} శాతం`,
    mm: 'మిల్లీమీటర్ల',
    to: ' నుంచి ',
  },
  ml: {
    parts: { night: 'രാത്രി', morning: 'രാവിലെ', afternoon: 'ഉച്ചയ്ക്ക്', evening: 'വൈകുന്നേരം' },
    clock: (time) => `${time} മണി`,
    kmh: (n) => `മണിക്കൂറിൽ ${n} കിലോമീറ്റർ`,
    km: 'കിലോമീറ്റർ',
    m: 'മീറ്റർ',
    celsius: 'ഡിഗ്രി സെൽഷ്യസ്',
    mgm3: (n) => `ഒരു ഘനമീറ്ററിൽ ${n} മില്ലിഗ്രാം`,
    percent: (n) => `${n} ശതമാനം`,
    mm: 'മില്ലിമീറ്റർ',
    to: ' മുതൽ ',
  },
  kn: {
    parts: { night: 'ರಾತ್ರಿ', morning: 'ಬೆಳಿಗ್ಗೆ', afternoon: 'ಮಧ್ಯಾಹ್ನ', evening: 'ಸಂಜೆ' },
    clock: (time) => `${time} ಗಂಟೆ`,
    kmh: (n) => `ಗಂಟೆಗೆ ${n} ಕಿಲೋಮೀಟರ್`,
    km: 'ಕಿಲೋಮೀಟರ್',
    m: 'ಮೀಟರ್',
    celsius: 'ಡಿಗ್ರಿ ಸೆಲ್ಸಿಯಸ್',
    mgm3: (n) => `ಒಂದು ಘನ ಮೀಟರ್‌ಗೆ ${n} ಮಿಲಿಗ್ರಾಂ`,
    percent: (n) => `ಶೇಕಡಾ ${n}`,
    mm: 'ಮಿಲಿಮೀಟರ್',
    to: ' ರಿಂದ ',
  },
  gu: {
    parts: { night: 'રાત્રે', morning: 'સવારે', afternoon: 'બપોરે', evening: 'સાંજે' },
    clock: (time) => time,
    kmh: (n) => `કલાકે ${n} કિલોમીટર`,
    km: 'કિલોમીટર',
    m: 'મીટર',
    celsius: 'ડિગ્રી સેલ્સિયસ',
    mgm3: (n) => `ઘન મીટર દીઠ ${n} મિલિગ્રામ`,
    percent: (n) => `${n} ટકા`,
    mm: 'મિલીમીટર',
    to: ' થી ',
  },
  or: {
    parts: { night: 'ରାତି', morning: 'ସକାଳ', afternoon: 'ଅପରାହ୍ନ', evening: 'ସନ୍ଧ୍ୟା' },
    clock: (time) => (time.includes(':') ? time : `${time}ଟା`),
    kmh: (n) => `ଘଣ୍ଟାକୁ ${n} କିଲୋମିଟର`,
    km: 'କିଲୋମିଟର',
    m: 'ମିଟର',
    celsius: 'ଡିଗ୍ରୀ ସେଲସିୟସ',
    mgm3: (n) => `ଘନ ମିଟର ପିଛା ${n} ମିଲିଗ୍ରାମ`,
    percent: (n) => `${n} ପ୍ରତିଶତ`,
    mm: 'ମିଲିମିଟର',
    to: ' ରୁ ',
  },
};

// --- Putting it together -------------------------------------------------------------------

const FIGURE = String.raw`\d[\d,]*(?:\.\d+)?`;
/** One figure, or two with "to" or a dash between them: "1.8 to 2.1", "5–7". */
const RANGE = String.raw`(${FIGURE})(?:\s*(?:–|—|-|to)\s*(${FIGURE}))?`;
const before = (unit: string): RegExp => new RegExp(`${RANGE}\\s*${unit}`, 'gu');
const NOT_A_LETTER = String.raw`(?![\p{L}\p{N}])`;

const CLOCK = new RegExp(
  String.raw`\b(\d{1,2})(?::(\d{2}))?(?:\s*(?:–|—|-)\s*(\d{1,2})(?::(\d{2}))?)?\s*(a\.m\.|p\.m\.|[ap]m)(?![\p{L}])`,
  'giu',
);
/** "10 am – 12 pm" */
const BETWEEN_HOURS = /(\d\s*(?:a\.m\.|p\.m\.|[ap]m))\s*[–—-]\s*(?=\d)/gi;
const KMH = before(String.raw`(?:km\/h|kmph|kph)${NOT_A_LETTER}`);
const MGM3 = before(String.raw`mg\/m(?:³|3)`);
const CELSIUS = before(String.raw`°\s?C${NOT_A_LETTER}`);
const PERCENT = before('%');
const unitOf = (unit: string): RegExp => new RegExp(`${RANGE}\\s*${unit}${NOT_A_LETTER}`, 'gu');
const [KM, MM, M] = ['km', 'mm', 'm'].map(unitOf) as [RegExp, RegExp, RegExp];
/** Numbers to ring: heard digit by digit, or nobody can dial them. */
const TO_RING = new RegExp(
  String.raw`(^|[^\d.,])(${RESCUE_CONTACTS.coastGuard}|${RESCUE_CONTACTS.national})(?![\d.,]*\d|\s*(?:km|m\b|%|°))`,
  'g',
);
/** A position is read out only as part of a rescue instruction. */
const POSITION = /\s*\(?-?\d{1,2}\.\d{2,}°?\s*[NS]?\s*,\s*-?\d{1,3}\.\d{2,}°?\s*[EW]?\)?/g;

function inEnglish(text: string): string {
  const amount = (one: string, many: string) => (_: string, from: string, to?: string) =>
    to
      ? `${numberInWords(from)} to ${numberInWords(to)} ${many}`
      : `${numberInWords(from)} ${Number(from) === 1 ? one : many}`;
  return text
    .replace(BETWEEN_HOURS, '$1 to ')
    .replace(CLOCK, (_, hour, minute, toHour, toMinute, half: string) => {
      const which = half.toLowerCase().startsWith('a') ? 'am' : 'pm';
      const last = clockInEnglish(
        Number(toHour ?? hour),
        Number((toHour ? toMinute : minute) ?? 0),
        which,
      );
      return toHour ? `${wholeInWords(Number(hour))} to ${last}` : last;
    })
    .replace(KMH, amount('kilometre per hour', 'kilometres per hour'))
    .replace(MGM3, amount('milligram per cubic metre', 'milligrams per cubic metre'))
    .replace(CELSIUS, amount('degree Celsius', 'degrees Celsius'))
    .replace(PERCENT, amount('per cent', 'per cent'))
    .replace(KM, amount('kilometre', 'kilometres'))
    .replace(MM, amount('millimetre', 'millimetres'))
    .replace(M, amount('metre', 'metres'))
    .replace(
      /\b(\d{1,3})\s*(?:h|hours?)\s+(\d{1,2})\s*(?:min|minutes?)\b/g,
      (_, h: string, m: string) =>
        `${numberInWords(h)} ${h === '1' ? 'hour' : 'hours'} and ${numberInWords(m)} ${m === '1' ? 'minute' : 'minutes'}`,
    )
    .replace(
      /\b(\d{1,3})\s*(?:h|hours?)\b/g,
      (_, h: string) => `${numberInWords(h)} ${h === '1' ? 'hour' : 'hours'}`,
    )
    .replace(
      /\b(\d{1,3})\s*(?:min|minutes?)\b/g,
      (_, m: string) => `${numberInWords(m)} ${m === '1' ? 'minute' : 'minutes'}`,
    )
    .replace(/\bVHF (\d+)\b/g, (_, channel: string) => `V H F channel ${numberInWords(channel)}`)
    .replace(/\bVHF\b/g, 'V H F')
    .replace(
      /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b\.?/g,
      (day) =>
        ({
          Mon: 'Monday',
          Tue: 'Tuesday',
          Wed: 'Wednesday',
          Thu: 'Thursday',
          Fri: 'Friday',
          Sat: 'Saturday',
          Sun: 'Sunday',
        })[day.replace('.', '')] ?? day,
    );
}

function inWordsOf(words: Words, text: string): string {
  const figures = (from: string, to?: string): string => (to ? `${from}${words.to}${to}` : from);
  const unit = (name: string) => (_: string, from: string, to?: string) =>
    `${figures(from, to)} ${name}`;
  /** Its form at the end of a sentence, where the language has one. */
  const ending =
    (kind: 'km' | 'm', name: string, figure: (n: string) => string = (n) => n) =>
    (match: string, from: string, to: string | undefined, at: number, all: string): string => {
      const follows = /^\s+[\p{L}]/u.test(all.slice(at + match.length));
      return `${figure(figures(from, to))} ${follows ? name : (words.last?.[kind] ?? name)}`;
    };
  return text
    .replace(BETWEEN_HOURS, `$1${words.to}`)
    .replace(
      CLOCK,
      (match, hour, minute, toHour, toMinute, half: string, at: number, all: string) => {
        const pm = half.toLowerCase().startsWith('p');
        const part = words.parts[dayPart((Number(hour) % 12) + (pm ? 12 : 0))];
        const time = (h: string, m?: string): string => (m && m !== '00' ? `${h}:${m}` : h);
        const both = figures(time(hour, minute), toHour ? time(toHour, toMinute) : undefined);
        return `${part} ${words.clock(both, /^\s+[\p{L}]/u.test(all.slice(at + match.length)))}`;
      },
    )
    .replace(
      KMH,
      words.last
        ? ending('km', words.km, words.kmh)
        : (_, from: string, to?: string) => words.kmh(figures(from, to)),
    )
    .replace(MGM3, (_, from: string, to?: string) => words.mgm3(figures(from, to)))
    .replace(CELSIUS, unit(words.celsius))
    .replace(PERCENT, (_, from: string, to?: string) => words.percent(figures(from, to)))
    .replace(KM, ending('km', words.km))
    .replace(MM, unit(words.mm))
    .replace(M, ending('m', words.m));
}

/** A tally for the eye, as a person would say it. The figure stays what it is. */
function asPeopleSay(text: string): string {
  return text
    .replace(
      /\bOfficial warnings active for this area: (\d+)\. Please follow them\./g,
      (_, n: string) =>
        n === '1'
          ? 'There is 1 official warning for this area. Please follow it.'
          : `There are ${n} official warnings for this area. Please follow them.`,
    )
    .replace(/\bOfficial warnings that concern this route: (\d+)\./g, (_, n: string) =>
      n === '1'
        ? '1 official warning concerns this route.'
        : `${n} official warnings concern this route.`,
    );
}

/** One sentence as it should sound. */
export function asSpoken(sentence: string, locale: string): string {
  const words = WORDS[locale];
  const dated = datesInFull(locale)(sentence);
  return (words ? inWordsOf(words, dated) : inEnglish(dated))
    .replace(TO_RING, (_, start: string, number: string) => `${start}${[...number].join(' ')}`)
    .replace(/\s*\/\s*/g, ' ')
    .replace(/[“”"]/g, '')
    .replace(/\s+([.,;:?!।])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Longer than this and some browsers stop a voice in the middle. */
const MAX_LETTERS = 180;

/** Sentences, and the halves of one that is very long. */
export function sentencesOf(text: string): string[] {
  // Only where a space follows: "0.8 m" is one figure.
  return text
    .replace(/([.!?।]["”’)]*)\s+/g, '$1\n')
    .split('\n')
    .map((sentence) => sentence.trim())
    .filter((sentence) => /[\p{L}\p{N}]/u.test(sentence))
    .flatMap((sentence) => {
      if (sentence.length <= MAX_LETTERS) return [sentence];
      const pieces: string[] = [];
      for (const piece of sentence.replace(/([,;:])\s+/g, '$1\n').split('\n')) {
        const last = pieces.at(-1);
        if (last !== undefined && last.length + piece.length < MAX_LETTERS) {
          pieces[pieces.length - 1] = `${last} ${piece}`;
        } else pieces.push(piece);
      }
      return pieces;
    });
}

/**
 * An official notice in its own words, from the name of who issued it to its area. It is
 * taken apart from the sentences around it, which hold the decision and "please follow
 * them": those are never shortened with it.
 */
const NOTICE = /[^\n.!?।“”]*:\s*“[^”]{12,}”(?:\s*\([^()\n]*\))?\.?/g;
/**
 * Nothing but notices. "I couldn't confirm whether this one affects you: IMD: “…”" is a
 * sentence of ours about a notice, and must never become "it still stands, follow it".
 */
const isNotice = (paragraph: string): boolean =>
  paragraph.replace(NOTICE, '').trim() === '' &&
  (paragraph.match(NOTICE) ?? []).every(
    (notice) => notice.slice(0, notice.indexOf('“')).split(':').length === 2,
  );

/** An official notice in English inside an answer in another language. */
const QUOTED = /“([^”]{12,})”/g;
const mostlyLatin = (text: string): boolean => {
  const letters = text.match(/\p{L}/gu) ?? [];
  return (
    letters.length > 0 &&
    letters.filter((l) => /\p{Script=Latin}/u.test(l)).length > letters.length * 0.8
  );
};

/** An answer as the parts a voice says one after another. */
export const spokenParts = (content: string, locale: string, rescue = false): SpokenPart[] =>
  spokenParagraphs(content, locale, rescue).flatMap(({ parts }) => parts);

/** The same, a list for each paragraph. A position is read out only for a rescue. */
export function spokenParagraphs(
  content: string,
  locale: string,
  rescue = false,
): SpokenParagraph[] {
  // Before it is cut into sentences: "டிச. 24" has a full stop that ends nothing.
  const dated = datesInFull(locale)(rescue ? content : content.replace(POSITION, ' '));
  const text = locale === 'en' ? asPeopleSay(dated) : dated;
  return spokenAnswer(text.replace(NOTICE, (notice) => `\n\n${notice.trim()}\n\n`))
    .split('\n\n')
    .map((paragraph) => {
      const written: Array<{ shown: string; locale: string }> = [];
      let from = 0;
      const quotes = [...paragraph.matchAll(QUOTED)];
      for (const quote of locale === 'en' ? [] : quotes) {
        if (!mostlyLatin(quote[1] ?? '')) continue;
        written.push(
          ...sentencesOf(paragraph.slice(from, quote.index)).map((shown) => ({ shown, locale })),
        );
        written.push(...sentencesOf(quote[1] ?? '').map((shown) => ({ shown, locale: 'en' })));
        from = quote.index + quote[0].length;
      }
      written.push(...sentencesOf(paragraph.slice(from)).map((shown) => ({ shown, locale })));
      return {
        kind: isStandingNote(paragraph)
          ? ('standing' as const)
          : isNotice(paragraph)
            ? ('notice' as const)
            : null,
        parts: written
          .map((part) => ({ ...part, text: asSpoken(part.shown, part.locale) }))
          .filter(({ text: said }) => /[\p{L}\p{N}]/u.test(said)),
      };
    })
    .filter(({ parts }) => parts.length > 0);
}

/** "Official warnings for this area: 1. Please follow them." at the end: how many sentences. */
function tallyAtEnd(parts: readonly SpokenPart[]): number {
  const isTally = (part: SpokenPart | undefined): boolean =>
    /^(?:[^:]+:\s*\d+|There (?:is|are) \d+ official warnings? for this area)[.।]$/u.test(
      part?.shown ?? '',
    );
  return isTally(parts.at(-2)) ? 2 : isTally(parts.at(-1)) ? 1 : 0;
}

/** For this long what was read out need not be read again for the same place. */
const REMEMBERED_MS = 10 * 60_000;

export interface ToSay {
  parts: SpokenPart[];
  /** The paragraphs among them, which count as heard once they were read to the end. */
  said: SpokenParagraph[];
  /** Something was left out that the listener has to be told of. */
  leftOut: boolean;
}

/**
 * What a conversation has read out already. The same missing checks stand under every
 * answer about a trip; heard after each follow-up they bury what was asked. The opening of
 * an answer, which holds the decision, is always said, and when anything is left out one
 * sentence says that the rest is as before. Everything is said again for another place,
 * after ten minutes, and when an answer has nothing new in it.
 *
 * With a danger in the answer the danger is said each time, and to follow the warning. Once
 * a notice was read out word for word, one sentence says that the same warning still stands,
 * and only while every notice of the answer is an old one. What closes the answer as it closed
 * the last one becomes "be careful, the rest is as before". Whatever comes before something
 * new, the decision among it, is said in full.
 */
export class SpokenMemory {
  private readonly heard = new Map<string, number>();

  private key({ parts, kind }: SpokenParagraph, place: string): string {
    // The standing note says the same of every place.
    return `${kind === 'standing' ? '' : place}|${parts.map(({ shown }) => shown).join(' ')}`;
  }

  toSay(
    paragraphs: readonly SpokenParagraph[],
    place: string,
    /** The words for what was heard before, given when the answer holds a danger. */
    danger: { notice: readonly SpokenPart[]; care: readonly SpokenPart[] } | null = null,
    now = Date.now(),
  ): ToSay {
    const known = (paragraph: SpokenParagraph): boolean =>
      now - (this.heard.get(this.key(paragraph, place)) ?? -Infinity) < REMEMBERED_MS;
    const all = paragraphs.filter(
      (one, index) => index === 0 || one.kind !== 'standing' || !known(one),
    );
    const flat = (some: readonly SpokenParagraph[]): SpokenPart[] =>
      some.flatMap(({ parts }) => parts);

    if (danger) {
      // The opening is said whatever it is.
      const notices = all.filter(({ kind }, index) => index > 0 && kind === 'notice');
      if (notices.length === 0 || !notices.every(known)) {
        return { parts: flat(all), said: all, leftOut: false };
      }
      // How many there are and to follow them, which the one sentence says as well.
      const tally = all[all.indexOf(notices[0]!) - 1];
      const counted = tally && known(tally) ? tallyAtEnd(tally.parts) : 0;
      // Only what stands after the last new thing. With nothing new, all of it was asked for.
      const lastNew = all.reduce((at, one, n) => (known(one) ? at : n), -1);
      const closing =
        lastNew < 0 ? [] : all.slice(lastNew + 1).filter((one) => !notices.includes(one));
      const parts = all.flatMap((one) => {
        if (one === notices[0]) return danger.notice;
        if (notices.includes(one) || closing.includes(one)) return [];
        return one === tally ? one.parts.slice(0, one.parts.length - counted) : one.parts;
      });
      return {
        parts: closing.length > 0 ? [...parts, ...danger.care] : [...parts],
        said: all.filter(
          (one) =>
            !notices.includes(one) && !closing.includes(one) && !(one === tally && counted > 0),
        ),
        leftOut: false,
      };
    }

    const fresh = all.filter((one, index) => index === 0 || !known(one));
    const [opening] = all;
    const nothingNew = fresh.length <= 1 && opening !== undefined && known(opening);
    const said = nothingNew ? all : fresh;
    return { parts: flat(said), said, leftOut: said.length < all.length };
  }

  /** Read to the end, so that it can count as heard. */
  remember(paragraphs: readonly SpokenParagraph[], place: string, now = Date.now()): void {
    for (const one of paragraphs) this.heard.set(this.key(one, place), now);
  }

  forget(): void {
    this.heard.clear();
  }
}
