import type { Timeframe } from './planner';
import { hasNativeWord } from './vocabulary';

/**
 * Turns "tomorrow morning", "tonight", "after two hours" or "ನಾಳೆ ಬೆಳಿಗ್ಗೆ"
 * into an absolute window on the fisherman's own clock.
 *
 * Deterministic on purpose: a model that gets a date wrong by a day gives a
 * perfectly fluent forecast for the wrong tide.
 */

export interface TimeWindow {
  fromIso: string;
  toIso: string;
  label: string;
}

export interface TimeExpression {
  timeframe: Timeframe;
  /** Set when the text named something finer than a whole day. */
  window: TimeWindow | null;
  /** False when the text named no time at all, so one may be inherited. */
  explicit: boolean;
  /** "The day after", "next day": counted from the day last talked about. */
  relativeDay?: boolean;
}

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Whole words in Latin script; word-initial stems in Indic scripts. */
interface Words {
  latin: RegExp;
  native: readonly string[];
}

// "kal" is also "yesterday" in Hindi; asked of a forecast it means tomorrow.
const DAY_AFTER: Words = {
  latin: /\b(day after tomorrow|parso|parson|naadiddu|nadiddu|ellundi|naalai marunaal)\b/,
  native: [
    'परसों',
    'परवा',
    'ನಾಡಿದ್ದು',
    'நாளை மறுநாள்',
    'ఎల్లుండి',
    'മറ്റന്നാൾ',
    'પરમ દિવસે',
    'পরশু',
    'ପଅରଦିନ',
  ],
};
/** Meaningful only next to the day already being talked about. */
const RELATIVE_DAY: Words = {
  latin: /\bday after(?! tomorrow)\b|\b(next|following) day\b/,
  native: [
    'अगले दिन',
    'दुसऱ्या दिवशी',
    'ಮರುದಿನ',
    'மறுநாள்',
    'మరుసటి రోజు',
    'പിറ്റേന്ന്',
    'બીજા દિવસે',
    'পরের দিন',
    'ପରଦିନ',
  ],
};
const TOMORROW: Words = {
  // With the spellings people really type.
  latin:
    /\b(tomorrow|tom+or+ow|tom+ar+ow|tom+or+o|tom+ar+o|tmrw|tmrow|tmr|kal|naalai|nalai|naale|nale|repu|udya|aavti ?kale|agamikal|kali)\b/,
  native: ['कल', 'उद्या', 'ನಾಳೆ', 'நாளை', 'రేపు', 'നാളെ', 'કાલે', 'આવતીકાલ', 'আগামীকাল', 'কাল', 'କାଲି'],
};
const TODAY: Words = {
  latin:
    /\b(today|aaj|ivattu|ivathu|indru|innaiku|innaikku|innikki|innikku|inniki|innu|eeroju|ee roju|ivala|aaje|aji)\b/,
  native: [
    'आज',
    'ಇಂದು',
    'ಇವತ್ತು',
    'இன்று',
    'இன்னைக்கு',
    'ఈరోజు',
    'ఈ రోజు',
    'నేడు',
    'ഇന്ന്',
    'આજે',
    'আজ',
    'ଆଜି',
  ],
};
const NOW: Words = {
  latin: /\b(right now|now|currently|at the moment|abhi|ippo|ippudu|ippol|eega|aata|ekhon)\b/,
  native: ['अभी', 'आता', 'ಈಗ', 'இப்போ', 'ఇప్పుడ', 'ഇപ്പോ', 'અત્યારે', 'હમણાં', 'এখন', 'ବର୍ତ୍ତମାନ'],
};
const COMING_DAYS: Words = {
  latin:
    /\b((next|coming) (few |two |three |2 |3 )?days?|this week|few days|3 days|three days|next week)\b/,
  native: [],
};

type DayPart = 'morning' | 'afternoon' | 'evening' | 'night';

/** Local clock hours; a night runs past midnight. */
const PART_HOURS: Readonly<Record<DayPart, readonly [number, number]>> = {
  morning: [4, 12],
  afternoon: [12, 17],
  evening: [16, 21],
  night: [18, 29],
};

const DAY_PARTS: ReadonlyArray<readonly [DayPart, Words]> = [
  [
    'night',
    {
      latin: /\b(tonight|night|raat|raatri|ratri|iravu|rathri)\b/,
      native: ['रात', 'ರಾತ್ರಿ', 'இரவு', 'రాత్రి', 'രാത്രി', 'રાત', 'রাত', 'ରାତି'],
    },
  ],
  [
    'evening',
    {
      latin:
        /\b(evening|shaam|sham|sanje|maalai|malai|saayantram|sayantram|vaikunneram|sandhyakali|sanj)\b/,
      native: [
        'शाम',
        'संध्याकाळ',
        'ಸಂಜೆ',
        'மாலை',
        'సాయంత్రం',
        'വൈകുന്നേര',
        'സന്ധ്യ',
        'સાંજ',
        'সন্ধ্যা',
        'ସନ୍ଧ୍ୟା',
      ],
    },
  ],
  [
    'afternoon',
    {
      latin: /\b(afternoon|noon|dopahar|dupari|madhyahna|madhyanam)\b/,
      native: ['दोपहर', 'दुपार', 'ಮಧ್ಯಾಹ್ನ', 'மதியம்', 'మధ్యాహ్నం', 'ഉച്ച', 'બપોર', 'দুপুর', 'ଅପରାହ୍ନ'],
    },
  ],
  [
    'morning',
    {
      latin:
        /\b(morning|dawn|subah|savere|beligge|belagge|kaalai|kalai|udayam|ravile|raavile|sakali|sakal|savare|savar|sokal|shokal)\b/,
      native: [
        'सुबह',
        'सवेर',
        'सकाळ',
        'ಬೆಳಿಗ್ಗೆ',
        'ಬೆಳಗ್ಗೆ',
        'காலை',
        'ఉదయం',
        'രാവിലെ',
        'સવાર',
        'সকাল',
        'ସକାଳ',
      ],
    },
  ],
];

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  an: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

/** "after two hours", "in 3 hours", "2 घंटे बाद", "2 ಗಂಟೆ ನಂತರ". */
const HOURS_AHEAD =
  /(?:\b(?:in|after|within)\s+(?:the next\s+)?)(\d{1,2}|one|an|two|three|four|five|six)\s*(?:hours?|hrs?)\b/;
const HOURS_AHEAD_NATIVE =
  /(\d{1,2})\s*(?:घंट|घण्ट|तास|ಗಂಟೆ|மணி|గంట|മണിക്കൂ|કલાક|ঘণ্টা|ঘন্টা|ଘଣ୍ଟା|ghante|ghanta|gante|mani neram|manikkoor)/;

function mentions(haystack: string, words: Words): boolean {
  return words.latin.test(haystack) || hasNativeWord(haystack, words.native);
}

/** True when the runtime knows this IANA zone. */
export function isTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Offset from UTC, in minutes, that `timezone` has at `at`. */
export function offsetMinutes(timezone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(at);
  const read = (type: string): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour'),
    read('minute'),
  );
  return Math.round((asUtc - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
}

export function parseTimeExpression(
  text: string,
  now = new Date(),
  timezone: string = DEFAULT_TIMEZONE,
): TimeExpression {
  const haystack = text.toLowerCase();

  const ahead = HOURS_AHEAD.exec(haystack) ?? HOURS_AHEAD_NATIVE.exec(haystack);
  const hours = ahead?.[1] ? (NUMBER_WORDS[ahead[1]] ?? Number(ahead[1])) : 0;
  if (hours >= 1 && hours <= 48) {
    const from = now.getTime() + hours * HOUR;
    return {
      timeframe: 'now',
      window: {
        fromIso: new Date(from).toISOString(),
        toIso: new Date(from + 6 * HOUR).toISOString(),
        label: `the 6 hours starting ${hours} ${hours === 1 ? 'hour' : 'hours'} from now`,
      },
      explicit: true,
    };
  }

  const dayAfter = mentions(haystack, DAY_AFTER);
  const tomorrow = !dayAfter && mentions(haystack, TOMORROW);
  const today = !dayAfter && !tomorrow && mentions(haystack, TODAY);
  const relativeDay = !dayAfter && !tomorrow && !today && mentions(haystack, RELATIVE_DAY);
  const comingDays = !dayAfter && !tomorrow && !relativeDay && mentions(haystack, COMING_DAYS);
  const part = comingDays
    ? null
    : (DAY_PARTS.find(([, words]) => mentions(haystack, words))?.[0] ?? null);

  if (comingDays) {
    return { timeframe: 'coming_days', window: null, explicit: true };
  }
  if (relativeDay) {
    // With nothing said before, "the next day" is tomorrow and "the day after"
    // the one after it. `applyFollowUp` counts from the earlier day instead.
    const index = /\bday after\b/.test(haystack) ? 2 : 1;
    return { ...dayExpression(index, part, now, timezone), relativeDay: true };
  }
  if (!part && !dayAfter) {
    return tomorrow
      ? { timeframe: 'tomorrow', window: null, explicit: true }
      : today
        ? { timeframe: 'today', window: null, explicit: true }
        : { timeframe: 'now', window: null, explicit: mentions(haystack, NOW) };
  }

  return dayExpression(dayAfter ? 2 : tomorrow ? 1 : 0, part, now, timezone);
}

/** The instant today began on the local clock. */
function localMidnight(now: Date, timezone: string): number {
  const offset = offsetMinutes(timezone, now) * 60_000;
  const local = new Date(now.getTime() + offset);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - offset;
}

/** How many days after today an earlier answer's window began. */
export function dayIndexOf(fromIso: string, now: Date, timezone = DEFAULT_TIMEZONE): number {
  return Math.max(0, Math.floor((Date.parse(fromIso) - localMidnight(now, timezone)) / DAY));
}

/** A whole day, or a part of one, `dayIndex` days from today. */
export function dayExpression(
  dayIndex: number,
  part: DayPart | null = null,
  now = new Date(),
  timezone: string = DEFAULT_TIMEZONE,
): TimeExpression {
  const midnight = localMidnight(now, timezone);
  const [startHour, endHour] = part ? PART_HOURS[part] : ([0, 24] as const);
  // "In the morning", asked in the afternoon, can only mean the next one.
  if (dayIndex === 0 && midnight + endHour * HOUR <= now.getTime()) {
    dayIndex = 1;
  }

  const dayName =
    ['today', 'tomorrow', 'the day after tomorrow'][dayIndex] ??
    new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(new Date(midnight + dayIndex * DAY + 12 * HOUR));
  const label =
    part === null
      ? dayName
      : part === 'night' && dayIndex === 0
        ? 'tonight'
        : dayIndex === 0
          ? `this ${part}`
          : dayIndex === 1
            ? `tomorrow ${part}`
            : `the ${part} of ${dayName}`;

  const start = midnight + dayIndex * DAY + startHour * HOUR;
  return {
    timeframe: dayIndex === 0 ? 'today' : dayIndex === 1 ? 'tomorrow' : 'coming_days',
    window: {
      // Never forecast the part of "this evening" that has already passed.
      fromIso: new Date(Math.max(start, dayIndex === 0 ? now.getTime() : start)).toISOString(),
      toIso: new Date(midnight + dayIndex * DAY + endHour * HOUR).toISOString(),
      label,
    },
    explicit: true,
  };
}
