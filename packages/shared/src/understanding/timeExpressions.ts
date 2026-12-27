import { asciiDigits, spokenNumbers } from './spokenNumbers';
import { hasNativeWord } from './vocabulary';

/** The days a question can be about, coarsely. */
export type Timeframe = 'now' | 'today' | 'tomorrow' | 'coming_days';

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

/** One of the times a question asked to compare. */
export interface TimeOption extends TimeWindow {
  /** It was over before the question was asked. */
  passed: boolean;
}

export interface TimeExpression {
  timeframe: Timeframe;
  /** Set when the text named something finer than a whole day. */
  window: TimeWindow | null;
  /** False when the text named no time at all, so one may be inherited. */
  explicit: boolean;
  /** "The day after", "next day": counted from the day last talked about. */
  relativeDay?: boolean;
  /** "Morning or evening?", "7 am or 3 pm": each of them. `window` covers them all. */
  options?: TimeOption[];
  /** One hour of the clock was named ("at 4 pm"), so the answer is for that hour. */
  atHour?: boolean;
  /** The hour named today was already over, so this is tomorrow's. */
  rolled?: boolean;
  /** "An hour later": counted from the time last talked about. */
  shiftHours?: number;
  /** A time was named but no day, so the day last talked about may be kept. */
  dayImplied?: boolean;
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
    /\b(tomorrow|tom+or+ow|tom+ar+ow|tom+or+o|tom+ar+o|tmrw|tmrow|tmr|kal|naalai(kku)?|nalai|naale|nale|repu|udya|aavti ?kale|agamikal|kali)\b/,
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
        /\b(evening|shaam|sham|sanje|maalai(la)?|malai|saa?yangalam|saa?yankalam|saayantram|sayantram|vaikunneram|sandhyakali|sanj)\b/,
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
      latin: /\b(afternoon|noon|after lunch|lunch ?time|dopahar|dupari|madhyahna|madhyanam)\b/,
      native: ['दोपहर', 'दुपार', 'ಮಧ್ಯಾಹ್ನ', 'மதியம்', 'మధ్యాహ్నం', 'ഉച്ച', 'બપોર', 'দুপুর', 'ଅପରାହ୍ନ'],
    },
  ],
  [
    'morning',
    {
      latin:
        /\b(morning|dawn|subah|savere|beligge|belagge|kaalai(la)?|kalai(la)?|udayam|ravile|raavile|sakali|sakal|savare|savar|sokal|shokal)\b/,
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
  a: 1,
  an: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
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

// --- Clock times and several times at once ------------------------------------------

/**
 * "7 am", "4:30 pm", "6 baje", "4 மணிக்கு". An hour with nothing beside it is read
 * only after a word that makes it one ("at 4", "before 6"): "zone 2" is no time.
 */
const CLOCK = new RegExp(
  [
    String.raw`\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\b\.?|p\.?m\b\.?|o'?\s?clock\b|baje\b|gantege\b|gante ge\b|manikku\b|manikk\b|gantalaku\b|gantalak\b|vajta\b|vajata\b|vagye\b|vage\b|बजे|वाजत|वाजे|ಗಂಟೆಗೆ|மணிக்கு|గంటలకు|గంటకు|മണിക്ക്|വാഗ്യേ|વાગ્યે|વાગે|টায়|টার সময়|ଟାରେ|ଟା ବେଳେ)`,
    String.raw`\b(\d{1,2}):(\d{2})\b`,
    String.raw`\b(?:at|before|after|until|till|around)\s+(\d{1,2})(?![\d.:]|\s*(?:km|kilomet|nautical|hours?|hrs?|minutes?|mins?|days?|m\b|met|knots|%|boats?|people|fish|zones?|lit|ghant|gant|mani|am\b|pm\b|baje|o'?clock|बजे|घंट))`,
    String.raw`\b(\d{1,2})\s*(?:or|and|to|-|–)\s*(?=\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|a\.m|p\.m|baje|o'?clock)\b)`,
  ].join('|'),
  'gu',
);
const AFTER_WORD = /\b(after|from|since|past)\s+(about\s+|around\s+)?$/;
const AFTER_NEXT =
  /^\s*(के बाद|नंतर|നു ശേഷ|ശേഷം|க்கு மேல்|க்குப் பிறகு|பிறகு|తర్వాత|ನಂತರ|ಆದ ಮೇಲೆ|પછી|পরে|পর\b|ପରେ|ke baad|nantara|mele|pinne|piragu|tarvata|pachi|pore)/u;
const BEFORE_WORD = /\b(before|until|till|up ?to|by)\s+(about\s+|around\s+|the\s+|this\s+)?$/;
const BEFORE_NEXT =
  /^\s*(से पहले|तक|आधी|पर्यंत|മുമ്പ്|വരെ|முன்|வரை|ముందు|వరకు|ಮೊದಲು|ಒಳಗೆ|ವರೆಗೆ|ತನಕ|પહેલા|સુધી|আগে|পর্যন্ত|ପୂର୍ବରୁ|ପର୍ଯ୍ୟନ୍ତ|se pehle|tak\b|varege|tanaka|varai|munnadi|mundu|varaku|sudhi|agey?\b)/u;
const RANGE = /\bbetween\b|\bfrom\b.*\b(to|till|until)\b|\b(to|till|until|-|–)\b|\bse\b.*\btak\b/;
const CHOICE =
  /\b(or|vs|versus|and|ya|athava|athva|illa|illana|leda|allengil|atho|kimva|ki|naki|na)\b|[,/?]|या|किंवा|की |অথবা|নাকি|না |বা |அல்லது|இல்ல|లేదా|లేక|അല്ലെങ്കിൽ|അതോ|ಅಥವಾ|ಇಲ್ಲ|કે |અથવા|ନା |କିମ୍ବା/u;
/** Where "until evening" ends on the clock: the times said back in the answer. */
const UNTIL_HOUR: Readonly<Record<DayPart, number>> = {
  morning: 9,
  afternoon: 14,
  evening: 18,
  night: 21,
};

type Mark =
  | { is: 'day'; at: number; end: number; day: number }
  | { is: 'part'; at: number; end: number; part: DayPart; today: boolean }
  | {
      is: 'clock';
      at: number;
      end: number;
      hour: number;
      minute: number;
      half: 'am' | 'pm' | null;
    };

const isLetter = (char: string | undefined): boolean =>
  char !== undefined && /[\p{L}\p{M}\p{N}]/u.test(char);

/** Every place a word of the list begins, in Latin letters or its own script. */
function places(text: string, { latin, native }: Words): Array<{ at: number; end: number }> {
  const found = [...text.matchAll(new RegExp(latin.source, 'gu'))].map((match) => ({
    at: match.index,
    end: match.index + match[0].length,
  }));
  for (const word of native) {
    for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
      if (!isLetter(text[at - 1])) found.push({ at, end: at + word.length });
    }
  }
  return found;
}

function readMarks(text: string): Mark[] {
  const marks: Mark[] = [
    ...[DAY_AFTER, TOMORROW, TODAY].flatMap((words, index) =>
      places(text, words).map((place) => ({ is: 'day' as const, day: 2 - index, ...place })),
    ),
    ...DAY_PARTS.flatMap(([part, words]) =>
      places(text, words).map((place) => ({
        is: 'part' as const,
        part,
        today:
          text.slice(place.at, place.end) === 'tonight' ||
          /\bthis\s+$/.test(text.slice(0, place.at)),
        ...place,
      })),
    ),
    ...[...text.matchAll(CLOCK)].flatMap((match) => {
      const hour = Number(match[1] ?? match[4] ?? match[6] ?? match[7]);
      const minute = Number(match[2] ?? match[5] ?? 0);
      const after = (match[3] ?? '').replace(/\W/g, '');
      if (hour > 24 || minute > 59) return [];
      return [
        {
          is: 'clock' as const,
          at: match.index + (/^\D*/.exec(match[0])?.[0].length ?? 0),
          end: match.index + match[0].trimEnd().length,
          hour,
          minute,
          half: after === 'am' ? ('am' as const) : after === 'pm' ? ('pm' as const) : null,
        },
      ];
    }),
  ];
  // "Day after tomorrow" holds "tomorrow": the longer of two that overlap is meant.
  return marks
    .filter(
      (mark) =>
        !marks.some(
          (other) =>
            other !== mark &&
            other.at <= mark.at &&
            other.end >= mark.end &&
            other.end - other.at > mark.end - mark.at,
        ),
    )
    .sort((a, b) => a.at - b.at)
    .filter((mark, index, all) => index === 0 || mark.at >= (all[index - 1] as Mark).end);
}

/** The hour meant on a 24-hour clock; past 24 for "2 at night". */
function hourOf(
  clock: Extract<Mark, { is: 'clock' }>,
  part: DayPart | null,
  passedAt: number | null,
): number {
  const { hour, minute, half } = clock;
  const time = (h: number): number => h + minute / 60;
  if (hour > 12) return time(hour);
  const twelve = hour % 12;
  if (half) return time(half === 'am' ? twelve : twelve + 12);
  if (part === 'morning') return time(twelve);
  if (part === 'afternoon' || part === 'evening') return time(twelve + 12);
  if (part === 'night') return time(twelve >= 6 ? twelve + 12 : twelve + 24);
  // Nothing says which half of the day: 5 to 11 is the morning, unless that is over.
  if (twelve >= 5) return time(passedAt !== null && passedAt >= twelve ? twelve + 12 : twelve);
  return time(twelve + 12);
}

const clockWords = (hour: number): string => {
  const h = Math.floor(hour) % 24;
  const minutes = Math.round((hour % 1) * 60);
  return `${h % 12 === 0 ? 12 : h % 12}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
};

/**
 * Clock times, and more than one time in a question. Null when the text names at
 * most one plain day or part of a day: the reading below covers those.
 */
function readSeveral(
  raw: string,
  now: Date,
  timezone: string,
  defaultDay: number,
): TimeExpression | null {
  const text = asciiDigits(raw);
  const marks = readMarks(text);
  const days = marks.filter((mark) => mark.is === 'day');
  const clocks = marks.filter((mark) => mark.is === 'clock');
  // "4 in the evening": the part says which half of the day, and is no time of its own.
  const beside = new Map<Mark, DayPart>();
  for (const clock of clocks) {
    const part = marks.find((mark) => {
      if (mark.is !== 'part' || [...beside.values()].length > clocks.length) return false;
      const between =
        mark.at > clock.at ? text.slice(clock.end, mark.at) : text.slice(mark.end, clock.at);
      return between.length <= 14 && !CHOICE.test(between);
    });
    if (part?.is === 'part') beside.set(clock, part.part);
  }
  const usedParts = new Set(beside.values());
  const units = marks.filter(
    (mark): mark is Exclude<Mark, { is: 'day' }> =>
      mark.is === 'clock' ||
      (mark.is === 'part' && !(clocks.length > 0 && usedParts.has(mark.part))),
  );
  const bounded = (unit: Mark): 'after' | 'before' | null => {
    const [head, tail] = [text.slice(0, unit.at), text.slice(unit.end)];
    if (AFTER_WORD.test(head) || AFTER_NEXT.test(tail)) return 'after';
    return BEFORE_WORD.test(head) || BEFORE_NEXT.test(tail) ? 'before' : null;
  };

  const midnight = localMidnight(now, timezone);
  const hourNow = (now.getTime() - midnight) / HOUR;
  const at = (day: number, hour: number): string =>
    new Date(midnight + day * DAY + hour * HOUR).toISOString();
  const named = (day: number): string =>
    ['today', 'tomorrow', 'the day after tomorrow'][day] ??
    new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(new Date(midnight + day * DAY + 12 * HOUR));
  const frame = (day: number): Timeframe =>
    day <= 0 ? 'today' : day === 1 ? 'tomorrow' : 'coming_days';
  const across = (options: TimeOption[]): TimeWindow => {
    const open = options.filter((option) => !option.passed);
    const of = open.length > 0 ? open : options;
    return {
      fromIso: of.reduce((a, b) => (a.fromIso < b.fromIso ? a : b)).fromIso,
      toIso: of.reduce((a, b) => (a.toIso > b.toIso ? a : b)).toIso,
      label: of.map(({ label }) => label).join(' or '),
    };
  };

  if (units.length === 0) {
    const several = [...new Set(days.map(({ day }) => day))];
    if (several.length < 2) return null;
    const options = several.map((day): TimeOption => {
      const { window } = dayExpression(day, null, now, timezone);
      return { ...(window as TimeWindow), passed: false };
    });
    return {
      timeframe: frame(Math.min(...several)),
      window: across(options),
      options,
      explicit: true,
    };
  }
  const only = units.length === 1 ? units[0] : null;
  if (only?.is === 'part' && bounded(only) !== 'before') return null;

  let implied = false;
  const dayOf = (unit: Exclude<Mark, { is: 'day' }>): { day: number; stated: boolean } => {
    if (unit.is === 'part' && unit.today) return { day: 0, stated: true };
    const before = days.filter((mark) => mark.at < unit.at).at(-1);
    const own = before ?? (days.length === 1 || units.length === 1 ? days[0] : undefined);
    if (own) return { day: own.day, stated: true };
    implied = true;
    return { day: defaultDay, stated: false };
  };

  const [first, second] = units;
  const between = first && second ? text.slice(first.end, second.at) : '';
  if (first && second && units.length === 2 && !/\bor\b/.test(between) && RANGE.test(text)) {
    // "Between 6 and 9 am", "from 10 at night to 4": one stretch, past midnight if need be.
    const { day } = dayOf(first);
    const edge = (unit: typeof first, end: boolean): number =>
      unit.is === 'clock'
        ? hourOf(unit, beside.get(unit) ?? null, null)
        : end
          ? PART_HOURS[unit.part][1]
          : PART_HOURS[unit.part][0];
    const [start, stop] = [edge(first, false), edge(second, true)];
    const to = stop <= start ? stop + 24 : stop;
    const from = day === 0 ? Math.max(start, hourNow) : start;
    if (from < to) {
      return {
        timeframe: frame(day),
        window: {
          fromIso: at(day, from),
          toIso: at(day, to),
          label: `${named(day)} between ${clockWords(start)} and ${clockWords(to)}`,
        },
        explicit: true,
        ...(implied ? { dayImplied: true } : {}),
      };
    }
  }

  const read = units.map((unit) => {
    const { day, stated } = dayOf(unit);
    if (unit.is === 'part') {
      const until = bounded(unit) === 'before';
      const [start, end] = until ? [0, UNTIL_HOUR[unit.part]] : PART_HOURS[unit.part];
      const name = unit.part === 'night' && day === 0 ? 'tonight' : `${unit.part}`;
      return {
        day,
        stated,
        start,
        end,
        hour: false,
        label: until
          ? `until ${clockWords(end)} ${named(day)}`
          : day === 0
            ? name === 'tonight'
              ? name
              : `this ${name}`
            : day === 1
              ? `tomorrow ${name}`
              : `the ${name} of ${named(day)}`,
      };
    }
    const bound = bounded(unit);
    const hour = hourOf(
      unit,
      beside.get(unit) ?? null,
      day === 0 && bound !== 'after' ? hourNow : null,
    );
    const end = bound === 'after' ? Math.max(24, Math.floor(hour) + 4) : bound ? hour : hour + 1;
    return {
      day,
      stated,
      start: bound === 'before' ? 0 : hour,
      end,
      hour: bound === null,
      label: `${bound ?? 'at'} ${clockWords(hour)} ${named(day)}`,
    };
  });
  const windows = read.map(({ day, start, end, label }): TimeOption => {
    const passed = day === 0 && end <= hourNow;
    return {
      // What is left of it; the hour under way still counts.
      fromIso: at(day, day === 0 && !passed ? Math.max(start, Math.floor(hourNow)) : start),
      toIso: at(day, end),
      label,
      passed,
    };
  });

  const [one, oneRead] = [windows[0] as TimeOption, read[0] as (typeof read)[number]];
  if (windows.length === 1) {
    const rolled = one.passed;
    const day = oneRead.day + (rolled ? 1 : 0);
    const window: TimeWindow = rolled
      ? {
          fromIso: at(day, oneRead.start),
          toIso: at(day, oneRead.end),
          label: one.label.replace(/today$/, 'tomorrow'),
        }
      : { fromIso: one.fromIso, toIso: one.toIso, label: one.label };
    return {
      timeframe: frame(day),
      window,
      explicit: true,
      ...(oneRead.hour ? { atHour: true } : {}),
      ...(rolled && oneRead.stated ? { rolled: true } : {}),
      ...(implied ? { dayImplied: true } : {}),
    };
  }
  // Both over already and no day named: the next ones are meant.
  const all = windows.every(({ passed }) => passed) && implied;
  const options = all
    ? read.map(({ day, start, end, label }): TimeOption => ({
        fromIso: at(day + 1, start),
        toIso: at(day + 1, end),
        label: label.replace(/^this /, 'tomorrow ').replace(/today$/, 'tomorrow'),
        passed: false,
      }))
    : windows;
  const open = read.filter((_entry, index) => !options[index]?.passed);
  return {
    timeframe: frame(
      Math.min(...(open.length > 0 ? open : read).map(({ day }) => day)) + (all ? 1 : 0),
    ),
    window: across(options),
    options,
    explicit: true,
    ...(implied ? { dayImplied: true } : {}),
  };
}

/** "5 hours", "for 6 ghante": how long, said on its own or beside a start. */
export function readDuration(text: string): number | null {
  const match =
    /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\s*(?:-\s*)?(?:hours?|hrs?|ghante|ghanta|gante|mani neram|gantalu|manikkoor|kalak|taas)\b|(\d{1,2})\s*(?:घंट|घण्ट|तास|ಗಂಟೆ|மணி நேர|గంట|മണിക്കൂ|કલાક|ঘণ্ট|ঘন্ট|ଘଣ୍ଟ)/u.exec(
      spokenNumbers(text),
    );
  if (!match) return null;
  const word = match[1] ?? match[2] ?? '';
  const hours = NUMBER_WORDS[word] ?? Number(word);
  return hours >= 1 && hours <= 72 ? hours : null;
}

const HOURS_LATER =
  /\b(\d{1,2}|an?|one|two|three|four|five|six)\s*(?:hours?|hrs?)\s*(?:later|after that|afterwards|after)\b/;
const NEXT_HOURS =
  /\b(?:next|coming|within)\s+(?:the\s+next\s+)?(\d{1,2}|one|an|two|three|four|five|six)\s*(?:hours?|hrs?)\b/;

export function parseTimeExpression(
  text: string,
  now = new Date(),
  timezone: string = DEFAULT_TIMEZONE,
  /** The day meant when only an hour or a part of the day is named. */
  defaultDay = 0,
): TimeExpression {
  // "Good evening" is a greeting; "is morning good or evening" and "good morning or evening" are not.
  const haystack = spokenNumbers(text).replace(
    /\bgood (morning|afternoon|evening|night)\b(?! or\b)/g,
    ' ',
  );

  const later = HOURS_LATER.exec(haystack);
  if (later) {
    const shift = NUMBER_WORDS[later[1] ?? ''] ?? Number(later[1]);
    const from = now.getTime() + shift * HOUR;
    return {
      timeframe: 'now',
      window: {
        fromIso: new Date(from).toISOString(),
        toIso: new Date(from + HOUR).toISOString(),
        label: `${shift} ${shift === 1 ? 'hour' : 'hours'} from now`,
      },
      explicit: true,
      atHour: true,
      shiftHours: shift,
    };
  }
  const coming = NEXT_HOURS.exec(haystack);
  if (coming) {
    const span = NUMBER_WORDS[coming[1] ?? ''] ?? Number(coming[1]);
    return {
      timeframe: 'now',
      window: {
        fromIso: now.toISOString(),
        toIso: new Date(now.getTime() + span * HOUR).toISOString(),
        label: `the next ${span === 1 ? 'hour' : `${span} hours`}`,
      },
      explicit: true,
    };
  }
  const several = readSeveral(haystack, now, timezone, defaultDay);
  if (several) return several;

  const ahead = HOURS_AHEAD.exec(haystack) ?? HOURS_AHEAD_NATIVE.exec(asciiDigits(haystack));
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

  const implied = !dayAfter && !tomorrow && !today;
  return {
    ...dayExpression(
      // "Tonight" and "this evening" are today's, whatever day was talked about.
      dayAfter
        ? 2
        : tomorrow
          ? 1
          : /\b(tonight|this (morning|afternoon|evening))\b/.test(haystack)
            ? 0
            : today
              ? 0
              : defaultDay,
      part,
      now,
      timezone,
    ),
    ...(implied && part ? { dayImplied: true } : {}),
  };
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
