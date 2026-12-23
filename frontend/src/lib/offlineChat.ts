import {
  detectCapabilities,
  namesFishingZone,
  readQuestion,
} from '@saagardrishti/shared/dist/understanding';
import { durationText, type Capability } from '@saagardrishti/shared';

import type { Link } from '@/hooks/useConnection';
import { uiText, type Translate } from './i18n';
import { hoursAhead, warningEnded, type OfflineTrip } from './offlineTrip';
import { dayText } from './tripContext';

/**
 * What can be answered with no connection: questions about the saved trip, and that
 * nothing else can be. It reads the question with the same rules as the server and
 * answers from what is on the phone, with its time. It never says how the sea is.
 *
 * Loaded on its own, because those rules are large.
 */

/** "Saved", "last", "was": asked about what is kept, not about how things are now. */
const SAVED =
  /\b(saved?|last|latest|previous|was|were|selected|chosen|my (trip|route|zone|spot))\b|सहेज|सेव|पिछल|आखिर|आख़िर|थ[ाीे]|साठव|जतन|शेवट|मागील|होत[ाीे]|সংরক্ষ|সেভ|শেষ|ছিল|சேமி|கடைசி|இருந்த|సేవ్|భద్ర|చివరి|ఉండేది|ఉంది కదా|സേവ്|സൂക്ഷി|അവസാന|ആയിരുന്ന|ಉಳಿಸ|ಸೇವ್|ಕೊನೆಯ|ಹಿಂದಿನ|ಇತ್ತು|સાચવ|સેવ|છેલ્લ|હત[ોીું]|ସଞ୍ଚ|ସେଭ|ଶେଷ|ଥିଲା/iu;
const NETWORK =
  /\b(online|offline|internet|network|signal|connected|connection)\b|इंटरनेट|इंटरनेट|ऑनलाइन|ऑनलाईन|नेटवर्क|ইন্টারনেট|অনলাইন|নেটওয়ার্ক|இணைய|ஆன்லைன்|நெட்வொர்க்|ఇంటర్నెట్|ఆన్‌?లైన్|నెట్‌?వర్క్|ഇന്റർനെറ്റ്|ഓൺലൈൻ|നെറ്റ്‌?വർക്ക്|ಇಂಟರ್ನೆಟ್|ಆನ್‌?ಲೈನ್|ನೆಟ್‌?ವರ್ಕ್|ઇન્ટરનેટ|ઓનલાઇન|નેટવર્ક|ଇଣ୍ଟରନେଟ|ଅନଲାଇନ|ନେଟୱର୍କ/iu;
const UPDATED =
  /\bup-?dated?\b|\bhow old\b|अपडेट|অপডেট|আপডেট|அப்டேட்|புதுப்பி|అప్‌?డేట్|അപ്‌?ഡേറ്റ്|ಅಪ್‌?ಡೇಟ್|અપડેટ|ଅପଡେଟ/iu;
const TRIP =
  /\b(trip|route|way)\b|ट्रिप|यात्रा|रास्त|सफर|प्रवास|मार्ग|ট্রিপ|যাত্রা|পথ|பயண|வழி|ట్రిప్|ప్రయాణ|దారి|യാത്ര|വഴി|ಪ್ರಯಾಣ|ಟ್ರಿಪ್|ದಾರಿ|ટ્રિપ|સફર|રસ્ત|ଯାତ୍ରା|ଟ୍ରିପ|ବାଟ/iu;
const HARBOUR =
  /\b(harbou?r|port|leave from|leaving from|departure)\b|बंदर|বন্দর|துறைமுக|హార్బర్|ఓడరేవు|రేవు|തുറമുഖ|ഹാർബർ|ಬಂದರ|ಹಾರ್ಬರ್|બંદર|ବନ୍ଦର/iu;

const WARNINGS: readonly Capability[] = ['CHECK_OFFICIAL_WARNINGS', 'CHECK_LIGHTNING'];
const SEA: readonly Capability[] = [
  'CHECK_WEATHER',
  'CHECK_WAVES',
  'CHECK_FISHING_CONDITIONS',
  'CHECK_TIDES',
  'COMPARE_TIMES',
  'PLAN_RETURN_TIME',
];
const READINGS: readonly Capability[] = ['CHECK_WEATHER', 'CHECK_WAVES', 'CHECK_TIDES'];
const ZONES: readonly Capability[] = [
  'FIND_PFZ',
  'COMPARE_PFZ',
  'FIND_LESS_CROWDED_PFZ',
  'FIND_ZONES_TO_AVOID',
];

export interface OfflineFacts {
  link: Link;
  /** When anything was last read from the server. Null when that is not known. */
  lastAt: string | null;
  trip: OfflineTrip | null;
  locale: string;
  now?: number;
}

const most = (values: Array<number | null>): number | null => {
  const read = values.filter((value): value is number => value !== null);
  return read.length > 0 ? Math.max(...read) : null;
};

function weatherLine(trip: OfflineTrip, t: Translate, locale: string, now: number): string {
  if (!trip.forecast) return t('offForecastNone');
  const read = t('offForecast', { d: dayText(trip.forecast.readAt, locale, true) });
  const ahead = hoursAhead(trip, now).slice(0, 12);
  const wave = most(ahead.map(({ waveM }) => waveM));
  const wind = most(ahead.map(({ windKmh }) => windKmh));
  if (ahead.length === 0) return `${read}. ${t('offForecastOver')}`;
  return [
    `${read}.`,
    t('ocWeather', {
      w: wave === null ? '—' : wave.toFixed(1),
      v: wind === null ? '—' : Math.round(wind),
    }),
    t('offMayChange'),
  ].join(' ');
}

function warningLine(trip: OfflineTrip, t: Translate, locale: string, now: number): string {
  const { status, checkedAt, list } = trip.warnings;
  if (status === 'unavailable' || !checkedAt) return t('offWarnUnread');
  const read = `${t('offWarnAt', { d: dayText(checkedAt, locale, true) })}:`;
  if (list.length === 0) return `${read} ${t('offWarnNone')}`;
  const words = list.slice(0, 3).map((alert) => {
    const ended =
      warningEnded(alert, now) && alert.expiresAt
        ? ` (${t('offWarnEnded', { d: dayText(alert.expiresAt, locale, true) })})`
        : '';
    return `“${alert.headline}”${ended}`;
  });
  return `${read} ${words.join('; ')}. ${t('offLive')}`;
}

function zoneLine(trip: OfflineTrip, t: Translate, locale: string): string {
  const [option] = trip.held.assessment.options;
  const plan = option?.plan;
  return [
    ...(plan
      ? [
          t('ocDistance', {
            km: Math.round(plan.totalDistanceKm),
            h: plan.estimatedHours === null ? '—' : durationText(plan.estimatedHours, locale),
          }),
        ]
      : []),
    t('offRoute'),
  ].join(' ');
}

export function answerOffline(question: string, facts: OfflineFacts): string {
  const { link, lastAt, trip, locale, now = Date.now() } = facts;
  const t = uiText(locale);
  const state = t(link === 'server_down' ? 'offServer' : 'offTitle');
  const last = lastAt ? t('offLast', { d: dayText(lastAt, locale, true) }) : null;
  const say = (...parts: Array<string | null>): string => parts.filter(Boolean).join(' ');
  const cannot = (what: string): string => say(state, what, last);

  if (NETWORK.test(question)) return say(state, last);

  const asked = detectCapabilities(question);
  const has = (these: readonly Capability[]): boolean => asked.some((one) => these.includes(one));
  const kept = SAVED.test(question);
  const of = (line: (known: OfflineTrip) => string): string =>
    trip ? line(trip) : say(t('ocNoTrip'), state);
  const harbour = trip?.harbour?.properties.name ?? trip?.held.assessment.departure?.name ?? null;

  if (asked.includes('CHECK_CYCLONE')) {
    return kept ? of((known) => warningLine(known, t, locale, now)) : cannot(t('ocCyclone'));
  }
  if (has(WARNINGS)) {
    return kept ? of((known) => warningLine(known, t, locale, now)) : cannot(t('ocWarnings'));
  }
  // "When was this updated" asks for a time, and is no question about the sea.
  if (UPDATED.test(question) && !has(READINGS))
    return say(last ?? state, trip ? t('offRoute') : null);
  const aboutSea = has(SEA);
  if (kept && aboutSea && !asked.includes('CHECK_FISHING_CONDITIONS')) {
    return of((known) => weatherLine(known, t, locale, now));
  }
  if (kept && (TRIP.test(question) || namesFishingZone(question) || has(ZONES))) {
    return of((known) =>
      say(
        // The card shows them, but somebody being read to does not see the card.
        TRIP.test(question) ? warningLine(known, t, locale, now) : null,
        harbour ? t('ocHarbour', { name: harbour }) : null,
        zoneLine(known, t, locale),
      ),
    );
  }
  if (aboutSea) return cannot(t('ocSea'));
  // "Where is my departure harbour" is not "take me to a harbour".
  const leaving = /\b(departure|leav\w+)\b/i.test(question);
  if (HARBOUR.test(question) && (leaving || !asked.includes('RETURN_TO_SHORE'))) {
    return of(() => (harbour ? t('ocHarbour', { name: harbour }) : t('ocOther')));
  }
  const { kind } = readQuestion(question);
  if (trip && (kind === 'HOW_FAR' || kind === 'HOW_LONG')) {
    return zoneLine(trip, t, locale);
  }
  if (has(ZONES)) return cannot(t('ocZones'));
  return cannot(t('ocOther'));
}
