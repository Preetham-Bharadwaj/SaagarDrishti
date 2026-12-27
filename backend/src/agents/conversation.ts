import type {
  AgentFindings,
  Capability,
  CommunityReportCategory,
  GenesisChance,
  GenesisPeriod,
  OfficialPage,
  OutlookBasin,
  RiskLevel,
  SafetyAlert,
  SeaBasin,
} from '@saagardrishti/shared';
import {
  bearsOnTrip,
  decidesTrip,
  isSevereAlert,
  type LandHazard,
  askDeparture,
  describeSafetyAlert,
  durationText,
  byPfzWay,
  countryName,
  pfzInReach,
  pfzUsable,
  routeSentence,
  SAFETY_RULES,
  tripHours,
  safetyAction,
  safetyLimitation,
  seaOfPoint,
  seasIn,
  waveTrend,
  WAVE_THRESHOLDS_M,
  WIND_THRESHOLDS_KMH,
} from '@saagardrishti/shared';

import { boundaryTalk, zoneRestrictionLine } from './boundaryTalk';
import { satelliteDates } from './oceanDataAgent';
import {
  atHourLines,
  compareTimes,
  GAP_SENTENCE,
  hoursOf,
  limitLines,
  returnTime,
  windTurns,
} from './questionTalk';
import { genesisAhead } from '../datasources/imdOutlook';
import { windowFor, type AgentContext } from './types';
import { THUNDERSTORM_CODE } from './weatherAgent';
import { quoteExternal } from '../llm/grounding';
import {
  asksAboutOpenSeaWarnings,
  asksAboutPortWarnings,
  asksAboutRouteCrossing,
  asksEffectOn,
  asksForLeastTime,
  asksIfWorthIt,
  asksToFishHere,
  asksWhyBlocked,
} from '../llm/capabilities';
import { localText } from '../llm/localText';
import { plainVerdict, talk, type TalkKey } from '../llm/talkText';
import { checkRelevance } from '../services/answerRelevance';
import { matchShownZone } from '../services/conversationContext';
import { levelFrom } from '../services/riskService';
import { tripFrom, warnedAshore } from '../services/tripAssessment';
import {
  aroundZone,
  besideNearest,
  gainsNothing,
  gainsOver,
  noComparison,
  type TalkZone,
} from './zoneTalk';

/**
 * Answers a question the way a friend at the harbour would: the thing asked
 * first, in a few plain sentences, then only what changes the decision.
 *
 * Whole sentences from `talkText.ts` and retrieved figures only. So this is the
 * answer for a plain question, the fallback when no model answers, and the
 * safety lines around anything a model writes. All the rest of what was found
 * is in the message's details, not in the chat.
 */
export interface Talk {
  /** The verdict, warnings in force and which harbour this is for. Comes first. */
  lead: string[];
  /** What was asked. */
  answer: string[];
  /** Parts of `answer` that must survive a model's rewording. */
  keep: string[];
  /** What could not be checked, and what to watch for. Comes last. */
  notes: string[];
  /** Things asked for that these sentences do not cover. */
  rest: Capability[];
  /** What the answer lacked of what was asked, and an honest sentence was added for. */
  repaired?: string[];
}

type Zone = TalkZone & { recommended: boolean };

const withoutPlace = (line: string): string =>
  line
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.।])/g, '$1')
    .trim();

const isRough = (level: RiskLevel | undefined): boolean => level === 'high' || level === 'severe';

/**
 * Rain and wind asked about by name, in the words fishermen use: the answer then
 * starts with that, not with the waves.
 */
const RAIN =
  /\b(rain\w*|showers?|drizzle|male|baarish|barish|mazhai|mazha|varsham|vaana|paus|brishti|varsad)\b|ಮಳೆ|बारिश|वर्षा|पाऊस|বৃষ্টি|மழை|వర్షం|వాన|മഴ|વરસાદ|ବର୍ଷା/i;
const WIND =
  /\b(winds?|windy|gusts?|breeze|gale|gaali|hawa|hava|kaatru|kaattu|pavan|batas)\b|ಗಾಳಿ|हवा|वारा|বাতাস|காற்று|గాలి|കാറ്റ്|પવન|ପବନ/i;

const stormHour = (findings: AgentFindings) =>
  findings.weather?.hours.find((hour) => (hour.weatherCode ?? 0) >= THUNDERSTORM_CODE);

/** Whether the forecast says anything about thunder: MET Norway's does not. */
export const thunderRead = (findings: AgentFindings): boolean =>
  (findings.weather?.hours ?? []).some((hour) => hour.weatherCode !== null);

/**
 * Everything a calm reading needs but the coast's own bulletin: both forecasts,
 * the warnings feed and a cyclone feed, with nothing in force.
 */
function allButBulletinChecked(findings: AgentFindings): boolean {
  return (
    findings.marine?.summary.maxWaveHeightM != null &&
    findings.weather?.summary.maxWindSpeedKmh != null &&
    findings.risk?.incomplete === false &&
    findings.alertFeed?.status === 'checked' &&
    !(findings.alerts ?? []).some(bearsOnTrip) &&
    findings.cyclones?.length === 0
  );
}

/** The bulletin as well: unread, "looks good" would be an all-clear nobody gave. */
const everythingChecked = (findings: AgentFindings): boolean =>
  findings.bulletinsRead !== false && allButBulletinChecked(findings);

/**
 * The level the verdict is worded from. A calm forecast with a warning in
 * force, or a thunderstorm in it, is not worded as a good one.
 */
function spokenLevel(findings: AgentFindings): RiskLevel {
  const level = findings.risk?.level ?? 'unknown';
  const spoiled = (findings.alerts ?? []).some(bearsOnTrip) || stormHour(findings) !== undefined;
  return level === 'low' && spoiled ? 'moderate' : level;
}

const HAZARD_WORD: Readonly<Record<LandHazard, TalkKey>> = {
  fire: 'hzFire',
  flood: 'hzFlood',
  landslide: 'hzLandslide',
  avalanche: 'hzAvalanche',
  heat: 'hzHeat',
  cold: 'hzCold',
};

/** Two areas by name and the rest counted, so that no state is left out unsaid. */
function namedAreas(areas: readonly string[]): string {
  const more = areas.length - 2;
  return `${areas.slice(0, 2).map(quoteExternal).join(', ')}${more > 0 ? ` +${more}` : ''}`;
}

/**
 * Official warnings that do not decide the trip: about the land, about people, or
 * not understood. One sentence each, at most two; the rest, and those for another
 * place or day, are in Details and the Safety tab.
 */
function otherWarnings(
  findings: AgentFindings,
  say: (key: TalkKey, values?: Record<string, string | number>) => string,
): string[] {
  const lines = (findings.alerts ?? []).filter(isSevereAlert).flatMap((alert) => {
    const { relevance, hazard } = alert.reading ?? {};
    const area = namedAreas(alert.areas);
    if ((relevance === 'land' || relevance === 'personal') && hazard && area) {
      const values = { hazard: say(HAZARD_WORD[hazard]), area };
      return [say(relevance === 'land' ? 'landWarning' : 'personalWarning', values)];
    }
    if (relevance !== 'uncertain' && relevance !== 'land') return [];
    const words = quoteExternal(alert.headline).replace(/\.\s*$/, '');
    return [`${say('unclearWarning')} ${alert.issuedBy}: “${words}”${area ? ` (${area})` : ''}`];
  });
  return [...new Set(lines)].slice(0, MAX_QUOTED);
}

// --- Where and when -------------------------------------------------------------

const format = (locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat(`${locale}-IN-u-nu-latn`, { timeZone: 'Asia/Kolkata', ...options });

/** "6 pm", with the day when it is not today. */
function clock(iso: string, locale: string, minutes = false): string {
  const at = new Date(iso);
  const day = format('en', { dateStyle: 'short' });
  return format(locale, {
    hour: 'numeric',
    hour12: true,
    ...(minutes ? { minute: '2-digit' } : {}),
    ...(day.format(at) === day.format(new Date()) ? {} : { weekday: 'short' }),
  }).format(at);
}

function whenWords({ locale, plan }: AgentContext): string {
  const { label, fromIso, toIso } = windowFor(plan);
  if (label === 'the next 12 hours') return talk(locale, 'whenNow');
  if (label === 'today') return talk(locale, 'whenToday');
  if (label === 'tomorrow') return talk(locale, 'whenTomorrow');
  if (locale === 'en') {
    if (
      /^(tonight|this|today|tomorrow|the day after|at|after|before|until|between|on) ?/.test(label)
    ) {
      return label;
    }
    return `${/^the (next|\d)/.test(label) ? 'in' : 'on'} ${label}`;
  }
  const day = format(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  // A window that ends at midnight does not reach into the next day.
  const [first, last] = [new Date(fromIso), new Date(Date.parse(toIso) - 1)].map((at) =>
    day.format(at),
  );
  const hours = (Date.parse(toIso) - Date.parse(fromIso)) / 3_600_000;
  const date =
    first !== last
      ? `${first} – ${last}`
      : hours < 23
        ? `${first}, ${format(locale, { hour: 'numeric', hour12: true }).formatRange(new Date(fromIso), new Date(toIso))}`
        : `${first}`;
  return talk(locale, 'whenDate', { date });
}

/** The place in the fewest words: "New Mangalore Port", without the state. */
const placeName = (context: AgentContext): string | null =>
  (
    context.assumedPlace ??
    (context.client?.locationSource === 'manual' ? context.client.harbourName : null)
  )
    ?.split(',')[0]
    ?.trim() || null;

/** North, north-east and so on in words: compass letters are for charts. */
const direction = (locale: string, bearing: number | null): string =>
  bearing === null ? '' : talk(locale, `dir${((Math.round(bearing / 45) % 8) + 8) % 8}` as TalkKey);

// --- The sea ----------------------------------------------------------------------

function seaLevels(findings: AgentFindings): {
  waves: RiskLevel | null;
  wind: RiskLevel | null;
  gustsRead: boolean;
} {
  const wave = findings.marine?.summary.maxWaveHeightM;
  const { maxWindSpeedKmh: wind, maxWindGustKmh: gust } = findings.weather?.summary ?? {};
  const strongest = Math.max(wind ?? -1, gust ?? -1);
  return {
    waves:
      wave == null
        ? null
        : levelFrom(wave, [
            WAVE_THRESHOLDS_M.slight,
            WAVE_THRESHOLDS_M.moderate,
            WAVE_THRESHOLDS_M.rough,
          ]),
    wind:
      strongest < 0
        ? null
        : levelFrom(strongest, [
            WIND_THRESHOLDS_KMH.fresh,
            WIND_THRESHOLDS_KMH.strong,
            WIND_THRESHOLDS_KMH.gale,
          ]),
    gustsRead: gust != null,
  };
}

/** Says "calm" only when waves, wind and gusts were all read and all are low. */
function seaKey({ waves, wind, gustsRead }: ReturnType<typeof seaLevels>): TalkKey {
  if (waves === null && wind === null) return 'seaUnread';
  if (waves && isRough(waves)) return 'rough';
  if (wind && isRough(wind)) return 'strongWind';
  if (waves === null || wind === null) return 'seaPartly';
  if (waves === 'moderate') return 'choppy';
  if (wind === 'moderate') return 'windy';
  return gustsRead ? 'calm' : 'seaPartly';
}

/** Waves and wind are there to tell; "calm" is not, because gusts are not. */
const onlyGustsUnread = (findings: AgentFindings): boolean => {
  const levels = seaLevels(findings);
  return (
    seaKey(levels) === 'seaPartly' &&
    levels.waves !== null &&
    levels.wind !== null &&
    !levels.gustsRead
  );
};

/**
 * Low waves and wind, the storm and warning lists read and empty, and no gusts to
 * go by: worth telling as it is, though never as a calm sea.
 */
const lowButGustsUnread = (findings: AgentFindings): boolean => {
  const { waves, wind } = seaLevels(findings);
  return (
    onlyGustsUnread(findings) &&
    waves === 'low' &&
    wind === 'low' &&
    findings.alertFeed?.status === 'checked' &&
    !(findings.alerts ?? []).some(bearsOnTrip) &&
    findings.cyclones?.length === 0
  );
};

const isCalm = (findings: AgentFindings): boolean => seaKey(seaLevels(findings)) === 'calm';

/**
 * A calm sea, nothing known against it, and only the coast's bulletin unread, or the
 * gusts with it. The chat and the label above it are both worded from this.
 */
export const calmButForBulletin = (findings: AgentFindings): boolean =>
  findings.bulletinsRead === false &&
  !warnedAshore(findings) &&
  spokenLevel(findings) === 'low' &&
  ((allButBulletinChecked(findings) && isCalm(findings)) || lowButGustsUnread(findings)) &&
  stormHour(findings) === undefined &&
  otherWarnings(findings, (key) => key).length === 0;

/** The verdict in plain words, for the chat and for Details, from what was really read. */
export function verdictFor(locale: string, findings: AgentFindings): string {
  return plainVerdict(locale, spokenLevel(findings), {
    checked: everythingChecked(findings),
    calm: isCalm(findings),
  });
}

// --- Building the answer --------------------------------------------------------------

const ABOUT_ZONES: readonly Capability[] = [
  'FIND_PFZ',
  'COMPARE_PFZ',
  'FIND_LESS_CROWDED_PFZ',
  'FIND_ZONES_TO_AVOID',
];
const ABOUT_ROUTES: readonly Capability[] = [
  'PLAN_FISHING_ROUTE',
  'COMPARE_ROUTES',
  'RETURN_TO_SHORE',
  'TRAVEL_TIME',
];
/** Questions somebody acts on at sea, so missing official news has to be said. */
const BEFORE_LEAVING = new Set<Capability>([
  'CHECK_FISHING_CONDITIONS',
  'CHECK_CYCLONE',
  'CHECK_OFFICIAL_WARNINGS',
  'COMPARE_TIMES',
  'PLAN_RETURN_TIME',
  ...ABOUT_ZONES,
  ...ABOUT_ROUTES,
]);

/** "How is the sea near me?" is understood, and answered by the forecast. */
const ABOUT_THE_SEA =
  /\b(sea|ocean|conditions?|samudra\w*|samundar|kadal\w*|darya\w*)\b|समुद्र|समुंदर|সমুদ্র|সাগর|கடல்|సముద్ర|ಸಮುದ್ರ|കടൽ|കടല|દરિય|ସମୁଦ୍ର/i;
/** The same official words for the same coast, said again within a longer warning. */
const repeats = (line: string, other: string): boolean => {
  const read = (text: string) => /“(.*)”(.*)$/s.exec(text);
  const [, words = '', area = ''] = read(line) ?? [];
  const [, longer = '', sameArea = ''] = read(other) ?? [];
  return (
    words !== '' && area === sameArea && longer.length > words.length && longer.includes(words)
  );
};

const GREETING =
  /^(hi+|hello|hey|namaste|namaskar\w*|vanakkam|good (morning|afternoon|evening)|नमस्ते|नमस्कार|নমস্কার|வணக்கம்|నమస్కారం|నమస్తే|ನಮಸ್ಕಾರ|ನಮಸ್ತೆ|നമസ്കാരം|નમસ્તે|ନମସ୍କାର)[\s!.]*$/i;
const ACKNOWLEDGED = /^(ok(ay)?|thanks?|thank you|fine|alright|theek hai|sari|seri)[\s!.]*$/i;
/** Words that ask nothing. */
export const smallTalk = (question: string): 'hello' | 'okay' | null =>
  GREETING.test(question.trim()) ? 'hello' : ACKNOWLEDGED.test(question.trim()) ? 'okay' : null;

const WIND_OR_WAVES: ReadonlySet<string> = new Set(['wind_speed', 'wave_height']);
/**
 * From this round trip on, the travel time is said in the answer. It is a
 * threshold for mentioning the time, not a limit on how far a boat may go.
 */
const LONG_TRIP_HOURS = 4;
/** From here on "but the nearest is … away". A distance, never turned into hours. */
const FAR_KM = 30;
const MAX_QUOTED = 2;
const MAX_COMPARED = 3;
/** Their sentences name their own times, or have none. */
const OWN_TIMES: ReadonlySet<Capability> = new Set([
  'EXPLAIN_ALERT',
  'EXPLAIN_SOURCES',
  'EXPLAIN_LIMIT',
  'COMPARE_TIMES',
  'PLAN_RETURN_TIME',
]);

// --- Storms and IMD's outlook ---------------------------------------------------------

type Say = (key: TalkKey, values?: Record<string, string | number>) => string;

/** Each storm, and who reported it when that is not IMD. */
function cycloneLines(findings: AgentFindings, say: Say): string[] {
  const lines: string[] = [];
  for (const track of (findings.cyclones ?? []).slice(0, MAX_QUOTED)) {
    const name = quoteExternal(track.name);
    const km = track.nearestDistanceKm;
    lines.push(
      km === null ? say('cycloneFar', { name }) : say('cyclone', { name, d: km.toFixed(0) }),
    );
    // A storm without its own feed's name is from the list the answer was read from.
    const from = FROM_WHOM[track.sourceId ?? findings.cycloneSource ?? ''];
    if (from) lines.push(say(from));
    // Reports far apart are said to be, never averaged into one place.
    if (track.spreadKm != null && track.spreadKm >= 100) {
      lines.push(say('cyclonePlacesDiffer', { d: track.spreadKm.toFixed(0) }));
    }
  }
  return lines;
}

/** Who a storm's report is from, when it is not IMD's own. */
const FROM_WHOM: Readonly<Record<string, TalkKey>> = {
  'gdacs-cyclone': 'cycloneBackupFrom',
  'jtwc-warning': 'cycloneFromJtwc',
  'nasa-eonet': 'cycloneFromNasa',
};

const SYSTEM_SENTENCE = (strongest: string | null): TalkKey => {
  if (!strongest) return 'outlookNoSystem';
  if (/cyclonic storm/.test(strongest)) return 'outlookStorm';
  if (/depression/.test(strongest)) return 'outlookDepression';
  return 'outlookLow';
};

const CHANCE_SENTENCE: Readonly<Record<Exclude<GenesisChance, 'nil'>, TalkKey>> = {
  low: 'outlookChanceLow',
  moderate: 'outlookChanceModerate',
  high: 'outlookChanceHigh',
};
const CHANCE_ORDER: readonly GenesisChance[] = ['nil', 'low', 'moderate', 'high'];

/** "Sat, 26 Dec, 8:30 am", India time: an outlook's periods start and end at 03 UTC. */
const untilWords = (locale: string, iso: string): string =>
  format(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));

/** The seas an answer speaks of: the ones asked about, then the harbour's own. */
function seasFor(context: AgentContext): SeaBasin[] {
  const asked = context.plan.seaBasin ? seasIn(context.plan.seaBasin) : [];
  const own = context.location ? seaOfPoint(context.location) : null;
  return own && !asked.includes(own) ? [...asked, own] : asked;
}

/**
 * IMD's outlook for one sea: what lies there now and the highest chance ahead
 * of a depression forming, with its day. IMD's categories are kept as they are:
 * NIL is "not shown up to" a date, never "no chance"; a dash gives no figure and
 * is never read as NIL; days already past are not an outlook.
 */
function seaOutlook(locale: string, basin: OutlookBasin): string[] {
  const sea = talk(locale, basin.basin === 'arabian_sea' ? 'seaArabian' : 'seaBay');
  const seaIn = talk(locale, basin.basin === 'arabian_sea' ? 'seaArabianIn' : 'seaBayIn');
  const day = (iso: string): string =>
    format(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso));
  const lines = [talk(locale, SYSTEM_SENTENCE(basin.strongest), { sea, seaIn })];
  const ahead = genesisAhead(basin);
  const given = ahead.filter((period) => period.chance !== null);
  const top = given.reduce<GenesisPeriod | null>(
    (best, period) =>
      !best || CHANCE_ORDER.indexOf(period.chance!) > CHANCE_ORDER.indexOf(best.chance!)
        ? period
        : best,
    null,
  );
  // Every day a dash: no figure, which is never read as NIL.
  if (!top) return ahead.length > 0 ? [...lines, talk(locale, 'outlookNoFigures')] : lines;
  if (top.chance === 'nil') {
    // Up to the end of the last period IMD gave a figure for, and no further.
    lines.push(talk(locale, 'outlookChanceNil', { day: untilWords(locale, given.at(-1)!.to) }));
  } else {
    lines.push(talk(locale, CHANCE_SENTENCE[top.chance!], { day: day(top.from) }));
  }
  // Days IMD gave a dash for are said in Details ("not given"), never as NIL.
  return lines;
}

/**
 * IMD's outlook for the seas in question. An outlook too old to use is said to
 * be old; one not read is said not to be, for a sea that was asked about.
 */
function outlookLines(
  context: AgentContext,
  findings: AgentFindings,
  mode: 'sea' | 'local' | 'short',
): string[] {
  const { locale } = context;
  // "How will that affect Mangaluru?" is about the sea that was talked of; of the
  // place's own sea only what lies there now is said.
  const impact = asksEffectOn(context.question) && context.plan.seaBasin != null;
  const seas = impact ? seasIn(context.plan.seaBasin!) : seasFor(context);
  if (seas.length === 0) return [];
  const outlook = findings.outlook;
  if (!outlook) {
    if (findings.outlookStale) {
      return [
        talk(locale, 'outlookOld', { t: clock(findings.outlookStale.issuedAt, locale, true) }),
      ];
    }
    return context.plan.seaBasin
      ? [
          ...seasIn(context.plan.seaBasin).map((basin) =>
            talk(locale, 'outlookUnread', {
              sea: talk(locale, basin === 'arabian_sea' ? 'seaArabian' : 'seaBay'),
            }),
          ),
          talk(locale, 'outlookUnreadMeans'),
        ]
      : [];
  }
  const lines = seas.flatMap((sea) => {
    const basin = outlook.basins.find((entry) => entry.basin === sea);
    return basin
      ? seaOutlook(locale, basin)
      : [
          talk(locale, 'outlookUnread', {
            sea: talk(locale, sea === 'arabian_sea' ? 'seaArabian' : 'seaBay'),
          }),
        ];
  });
  // One sea of two can be missing from an outlook: that is not "nothing there".
  if (seas.some((sea) => !outlook.basins.some(({ basin }) => basin === sea))) {
    lines.push(talk(locale, 'outlookUnreadMeans'));
  }
  // When it was issued and how far it reaches are on the map's strip and in
  // Details: the answer says each date once.
  if (mode === 'local') lines.push(talk(locale, 'outlookNotCoast'));
  return lines;
}

/**
 * "Any low pressure in the Arabian Sea?": the storm reports and IMD's outlook
 * for the sea as a whole. No verdict, no forecast for a point, no harbour.
 */
function seaWideTalk(context: AgentContext, findings: AgentFindings): Talk {
  const { locale } = context;
  const say: Say = (key, values = {}) =>
    withoutPlace(talk(locale, key, { where: '', when: '', ...values }));
  const seas = seasIn(context.plan.seaBasin ?? 'both');
  // A storm over the other sea is not an answer about this one.
  const here: AgentFindings =
    findings.cyclones === undefined
      ? findings
      : {
          ...findings,
          cyclones: findings.cyclones.filter((track) => {
            const latest = track.observed.at(-1) ?? track.forecast[0];
            return !latest || seas.includes(seaOfPoint(latest.position));
          }),
        };
  // What is going on over the sea first, then what could not be checked, then
  // the one thing to do next.
  const lead = cycloneLines(here, say);
  const keep: string[] = [...outlookLines(context, here, 'sea')];
  if (here.cyclones === undefined) keep.push(say('cycloneUnreadShort'));
  // A backup list's "none" adds nothing to IMD's own outlook for the sea; a storm
  // it does list is said above, with who reported it.
  else if (here.cycloneSource !== 'imd-cyclone') keep.push(say('cycloneNotOfficial'));
  else if (here.cyclones.length === 0) keep.push(say('noCyclone'));
  keep.push(say('outlookAskHarbour'));
  return { lead, answer: [], keep, notes: [], rest: [] };
}

export function buildTalk(context: AgentContext, findings: AgentFindings): Talk {
  const { locale, plan } = context;
  const asked = new Set(plan.capabilities);
  const asksAny = (list: readonly Capability[]): boolean => list.some((entry) => asked.has(entry));
  const returning = asked.has('RETURN_TO_SHORE');
  const atSea = returning || context.client?.mode === 'sea';
  // "Which route has less risk?" is about the routes, not about going at all.
  // "Why can't I go?": the same judgement, made again from what was read just now.
  const explaining = asked.has('EXPLAIN_DECISION');
  const trip =
    (asked.has('CHECK_FISHING_CONDITIONS') || explaining) &&
    !returning &&
    (plan.fishingTrip !== undefined || !asksAny(ABOUT_ROUTES));

  if (!context.location && plan.seaBasin) return seaWideTalk(context, findings);

  const place = placeName(context);
  const where = place ? talk(locale, 'near', { place }) : talk(locale, 'nearYou');
  const when = whenWords(context);
  // Which sentence each line is, so that the answer can be checked against the question.
  const keyOf = new Map<string, TalkKey>();
  const say = (key: TalkKey, values: Record<string, string | number> = {}): string => {
    const line = talk(locale, key, { where, when, ...values });
    keyOf.set(line, key);
    return line;
  };

  const lead: string[] = [];
  const answer: string[] = [];
  const keep: string[] = [];
  const notes: string[] = [];
  const signs: string[] = [];
  const rest: Capability[] = [];
  const issue = (code: string) => context.safety?.issues.find((entry) => entry.code === code);

  // --- The verdict, whenever it decides the matter --------------------------------
  const level = spokenLevel(findings);
  const warned = new Map<string, string>();
  const deciding = (findings.alerts ?? []).filter(decidesTrip);
  for (const alert of deciding) {
    const headline = quoteExternal(alert.headline).replace(/\.\s*$/, '');
    // The same words issued for two states are said once, with both.
    const same = deciding.filter(
      ({ issuedBy, headline: words }) => issuedBy === alert.issuedBy && words === alert.headline,
    );
    const areas = namedAreas([...new Set(same.flatMap((one) => one.areas))]);
    // One that names no area could not be placed: it is counted, not read out.
    warned.set(
      `${alert.issuedBy}:${alert.headline}`,
      areas ? `${say('officialSays', { x: headline })} (${areas})` : '',
    );
  }
  if (findings.outlookWarning) {
    // IMD's own words for this coast; an outlook, so never the coastal bulletin.
    const text = quoteExternal(findings.outlookWarning).replace(/\.\s*$/, '');
    warned.set('IMD:outlook', say('officialOutlook', { x: text }));
  }
  for (const { warning, area } of findings.bulletins ?? []) {
    if (warning?.trim()) {
      const text = quoteExternal(warning).replace(/\.\s*$/, '');
      warned.set(
        `IMD:${warning}`,
        `${say('officialSays', { x: text })}${area ? ` (${quoteExternal(area)})` : ''}`,
      );
    }
  }
  const openSea = findings.highSeas?.stormWarning;
  if (openSea) {
    const text = quoteExternal(openSea).replace(/\.\s*$/, '');
    warned.set('IMD:high seas', say('officialOpenSea', { x: text }));
  }
  // Told in so many words to stay ashore, or a severe warning on a bad day: then the
  // warning is the reason, not "the conditions". On the worst days the verdict is
  // already firmer ("It is dangerous. Stay in harbour."), and stands.
  const prohibited =
    !atSea &&
    (warnedAshore(findings) ||
      (trip &&
        level === 'high' &&
        (findings.alerts ?? []).some((alert) => decidesTrip(alert) && isSevereAlert(alert))));
  // Official all the same, so said, but never worded as a ban or as the reason.
  const aside = trip || asked.has('CHECK_OFFICIAL_WARNINGS') ? otherWarnings(findings, say) : [];
  /** "The gust forecast was read at 12:36 pm", when it is not from the newest one. */
  const gustsFrom = (): string[] => {
    const readAt = findings.weather?.gustsReadAt;
    return readAt && findings.weather?.summary.maxWindGustKmh != null
      ? [say('gustsReadAt', { t: clock(readAt, locale, true) })]
      : [];
  };
  const checked = everythingChecked(findings);
  const unreadBulletin = findings.bulletinsRead === false;
  // "Can I go fishing?" is answered from the one judgement of the trip that the
  // cards, the map and the route panel read as well.
  const fishing = trip && plan.fishingTrip !== undefined;
  const journey = fishing
    ? (findings.trip ??
      tripFrom(plan, findings, { routeWithheld: context.safety?.routeWithheld === true }))
    : null;
  // The way there may not have been looked at yet. That is said, but it is the
  // sea and the warnings that decide whether going can be talked about at all.
  const gaps = (journey?.gaps ?? []).filter((gap) => gap !== 'route_unchecked');
  // "You can" only to "can I go", never to "is it safe", and only when all was
  // read and nothing but some wind or waves speaks against it.
  const mayGo =
    plan.fishingTrip === 'go' &&
    checked &&
    gaps.length === 0 &&
    (journey?.verdict === 'recommended' ||
      journey?.verdict === 'possible' ||
      journey?.verdict === 'no_zone') &&
    stormHour(findings) === undefined &&
    (findings.risk?.factors ?? []).every(
      (factor) => factor.level === 'low' || WIND_OR_WAVES.has(factor.id),
    );
  const stayAshore = prohibited || isRough(level);
  const asksWhere = asksAny([...ABOUT_ZONES, ...ABOUT_ROUTES]);
  // "The forecast looks good" was said on this much, the way there not yet looked at.
  const looksGood =
    !stayAshore &&
    level === 'low' &&
    checked &&
    gaps.length === 0 &&
    isCalm(findings) &&
    stormHour(findings) === undefined;
  // A calm sea, nothing known against it, and only the coast's bulletin unread:
  // the sea is said, and the harbour is to be asked about warnings. Never a yes.
  const calmAskHarbour =
    calmButForBulletin(findings) &&
    trip &&
    !atSea &&
    !stayAshore &&
    // The gusts are the only thing unread in a forecast that has waves and wind.
    gaps.every(
      (gap) => gap === 'bulletin' || (gap === 'forecast' && lowButGustsUnread(findings)),
    ) &&
    !asksAny(['CHECK_CYCLONE', 'CHECK_OFFICIAL_WARNINGS']);
  // What keeps a trip from being recommended. The decision is said first and the
  // reason right after the sea: never at the bottom of the answer.
  const blocked =
    fishing &&
    !calmAskHarbour &&
    !atSea &&
    !stayAshore &&
    (level === 'low' || level === 'moderate') &&
    gaps.some((gap) => gap === 'route' || gap === 'bulletin');
  let bulletinSaid = !unreadBulletin;
  let warningsUnread = false;
  const askedAlready = (['askFirst', 'askWarnings', 'unchecked', 'unknown'] as const).map((key) =>
    say(key),
  );
  // Set when the verdict has already said the harbour forecast was not read.
  let seaSaid = false;
  // The harbour's own forecast unread, but the water out at the zones read:
  // "I can't say" alone would contradict the figures on the zone cards.
  const zonesRead =
    level === 'unknown' &&
    (findings.pfz ?? []).some(
      (zone) => zone.conditions?.maxWaveHeightM != null && zone.conditions.maxWindKmh != null,
    );
  // Nothing read at all is still a decision to give: "I can't say".
  if (explaining && !calmAskHarbour) {
    lead.push(
      say(
        stayAshore ||
          !(mayGo || looksGood || (level === 'moderate' && checked && gaps.length === 0))
          ? 'whyNot'
          : level === 'moderate'
            ? 'whyCare'
            : 'whyOk',
      ),
    );
  } else if (!explaining && (findings.risk || fishing) && (trip || stayAshore)) {
    if (prohibited) lead.push(say('prohibited'));
    // The sea is the first line, and what to do about it the last.
    else if (calmAskHarbour) bulletinSaid = true;
    else if (mayGo && level === 'low' && aside.length === 0) lead.push(say('yes'));
    else if (mayGo && (level === 'moderate' || level === 'low')) lead.push(say('goCarefully'));
    // The forecast is there, the check of the dangers is not: no go-ahead, and no
    // word that the forecast could not be read.
    else if (!atSea && !findings.risk && (findings.marine || findings.weather)) {
      lead.push(say('notYet'));
    }
    // A way home is no reason to be told to stay in harbour.
    else if (!atSea && zonesRead) {
      lead.push(say('unknownZonesRead'));
      seaSaid = true;
    } else if (blocked) lead.push(say('notYet'));
    else if (fishing && !atSea && level === 'moderate') lead.push(say('takeCare'));
    // Calm, but not everything was read: the sea first, then what is missing,
    // and no word in between that sounds like a go-ahead.
    else if (fishing && !atSea && level === 'low' && gaps.length > 0) bulletinSaid = true;
    else if (!atSea) {
      lead.push(verdictFor(locale, findings));
      // "I couldn't read the forecast" is said once.
      if (level === 'unknown' && !findings.marine && !findings.weather) seaSaid = true;
    }
  }
  // About a zone or the way to it: how careful to be comes before how far it is.
  // About a zone or the way to it: said after where it is, never before it.
  const cautions: string[] = [];
  if (!trip && !stayAshore && level === 'moderate' && asksAny([...ABOUT_ZONES, ...ABOUT_ROUTES])) {
    cautions.push(say('careful'));
  }
  if (context.departure) lead.unshift(say('leavingNow', { place: context.departure.name }));
  if (context.nearestPort) {
    const { label, km } = context.nearestPort;
    lead.push(say('nearestPort', { place: label, d: km.toFixed(0) }));
  }
  if (
    issue('warnings_unverified') ||
    (plan.agents.includes('gis_risk_agent') &&
      findings.alertFeed !== undefined &&
      findings.alertFeed.status !== 'checked')
  ) {
    warningsUnread = true;
    // "Ask your harbour" is said once, with the decision or here.
    const told =
      (fishing && !stayAshore) ||
      lead.some((line) => askedAlready.some((ask) => line.includes(ask)));
    lead.push(told ? say('warningsUnknown') : localText(locale, 'warningsUnverified'));
    if (!explaining) bulletinSaid = true;
  }
  if (warned.size > 0) {
    if (!prohibited || !warnedAshore(findings)) lead.push(say('warnings', { n: warned.size }));
    lead.push(
      ...[...warned.values()]
        .filter(Boolean)
        .filter(
          (line, at, all) => !all.some((other, index) => index !== at && repeats(line, other)),
        )
        .slice(0, MAX_QUOTED)
        .map((line) => `\n${line}`),
    );
    if (isCalm(findings)) notes.push(say('calmButWarned'));
  }
  lead.push(...cycloneLines(findings, say));

  // --- The sea itself -----------------------------------------------------------------
  const levels = seaLevels(findings);
  const summary = findings.weather?.summary;
  // "How will that affect Mangaluru?": the place is named once, in the first line.
  const impact = asked.has('CHECK_CYCLONE') && asksEffectOn(context.question);
  const onlyWaves = !asked.has('CHECK_WEATHER') && asked.has('CHECK_WAVES');
  // The thing asked about is the first thing said.
  const focus: 'waves' | 'wind' | 'rain' | null = impact
    ? null
    : onlyWaves
      ? 'waves'
      : RAIN.test(context.question)
        ? 'rain'
        : WIND.test(context.question) && !asked.has('CHECK_WAVES')
          ? 'wind'
          : null;
  // The reasons, and nothing else: no zones, no route, no figures that spoke for it.
  if (explaining) {
    const wave = findings.marine?.summary.maxWaveHeightM;
    const { maxWindSpeedKmh: wind, maxWindGustKmh: gust } = summary ?? {};
    const reasons: string[] = [];
    if (levels.waves !== null && levels.waves !== 'low' && wave != null) {
      reasons.push(say('wavesUpTo', { n: wave.toFixed(1) }));
    }
    if (levels.wind !== null && levels.wind !== 'low' && wind != null) {
      reasons.push(
        gust != null && gust > wind
          ? say('windUpToGusts', { n: wind.toFixed(0), g: gust.toFixed(0) })
          : say('windUpTo', { n: wind.toFixed(0) }),
      );
    }
    const storm = stormHour(findings);
    if (storm) reasons.push(say('storm', { t: clock(storm.time, locale) }));
    const visibility = summary?.minVisibilityM;
    if (visibility != null && visibility < 5_000) {
      reasons.push(say('visibility', { n: (visibility / 1000).toFixed(1) }));
    }
    if (calmAskHarbour && wave != null && wind != null) {
      return {
        lead: [],
        // Calm needs both to have been read, so both figures are there.
        answer: [
          say('wavesUpTo', { n: wave.toFixed(1) }),
          say('windUpTo', { n: wind.toFixed(0) }),
          ...(isCalm(findings) ? gustsFrom() : [say('gustUnread')]),
        ],
        keep: [say('noBigAlert')],
        notes: [say('askWarnings')],
        rest: [],
      };
    }
    const unread = new Set(gaps.flatMap((gap) => GAP_SENTENCE[gap] ?? []));
    if (levels.waves === null && levels.wind === null) {
      unread.delete('seaPartly');
      reasons.push(say('seaUnread'));
    }
    if (findings.cyclones === undefined) unread.add('cycloneUnreadShort');
    reasons.push(...[...unread].map((key) => say(key)));
    if ((mayGo || looksGood) && reasons.length === 0) reasons.push(say('whyCalm'));
    const last = [
      ...otherWarnings(findings, say),
      ...(mayGo || looksGood || warningsUnread ? [] : [say('askFirst')]),
    ];
    if (context.locationNote) last.push(context.locationNote);
    return { lead: [...new Set(lead)], answer: [], keep: reasons, notes: last, rest: [] };
  }
  const rainLine = (): string => {
    const total = summary?.totalPrecipitationMm;
    if (!findings.weather || total == null) return say('rainUnread');
    if (total <= 0.5) return say('noRain');
    const first = findings.weather.hours.find((hour) => (hour.precipitationMm ?? 0) >= 0.2);
    return first ? say('rainFrom', { t: clock(first.time, locale) }) : say('rain');
  };
  /** Asked about by name, beyond waves, wind and rain: that figure and no other. */
  const aspectLine = (): string[] | null => {
    const hours = findings.weather?.hours ?? [];
    const highest = (values: Array<number | null | undefined>): number | null => {
      const read = values.filter((value): value is number => value != null);
      return read.length > 0 ? Math.max(...read) : null;
    };
    const oneOr = (line: string | null): string[] => [line ?? say('seaUnread')];
    switch (plan.aspect) {
      case 'swell': {
        const n = highest((findings.marine?.hours ?? []).map((hour) => hour.swellWaveHeightM));
        return oneOr(n === null ? null : say('swellUpTo', { n: n.toFixed(1) }));
      }
      case 'current': {
        const n = highest((findings.marine?.hours ?? []).map((hour) => hour.currentVelocityKmh));
        return oneOr(n === null ? null : say('currentUpTo', { n: n.toFixed(1) }));
      }
      case 'windDirection': {
        const first = hours.find((hour) => hour.windDirectionDeg != null);
        if (first?.windDirectionDeg == null) return oneOr(null);
        // The forecast gives where it comes from; the sentence says where it goes.
        return [
          say('windBlows', { dir: direction(locale, first.windDirectionDeg + 180) }),
          ...(first.windSpeedKmh === null
            ? []
            : [
                say('atWind', {
                  t: clock(first.time, locale),
                  n: first.windSpeedKmh.toFixed(0),
                }),
              ]),
        ];
      }
      case 'visibility': {
        const metres = summary?.minVisibilityM;
        return oneOr(metres == null ? null : say('visibilityIs', { n: Math.round(metres / 1000) }));
      }
      default:
        return null;
    }
  };
  // "Hello" and "ok" ask nothing: no forecast, unless there is something to warn of.
  const small = asked.has('GENERAL_MARINE_QUERY') ? smallTalk(context.question) : null;
  if (small && warned.size === 0 && !stayAshore && (findings.cyclones ?? []).length === 0) {
    return { lead: [], answer: [say(small)], keep: [], notes: [], rest: [] };
  }
  const withoutGusts = (): string[] => [
    say('bestFigures', {
      n: (findings.marine?.summary.maxWaveHeightM ?? 0).toFixed(1),
      w: (summary?.maxWindSpeedKmh ?? 0).toFixed(0),
    }),
    say('gustUnread'),
  ];
  const seaLines = (wanted: boolean): string[] => {
    if (wanted && plan.atHour) {
      const rain = focus === 'rain' || plan.aspect === 'rain';
      const wind = focus === 'wind' || plan.aspect === 'wind' || plan.aspect === 'gusts';
      const waves = asked.has('CHECK_WAVES');
      const all = !rain && !wind && !waves;
      return atHourLines(context, findings, say, clock, {
        rain: rain || all,
        wind: wind || all,
        waves: waves || all,
      });
    }
    const noGusts =
      wanted && plan.aspect === 'gusts' && summary?.maxWindGustKmh == null
        ? [say('gustUnread')]
        : [];
    if (noGusts.length > 0 && summary?.maxWindSpeedKmh != null) {
      return [say('windUpTo', { n: summary.maxWindSpeedKmh.toFixed(0) }), ...noGusts];
    }
    const named = wanted ? aspectLine() : null;
    if (named) return named;
    if (wanted && plan.trend && (plan.aspect === 'wind' || plan.aspect === 'gusts')) {
      const { eases, peak } = windTurns(hoursOf(findings));
      const at = (time: number): string => clock(new Date(time).toISOString(), locale);
      if (peak) {
        const rises = say('windRises', { t: at(peak.at), n: peak.value.toFixed(0) });
        return [rises, ...(eases === null ? [] : [say('windEases', { t: at(eases) })])];
      }
      if (summary?.maxWindSpeedKmh != null) {
        const now = say('windUpTo', { n: summary.maxWindSpeedKmh.toFixed(0) });
        return eases === null
          ? [say('windNoRise'), now]
          : [say('windNoRise'), say('windEases', { t: at(eases) })];
      }
    }
    const wave = findings.marine?.summary.maxWaveHeightM;
    const { maxWindSpeedKmh: wind, maxWindGustKmh: gust } = summary ?? {};
    // Every figure only for "what's the weather?"; otherwise the ones that matter.
    const figures = wanted && focus === null && !impact;
    const lines: string[] = [];
    let waveSaid = false;
    let windSaid = false;
    if (focus === 'rain') lines.push(rainLine());
    if (focus === 'waves' && wave != null) {
      lines.push(say('wavesUpTo', { n: wave.toFixed(1) }));
      waveSaid = true;
    } else if (focus === 'wind' && wind != null) {
      lines.push(
        gust != null && gust > wind
          ? say('windUpToGusts', { n: wind.toFixed(0), g: gust.toFixed(0) })
          : say('windUpTo', { n: wind.toFixed(0) }),
      );
      windSaid = true;
    } else if (impact) {
      lines.push(withoutPlace(say(seaKey(levels), { where: '' })));
    } else if (focus === 'rain') {
      // The rain sentence has just named the place and the day.
      lines.push(withoutPlace(say(seaKey(levels), { where: '', when: '' })));
    } else if (onlyGustsUnread(findings)) {
      lines.push(...withoutGusts());
      waveSaid = true;
      windSaid = true;
    } else {
      lines.push(say(seaKey(levels)));
    }
    const tellWaves = !waveSaid && (figures || (levels.waves !== null && levels.waves !== 'low'));
    const tellWind =
      !windSaid && ((figures && !onlyWaves) || (levels.wind !== null && levels.wind !== 'low'));
    if (wave != null && tellWaves) lines.push(say('waves', { n: wave.toFixed(1) }));
    if (asked.has('CHECK_WAVES')) {
      // "Are the waves getting worse?" needs a direction, not only a peak.
      const heights = (findings.marine?.hours ?? []).flatMap((hour) => hour.waveHeightM ?? []);
      const trend = waveTrend(heights[0] ?? null, heights.slice(1));
      if (trend === 'rising') lines.push(say('wavesRise'));
      if (trend === 'falling') lines.push(say('wavesEase'));
    }
    if (wind != null && tellWind) {
      lines.push(
        gust != null && gust > wind
          ? say('gusts', { n: wind.toFixed(0), g: gust.toFixed(0) })
          : say('wind', { n: wind.toFixed(0) }),
      );
    }
    if (
      wind != null &&
      (tellWind || windSaid) &&
      levels.wind !== 'low' &&
      !stayAshore &&
      (focus === 'wind' || plan.kind === 'WHEN')
    ) {
      const peak = findings.weather?.hours.find((hour) => hour.windSpeedKmh === wind);
      if (peak) lines.push(say('windPeak', { t: clock(peak.time, locale) }));
    }
    if (focus !== 'rain' && !stayAshore && (summary?.totalPrecipitationMm ?? 0) > 0.5) {
      lines.push(say('rain'));
    }
    const visibility = summary?.minVisibilityM;
    if (visibility != null && visibility < 5_000) {
      lines.push(say('visibility', { n: (visibility / 1000).toFixed(1) }));
    }
    return lines;
  };
  // "Which zone has lower waves?" is answered with the zones' own figures.
  const amongZones = asked.has('COMPARE_PFZ') || asked.has('COMPARE_ROUTES');
  // "How much fuel to zone 1?": what is not known, before anything that is.
  answer.push(...limitLines(context, findings, say));
  if (asked.has('EXPLAIN_SOURCES')) answer.push(say('howKnow'));
  if (asked.has('COMPARE_TIMES')) {
    answer.push(...compareTimes(context, findings, say, clock, { stayAshore }));
  }
  if (asked.has('PLAN_RETURN_TIME') && !(trip && stayAshore && !atSea)) {
    answer.push(...returnTime(context, findings, say, clock));
  }
  const wantsWeather =
    (asked.has('CHECK_WAVES') && !(amongZones && plan.aspect === 'waves')) ||
    asked.has('CHECK_WEATHER') ||
    asked.has('GENERAL_MARINE_QUERY');
  if (fishing && !wantsWeather && !seaSaid && !isRough(level)) {
    // Only what makes the day one way or the other. The figures are on the cards.
    const peak = findings.weather?.hours.find(
      (hour) => hour.windSpeedKmh !== null && hour.windSpeedKmh === summary?.maxWindSpeedKmh,
    );
    const key = seaKey(levels);
    if (onlyGustsUnread(findings)) answer.push(...withoutGusts());
    else if (level !== 'moderate' || key === 'seaUnread' || key === 'seaPartly') {
      answer.push(say(key));
    } else {
      const before = answer.length;
      const wave = findings.marine?.summary.maxWaveHeightM;
      if (levels.waves === 'moderate' && wave != null) {
        answer.push(say('waves', { n: wave.toFixed(1) }));
      }
      if (levels.wind === 'moderate' && peak) {
        answer.push(say('windLater', { t: clock(peak.time, locale) }));
      }
      // The decision took the place of "take extra care": it is still said
      // when nothing else here tells of the day being a harder one.
      if (blocked && answer.length === before) answer.push(say('takeCare'));
    }
    const visibility = summary?.minVisibilityM;
    if (visibility != null && visibility < 5_000) {
      answer.push(say('visibility', { n: (visibility / 1000).toFixed(1) }));
    }
  } else if ((trip || wantsWeather) && !(seaSaid && !wantsWeather)) {
    answer.push(...seaLines(wantsWeather));
  }
  // Why the trip is not recommended, straight after the sea. What to do about
  // it is the last thing said.
  const route = gaps.includes('route');
  const bulletin = gaps.includes('bulletin');
  const closing: string[] = [];
  if (calmAskHarbour) {
    // Both lists were read: the storms, and NDMA's, which carries tsunami alerts.
    answer.push(say('noBigAlert'));
    closing.push(say('askWarnings'));
  } else if (fishing && !stayAshore && (route || bulletin || warningsUnread)) {
    // "I can't confirm official warnings" covers the bulletin as well.
    if (route) {
      answer.push(say(bulletin && !warningsUnread ? 'gapBoth' : 'gapRoute'));
    } else if (bulletin && !warningsUnread) answer.push(say('gapBulletin'));
    if (bulletin || warningsUnread) {
      if (!lead.some((line) => askedAlready.some((ask) => line.includes(ask)))) {
        closing.push(say('askFirst'));
      }
    } else closing.push(say('routeNext'));
    bulletinSaid = true;
  }
  if (impact && warned.size === 0) answer.unshift(say('impactUnknown'));
  if (
    wantsWeather &&
    !trip &&
    !stayAshore &&
    !impact &&
    !plan.atHour &&
    [levels.waves, levels.wind].some((entry) => entry !== null && entry !== 'low')
  ) {
    answer.push(say('careful'));
  }
  const backupCyclones =
    findings.cycloneSource === 'gdacs-cyclone' || findings.cycloneSource === 'supplementary';
  const allListsRead = findings.bulletinsRead === true && !(findings.cyclones && backupCyclones);
  // What the authorities say comes before what a forecast model says.
  if (
    (asked.has('CHECK_OFFICIAL_WARNINGS') || asked.has('CHECK_LIGHTNING')) &&
    findings.alertFeed?.status === 'checked' &&
    warned.size === 0
  ) {
    answer.push(
      say(!allListsRead ? 'noWarningsPart' : aside.length > 0 ? 'noSeaWarnings' : 'noWarnings'),
    );
  } else if (
    // "Can I go?" is told that nothing is in force only when every list was read.
    trip &&
    findings.alertFeed?.status === 'checked' &&
    allListsRead &&
    warned.size === 0 &&
    findings.cyclones !== undefined &&
    findings.cyclones.length === 0
  ) {
    keep.push(say(aside.length > 0 ? 'noSeaWarnings' : 'noWarnings'));
  }
  const storm = stormHour(findings);
  if (storm && (trip || wantsWeather || asksAny([...BEFORE_LEAVING, 'CHECK_LIGHTNING']))) {
    keep.push(say('storm', { t: clock(storm.time, locale) }));
  } else if (asked.has('CHECK_LIGHTNING')) {
    answer.push(
      say(thunderRead(findings) ? 'noStorm' : findings.weather ? 'seaPartly' : 'seaUnread'),
    );
  }
  // A forecast of storms is not a sighting of lightning, and is never worded as one.
  if (asked.has('CHECK_LIGHTNING')) keep.push(say('lightningNotLive'));

  // --- Cyclones and warnings ---------------------------------------------------------------
  // A trip, or cyclones asked about beside something else: the shorter wording.
  const mixed = trip || plan.capabilities.length > 1;
  if (asked.has('CHECK_CYCLONE') && findings.cyclones && backupCyclones) {
    // A backup list saying "none" is not IMD saying it. Who reported each storm
    // is said beside it (`cycloneLines`).
    const backupNone = findings.cyclones.length === 0 && !impact && !(fishing && findings.outlook);
    if (!backupNone || asksAboutPortWarnings(context.question)) {
      keep.push(say('cycloneNotOfficial'));
    }
    // The backup's "none" is always said to be a backup's, more briefly beside a trip.
    // What a sea's system may do to a place is not something a backup can say.
    // Beside a trip, IMD's own outlook for the sea says more: the backup's "none" is
    // then in Details, and in the chat only when there is no outlook.
    if (backupNone) {
      keep.push(say(mixed ? 'cycloneBackupNoneShort' : 'cycloneBackupNone'));
    }
  } else if (trip || asked.has('CHECK_CYCLONE')) {
    if (findings.cyclones?.length === 0) {
      // No news is not worth a sentence in "can I go"; not being able to look is.
      // A backup list's "none" is not the official one's.
      if (backupCyclones) {
        if (!fishing) keep.push(say('cycloneNotOfficial'));
      } else if (asked.has('CHECK_CYCLONE')) {
        // The sentence about the sea has just named the place.
        answer.push(trip ? withoutPlace(say('noCyclone', { where: '' })) : say('noCyclone'));
      }
    } else if (findings.cyclones === undefined) {
      keep.push(say(mixed ? 'cycloneUnreadShort' : 'cycloneUnread'));
    }
  }

  if (asked.has('CHECK_CYCLONE')) {
    keep.push(...outlookLines(context, findings, mixed ? 'short' : 'local'));
  }

  // Each list that was asked about by name is answered for by name.
  const inForceFrom = (kind: 'port' | 'coastal'): boolean =>
    (findings.bulletins ?? []).some((entry) => entry.kind === kind && entry.warning?.trim());
  if (asksAboutPortWarnings(context.question)) {
    // Neither official list read: one sentence names both.
    const cycloneGap = [say('cycloneNotOfficial'), say('cycloneUnreadShort')];
    const either = keep.findIndex((line) => cycloneGap.includes(line));
    if (!findings.portWarningsRead && either >= 0) keep[either] = say('cyclonePortUnread');
    else if (!findings.portWarningsRead) keep.push(say('portUnread'));
    else if (!inForceFrom('port')) keep.push(say('portNone'));
  }
  if (asksAboutOpenSeaWarnings(context.question) && !findings.highSeas?.stormWarning) {
    keep.push(say(findings.highSeas ? 'openSeaNone' : 'openSeaUnread'));
  }
  if (
    asked.has('CHECK_OFFICIAL_WARNINGS') &&
    findings.bulletinsRead === true &&
    findings.alertFeed?.status !== 'checked' &&
    !inForceFrom('coastal')
  ) {
    keep.push(say('coastalNone'));
  }

  // --- Boundaries ------------------------------------------------------------------------------
  const borders = boundaryTalk(context, findings, say);
  notes.push(...borders.notes);
  // Before the sea: "can I fish here?" is first about whether it is allowed.
  answer.splice(asksToFishHere(context.question) ? 0 : answer.length, 0, ...borders.answer);
  if (asked.has('CHECK_BOUNDARY')) {
    // Unread is never "none near you".
    if (!findings.geofence) keep.push(safetyLimitation('zones_unavailable', locale));
    else if (findings.geofence.internationalBoundaryLoaded === false) {
      answer.push(safetyLimitation('boundary_not_loaded', locale));
    }
  }

  // --- Fishing zones -----------------------------------------------------------------------------
  const window = windowFor(plan);
  const time = { from: new Date(window.fromIso), to: new Date(window.toIso) };
  const rankOf = new Map((findings.zoneRanking ?? []).map((entry) => [entry.id, entry]));
  const zones: Zone[] = (findings.pfz ?? [])
    .flatMap((zone) => {
      const entry = rankOf.get(zone.id);
      return entry && zone.distanceKm !== null && pfzUsable(zone, time)
        ? [{ zone, rank: entry.rank, recommended: entry.recommended, fact: entry }]
        : [];
    })
    .sort((a, b) => a.rank - b.rank);
  const zoneValues = ({ zone, rank }: Zone) => ({
    n: rank,
    d: (zone.distanceKm ?? 0).toFixed(0),
    dir: direction(locale, zone.bearingDeg),
  });
  const against = ({ zone, rank }: Zone): string | null =>
    zone.restriction
      ? zoneRestrictionLine(zone.restriction, rank, locale)
      : zone.geofenceWarning !== null
        ? say('avoidArea', { n: rank })
        : zone.conditions?.officialWarning
          ? say('avoidWarning', { n: rank })
          : isRough(zone.conditions?.level)
            ? say('avoidRough', { n: rank })
            : null;
  /** What speaks against the zones in this answer: each one, not only the nearest. */
  const againstThese = (): string[] => {
    const warnedZones = zones.filter(({ zone }) => zone.conditions?.officialWarning);
    return zones.length > 1 && warnedZones.length === zones.length
      ? [
          ...zones.flatMap((entry) =>
            entry.zone.restriction || entry.zone.geofenceWarning !== null
              ? (against(entry) ?? [])
              : [],
          ),
          say('avoidWarningAll', { n: zones.length }),
        ]
      : zones.flatMap((entry) => against(entry) ?? []);
  };
  // `none`: waves or wind not read. `partial`: both read, warnings not. Only
  // `full` can be a pick, but `partial` still has real figures to say.
  const readAt = ({ zone }: Zone): 'full' | 'partial' | 'none' =>
    !zone.conditions ||
    zone.conditions.maxWaveHeightM === null ||
    zone.conditions.maxWindKmh === null
      ? 'none'
      : zone.conditions.warningsChecked === false
        ? 'partial'
        : 'full';
  const unchecked = (entry: Zone): boolean => readAt(entry) !== 'full';
  const checkLine = (entry: Zone): string[] =>
    readAt(entry) === 'none'
      ? [say('zoneUnchecked', { n: entry.rank })]
      : readAt(entry) === 'partial'
        ? [say('zonePartial', { n: entry.rank })]
        : [];
  const waterThere = (entry: Zone): string[] => {
    const there = entry.zone.conditions?.level;
    const read = readAt(entry);
    if (read === 'none') return checkLine(entry);
    const water =
      there === 'low' || there === 'moderate'
        ? [say(there === 'low' ? 'zoneCalm' : 'zoneChoppy')]
        : [];
    return [...water, ...checkLine(entry)];
  };
  // A long way out is a long way back: say the whole trip, at the boat's own
  // speed when known. Never a verdict on fuel or range — the boat is unknown.
  // Said once, after the route section: a route drawn to the zone gives the
  // real distance by sea, and its own "the way there" line is then left out
  // so the hours are not said twice.
  let tripFor: Zone | null = null;
  const tripLength = (entry: Zone): string[] => {
    tripFor ??= entry;
    return [];
  };
  const sayTrip = (seaKm: number | null): void => {
    // Hours and fuel come from a checked way by sea or not at all: a straight
    // line may run over land, and nobody can sail it.
    if (!tripFor || seaKm === null) return;
    const hours = tripHours(seaKm, context.client?.speedKmh);
    if (!hours || hours.roundTripHours < LONG_TRIP_HOURS) return;
    // Kept whole: its figures must survive any model's rewording.
    keep.push(
      say('roundTrip', {
        h: durationText(hours.outHours, locale),
        // Only the order of it: the two ways are not equally long at sea.
        r: durationText(Math.round(hours.roundTripHours), locale),
        s: hours.speedKmh.toFixed(0),
      }),
    );
  };
  let routeToZoneKm: number | null = null;
  // Where the trip's own zone lines start in `answer`: they are said after the
  // warnings and the checks, and before what to do.
  let spotsFrom = -1;
  const state =
    findings.pfzAvailability?.state ??
    (plan.agents.includes('pfz_agent') && findings.pfz === undefined ? 'unavailable' : 'current');
  let zonesShown = false;
  // Set when the distance and the time have been said with the zone itself.
  let wayTold = false;
  const noZones = (): string =>
    localText(
      locale,
      state === 'unavailable'
        ? 'zonesUnread'
        : state === 'historical' || (findings.pfz ?? []).length > 0
          ? 'zonesOld'
          : 'zonesNone',
    );
  const origin = (): string[] => {
    const date = findings.pfzAvailability?.newestDate;
    if (state === 'cached') return [say('zonesStored', { date: date ? ` (${date})` : '' })];
    return state === 'partial' ? [say('zonesPart')] : [];
  };
  const best = zones.find(
    (entry) => entry.recommended && against(entry) === null && !unchecked(entry),
  );

  if (context.zoneElsewhere) answer.push(say('zonesElsewhere'));
  // "Within 20 km": said to be none when there are none, never quietly widened.
  if (
    plan.withinKm &&
    zones.length > 0 &&
    zones.every(({ zone }) => (zone.distanceKm ?? Infinity) > plan.withinKm!)
  ) {
    answer.push(say('noneWithin', { k: plan.withinKm }));
  }
  const aboutZones =
    // "Can I go, and where?" is told where in one sentence, after whether.
    (!fishing && asksAny(['FIND_PFZ', 'COMPARE_PFZ'])) ||
    // "What about the second zone?" after a question about the border.
    (asked.has('CHECK_BOUNDARY') && context.shownZone != null) ||
    // Where the fish may be now helps more than why they left.
    (asked.has('ANALYZE_FISH_PRODUCTIVITY') && zones.length > 0);
  const explainsChoice = asked.has('EXPLAIN_PREVIOUS_RESULT');
  // "Is this zone restricted?", "why is it blocked?"
  const aboutRestriction =
    asked.has('CHECK_BOUNDARY') || (explainsChoice && asksWhyBlocked(context.question));
  // Nobody told to stay ashore needs a place to go.
  if (aboutZones || explainsChoice || (trip && plan.fishingTrip && !stayAshore)) {
    // "Can I go?" asks whether, not where. The spots are on the cards and the map; what
    // speaks against one of them is still said.
    const onlyWhether = !aboutZones && !explainsChoice && !asksWhere;
    if (onlyWhether) {
      keep.push(...againstThese());
    } else if (zones.length === 0 && seaSaid && !zonesRead && !aboutZones && !explainsChoice) {
      // "I can't say" stands. The unread list of zones is on the cards and in Details.
    } else if (zones.length === 0) {
      // "Could not be read" must not be reworded into "there are none".
      (state === 'unavailable' ? keep : answer).push(noZones());
    } else {
      zonesShown = true;
      const shownAgain = context.shownZone
        ? matchShownZone(context.shownZone, findings.pfz ?? [])
        : null;
      const target = zones.find((entry) => entry.zone.id === shownAgain?.id);
      const nearest = [...zones].sort((a, b) => byPfzWay(a.zone, b.zone))[0] as Zone;
      // Why the closest one is not the one to go to. It is never just left out.
      const aboutNearest = (): void => {
        answer.push(say('zoneNearest', zoneValues(nearest)));
        const bad = against(nearest);
        if (bad) keep.push(bad);
        else answer.push(...checkLine(nearest));
      };
      answer.push(...origin());
      const blockedZone = aboutRestriction
        ? zones.find((entry) => entry.zone.restriction != null)
        : undefined;
      // "Zone 1 or zone 2?", "which has lower waves?": the same figures for each.
      const named = (context.question.match(/\b\d\b/g) ?? []).map(Number);
      const compared =
        asked.has('COMPARE_PFZ') &&
        !explainsChoice &&
        !(asked.has('FIND_PFZ') && best && named.length < 2 && plan.aspect === null && !stayAshore)
          ? zones
              .filter(
                (entry) =>
                  readAt(entry) !== 'none' && (named.length < 2 || named.includes(entry.rank)),
              )
              .slice(0, MAX_COMPARED)
          : [];
      const sideBySide = compared.length > 1;
      if (sideBySide) {
        if (plan.aspect === 'waves' || plan.aspect === 'swell') {
          const byWaves = [...compared].sort(
            (a, b) =>
              (a.zone.conditions?.maxWaveHeightM ?? 0) - (b.zone.conditions?.maxWaveHeightM ?? 0),
          );
          const [low, next] = byWaves.map((entry) => entry.zone.conditions?.maxWaveHeightM ?? 0);
          answer.push(
            next! - low! >= 0.2
              ? say('zoneLowest', { n: byWaves[0]!.rank })
              : say('zoneWavesAlike'),
          );
        } else if (asksForLeastTime(context.question)) {
          // Hours come only from a checked way; which is nearest is known by sea.
          answer.push(say('leastTime', { n: nearest.rank }));
        }
        answer.push(
          ...compared.map((entry) =>
            say('zoneFigures', {
              n: entry.rank,
              d: (entry.zone.distanceKm ?? 0).toFixed(0),
              w: (entry.zone.conditions?.maxWaveHeightM ?? 0).toFixed(1),
              k: (entry.zone.conditions?.maxWindKmh ?? 0).toFixed(0),
            }),
          ),
        );
        const lessBusy = compared.find(({ fact }) => fact.fewerBoats);
        const aboutSea = plan.aspect === 'waves' || plan.aspect === 'swell';
        if (lessBusy && !aboutSea)
          answer.push(say('fewest', { n: lessBusy.rank }), say('onlyUsers'));
        lead.push(
          ...(warned.size > 0 ? ['\n'] : []),
          ...(compared.length === zones.length
            ? againstThese()
            : compared.flatMap((entry) => against(entry) ?? [])),
        );
        if (best && !stayAshore) {
          answer.push(say('zoneFirst', zoneValues(best)), ...tripLength(best));
        }
      }
      // "Is it worth going farther?" of the nearest zone means: for one of the others.
      const worthIt = explainsChoice && asksIfWorthIt(context.question);
      // "How much farther is it?" wants the distance, not our whole reasoning.
      const howFar = worthIt && plan.kind === 'HOW_MUCH';
      const others = zones.filter((entry) => entry !== nearest && against(entry) === null);
      const farther =
        worthIt && (!target || target === nearest) && plan.zoneReference?.kind !== 'rank'
          ? (others.find((entry) => !gainsNothing(entry, nearest, say)) ?? others[0])
          : undefined;
      const pick = farther
        ? farther
        : explainsChoice
          ? (target ?? blockedZone ?? best ?? zones[0])
          : (target ?? (plan.zoneReference?.kind === 'selected' ? blockedZone : undefined));
      if (context.shownZone && !target) answer.push(say('zoneGone'));
      else if (plan.zoneReference?.kind === 'rank' && !context.shownZone) {
        answer.push(say('zoneNoNumber'));
      }
      if (sideBySide) {
        // Said above, side by side.
      } else if (pick) {
        answer.push(say('zoneAbout', zoneValues(pick)));
        const why = against(pick);
        if (explainsChoice && !aboutRestriction && (!why || pick !== nearest)) {
          answer.push(...besideNearest(pick, nearest, say));
          if (!why && worthIt && !howFar) {
            if (gainsNothing(pick, nearest, say)) answer.push(say('noGain', { n: pick.rank }));
            answer.push(say('noCatchPromise'));
          }
        }
        if (why) keep.push(why);
        else if (aboutRestriction) answer.push(say('banNotKnown'));
        else if (!howFar) answer.push(...waterThere(pick), ...tripLength(pick));
      } else if (trip && !aboutZones) {
        spotsFrom = answer.length;
        // How many and how far. Which one, with its figures, is on the cards.
        const near = zones.filter(({ zone }) => pfzInReach(zone));
        // A route that was asked for says the hours itself, from the sea distance.
        const far = (nearest.zone.distanceKm ?? 0) >= FAR_KM;
        const routes = findings.routeAssessment;
        const way =
          routes?.options.find((option) => option.id === routes.selectedId) ??
          routes?.options.find((option) => option.plan !== null);
        const routed = zones.find(({ zone }) => zone.id === way?.destination.id);
        if (!best && !asked.has('PLAN_FISHING_ROUTE')) answer.push(say('spotsNoPick'));
        else if (way?.plan && routed && context.safety?.routeWithheld !== true) {
          wayTold = true;
          answer.push(
            say(routed === nearest ? 'spotWay' : 'zoneWay', {
              n: routed.rank,
              d: way.plan.totalDistanceKm.toFixed(0),
              h: durationText(way.plan.estimatedHours ?? 0, locale),
            }),
          );
          const bad = against(routed);
          if (bad) keep.push(bad);
          if (routed !== nearest) aboutNearest();
        } else if (!best) {
          answer.push(say('spotsNoPick'));
          aboutNearest();
        } else {
          answer.push(
            say(near.length <= 1 ? 'spotOne' : far ? 'spotsFar' : 'spots', {
              n: near.length,
              d: (nearest.zone.distanceKm ?? 0).toFixed(0),
            }),
          );
          keep.push(...againstThese());
        }
      } else {
        answer.push(zones.length === 1 ? say('zoneFound') : say('zonesFound', { n: zones.length }));
        const bad = against(nearest);
        keep.push(...againstThese());
        const picked = asked.has('COMPARE_PFZ') && best === nearest;
        if (!bad) answer.push(say(picked ? 'zoneFirst' : 'zoneNearest', zoneValues(nearest)));
        if (!stayAshore) {
          if (best && best !== nearest) {
            // Why the closest one is not the one to look at first.
            if (!bad) answer.push(...checkLine(nearest));
            answer.push(say('zoneFirst', zoneValues(best)));
            // What it has over the nearest, which was named just above with its distance.
            if (!bad) answer.push(...gainsOver(best, nearest, say));
            if (!bad && best.fact.fewerBoats) answer.push(say('onlyUsers'));
          }
          // Calm water is on the card; only what calls for care is said.
          answer.push(
            ...(best
              ? [
                  ...waterThere(best).filter((line) => line !== say('zoneCalm')),
                  ...tripLength(best),
                ]
              : [say('zonesNoPick')]),
          );
        }
      }
      if (explainsChoice && !howFar) {
        const byBoats = zones.some(({ fact }) => fact.fewerBoats);
        answer.push(say(byBoats ? 'whyOrderBoats' : 'whyOrder'));
      }
    }
  }

  if (asked.has('FIND_ZONES_TO_AVOID')) {
    if (zones.length === 0) answer.push(noZones());
    else {
      zonesShown = true;
      const avoid = againstThese();
      const unknown = zones.filter((entry) => against(entry) === null && unchecked(entry));
      keep.push(
        ...avoid,
        ...unknown.flatMap(checkLine),
        ...(avoid.length === 0 && unknown.length < zones.length
          ? [say('avoidNone', { n: zones.length - unknown.length })]
          : []),
      );
    }
  }

  // --- Other fishermen -------------------------------------------------------------------------------
  const { community } = findings;
  if (asked.has('FIND_LESS_CROWDED_PFZ')) {
    // In our order, so the first is also the better placed one. A zone with a danger
    // against it is never offered for being less busy.
    const entry = zones.find(({ fact }) => fact.fewerBoats);
    const lessButUnsafe = zones.find(
      (zone) => zone.zone.activity?.level === 'lower' && against(zone) !== null,
    );
    if (zones.length === 0) answer.push(noZones());
    else {
      zonesShown = true;
      const nearest = [...zones].sort((a, b) => byPfzWay(a.zone, b.zone))[0] as Zone;
      if (entry) {
        const beside = besideNearest(entry, nearest, say).filter(
          (line) => line !== say('fewest', { n: entry.rank }),
        );
        answer.push(say('fewest', { n: entry.rank }), say('zoneAbout', zoneValues(entry)));
        answer.push(...beside, say('onlyUsers'), ...checkLine(entry));
      } else if (lessButUnsafe) {
        // Known, and said, but no place to go to.
        // The danger before anything that could be taken for a reason to go there.
        lead.push(against(lessButUnsafe) ?? '');
        answer.push(say('fewest', { n: lessButUnsafe.rank }), say('onlyUsers'));
        if (best) answer.push(say('zoneFirst', zoneValues(best)));
      } else {
        answer.push(noComparison(zones, say));
        if (zones.some(({ zone }) => zone.activity?.boats)) answer.push(say('onlyUsers'));
      }
    }
  }
  const askedZone = context.shownZone
    ? matchShownZone(context.shownZone, findings.pfz ?? [])
    : null;
  const there = zones.find(({ zone }) => zone.id === askedZone?.id);
  if (there && asksAny(['FIND_NEARBY_FISHERMEN', 'GET_COMMUNITY_REPORTS'])) {
    // "How many boats are there?", "any reports near zone 1?": of that zone.
    zonesShown = true;
    answer.push(
      ...aroundZone(there, say, locale, {
        boats: asked.has('FIND_NEARBY_FISHERMEN'),
        reports: asked.has('GET_COMMUNITY_REPORTS'),
      }),
    );
  } else if (asksAny(['FIND_NEARBY_FISHERMEN', 'GET_COMMUNITY_REPORTS'])) {
    const evidence = community?.evidence;
    if (!evidence || evidence.status === 'unavailable') answer.push(say('communityUnread'));
    else if (evidence.status === 'none') answer.push(say('quiet'));
    else {
      if (evidence.activityReports === 0 && asked.has('GET_COMMUNITY_REPORTS')) {
        answer.push(say('noReports'));
      }
      if (evidence.participatingVessels > 0) {
        answer.push(say('boats', { n: evidence.participatingVessels }), say('onlyUsers'));
      }
      if (evidence.activityReports > 0) {
        const list = (
          Object.entries(evidence.byCategory) as Array<[CommunityReportCategory, number]>
        )
          .filter(([, count]) => count > 0)
          .sort((a, b) => b[1] - a[1])
          .map(([category, count]) => `${talk(locale, category)} (${count})`)
          .join(', ');
        answer.push(say('reports', { h: evidence.window.hours, list }), say('unverified'));
      }
    }
  }

  // --- Tide and water ----------------------------------------------------------------------------------
  if (asked.has('CHECK_TIDES')) {
    const ahead = (findings.tide?.events ?? []).filter(
      (event) => Date.parse(event.time) >= Date.now(),
    );
    const inside = ahead.filter(
      (event) =>
        Date.parse(event.time) >= time.from.getTime() &&
        Date.parse(event.time) <= time.to.getTime(),
    );
    const turns = (inside.length > 0 ? inside : ahead.slice(0, 2)).slice(0, 4);
    if (findings.tide?.status !== 'live' || turns.length === 0) answer.push(say('tideUnread'));
    else {
      answer.push(
        ...turns.map((event) =>
          say(event.kind === 'high' ? 'tideHigh' : 'tideLow', {
            t: clock(event.time, locale, true),
          }),
        ),
        say('tideNote'),
      );
    }
  }
  if (asksAny(['ANALYZE_SST', 'ANALYZE_CHLOROPHYLL', 'ANALYZE_FISH_PRODUCTIVITY'])) {
    const { ocean } = findings;
    const firstSign = answer.length;
    const water = ocean?.seaSurfaceTemperatureC;
    if (water != null) answer.push(say('sst', { n: water.toFixed(1) }));
    if (!asked.has('ANALYZE_SST') || asked.has('ANALYZE_CHLOROPHYLL')) {
      answer.push(
        ocean?.chlorophyllMgM3 != null && ocean.chlorophyllFrom
          ? say('plankton', {
              n: ocean.chlorophyllMgM3.toFixed(2),
              dates: satelliteDates(ocean.chlorophyllFrom)
                .replace(/^satellite images?,?( of)? /, '')
                .replace(' to ', ' – '),
            })
          : say(ocean?.chlorophyllUnread ? 'planktonUnread' : 'planktonNone'),
      );
    } else if (water == null) answer.push(say('noData'));
    if (asked.has('ANALYZE_FISH_PRODUCTIVITY')) {
      // The signs come first: they are what was asked about.
      signs.push(...answer.splice(firstSign), say('notCause'));
    } else if (
      (findings.oceanSurvey?.points.length ?? 0) > 0 &&
      !(findings.oceanSurvey?.chlorophyllUnread && asked.has('ANALYZE_CHLOROPHYLL'))
    ) {
      // A model may say where to look. What the sea is here, and of which days the
      // satellite pictures are, is not left to it: it dropped both.
      keep.push(...answer.splice(firstSign));
      rest.push(asked.has('ANALYZE_SST') ? 'ANALYZE_SST' : 'ANALYZE_CHLOROPHYLL');
    }
  }

  // --- The way there and back ----------------------------------------------------------------------------
  const wantsRoute = fishing ? !stayAshore : asksAny(ABOUT_ROUTES);
  let routeShown = false;
  if (wantsRoute) {
    const routes = findings.routeAssessment;
    if (asksAboutRouteCrossing(context.question) && routes?.options.length) {
      const first =
        routes.options.find((entry) => entry.id === routes.selectedId) ?? routes.options[0];
      const crossing = [...(first?.reasons ?? []), ...(first?.limitations ?? [])].find(
        ({ code }) => code === 'in_boundary' || code === 'ca_boundary',
      );
      const neighbour = crossing?.params?.neighbour;
      if (typeof neighbour === 'string') {
        keep.push(say('routeBorder', { country: countryName(neighbour, locale) }));
      } else if (first?.plan && findings.geofence?.internationalBoundaryLoaded) {
        answer.push(say('routeNoBorder'), say('borderApprox'));
      } else if (first?.plan) {
        answer.push(safetyLimitation('boundary_not_loaded', locale));
      }
    }
    const option =
      routes?.options.find((entry) => entry.id === routes.selectedId) ??
      (trip ? undefined : routes?.options.find((entry) => entry.plan !== null));
    const path = option?.plan ?? (routes ? null : (findings.route ?? null));
    const withheld = issue('route_crosses_restricted');
    if (withheld && context.safety?.routeWithheld) {
      keep.push(say('routeWithheld', { names: withheld.names ?? '' }));
    } else if (path && fishing && !asksWhere) {
      // "Can I go?" asks for no way there. It is drawn on the map all the same.
      if (withheld) keep.push(say('routeCrosses', { names: withheld.names ?? '' }));
    } else if (path) {
      routeShown = true;
      const toZone = option
        ? option.destination.type === 'fishing_zone'
        : zones.length > 0 && !returning;
      const values = {
        d: path.totalDistanceKm.toFixed(0),
        h: durationText(path.estimatedHours ?? 0, locale),
        name: option?.destination.name ?? path.destinationName ?? '',
      };
      if (plan.destinationAssumed && !context.zoneElsewhere && toZone && !trip)
        answer.push(say('routeAssumed'));
      const long =
        (tripHours(path.totalDistanceKm, context.client?.speedKmh)?.roundTripHours ?? 0) >=
        LONG_TRIP_HOURS;
      if (toZone && tripFor) routeToZoneKm = path.totalDistanceKm;
      if (asked.has('TRAVEL_TIME') && path.estimatedHours) {
        // How long comes first: it is what was asked.
        answer.unshift(
          say('travelTime', {
            h: durationText(path.estimatedHours, locale),
            s: Math.round(path.totalDistanceKm / path.estimatedHours),
          }),
          say('travelWay', values),
          ...(context.client?.speedKmh === undefined ? [say('speedAssumed')] : []),
        );
        tripFor = null;
      } else if (wayTold) {
        // Already said, with the zone.
      } else if (toZone && tripFor && long) {
        // The round-trip line, said below, gives these hours.
      } else if (toZone && context.zoneElsewhere && rankOf.has(option?.destination.id ?? '')) {
        // Not the zone they pointed at, so it is named.
        const n = rankOf.get(option?.destination.id ?? '')?.rank ?? 1;
        answer.push(say('zoneWay', { ...values, n }));
      } else {
        answer.push(say(toZone || !values.name ? 'way' : returning ? 'backTo' : 'wayTo', values));
      }
      if (option && routes && !trip) {
        answer.push(...option.reasons.slice(0, 2).map((note) => routeSentence(note, locale)));
        if (routes.selectedId !== option.id || routes.options.filter((o) => o.plan).length > 1) {
          answer.push(routeSentence(routes.selection, locale));
        }
        // The others are on the route cards, side by side.
        const starts = routes.limitations.find(({ code }) => code === 'li_departure');
        if (starts) answer.push(routeSentence(starts, locale));
        if (option.destination.type === 'harbour') {
          keep.push(routeSentence({ code: 'li_harbour' }, locale));
        }
        const official = option.warnings.find((entry) => entry.source.official);
        if (official && warned.size === 0) {
          keep.push(say('officialSays', { x: quoteExternal(official.description) }));
        }
      }
      if (withheld) keep.push(say('routeCrosses', { names: withheld.names ?? '' }));
    } else if (findings.departureChoices) {
      const names = findings.departureChoices.map((choice) => choice.name).join(', ');
      answer.push(askDeparture(locale), ...(names ? [say('askHarbourNear', { list: names })] : []));
    } else if (!trip || asked.has('PLAN_FISHING_ROUTE')) {
      const reason = routes?.options[0]?.reasons[0];
      answer.push(
        say(asked.has('TRAVEL_TIME') ? 'travelUnknown' : 'routeNone'),
        // Why there is no way there: no zone today to go to.
        ...(asked.has('TRAVEL_TIME') && plan.agents.includes('pfz_agent') && zones.length === 0
          ? [noZones()]
          : []),
        ...(reason ? [routeSentence(reason, locale)] : []),
      );
      const harbours = (findings.nearbyHarbours ?? []).slice(0, 3);
      if (harbours.length > 0 && returning) {
        const list = harbours
          .map(({ properties }) =>
            properties.distanceKm === undefined
              ? properties.name
              : `${properties.name} (${properties.distanceKm.toFixed(0)} km)`,
          )
          .join(', ');
        answer.push(say('askHarbourNear', { list }));
        keep.push(routeSentence({ code: 'li_harbour' }, locale));
      }
    }
  }

  // Only what is really drawn is said to be on the map.
  if (routeShown) answer.push(say('routeMarked'));
  else if (!fishing && zonesShown && zones.some(({ zone }) => zone.nearestPoint !== null)) {
    keep.push(say('marked'));
  }

  sayTrip(routeToZoneKm);

  // --- What stands between this and a recommendation ---------------------------------------------
  if (fishing && journey?.zone && !stayAshore) {
    if (route || bulletin) {
      // Said with the sea, above.
    } else if (
      journey.gaps.length === 1 &&
      journey.verdict === 'not_verified' &&
      (journey.gaps[0] === 'route_unchecked' || journey.gaps[0] === 'route_sea')
    ) {
      if (journey.gaps[0] === 'route_sea' && asksWhere) keep.push(say('gapRoute'));
    }
  }

  // --- The user's own safety watch ---------------------------------------------------------------------------
  const watch = findings.monitoring;
  if (asked.has('EXPLAIN_ALERT')) {
    if (!watch) answer.push(say('watchOff'));
    else if (watch.alerts.length === 0) answer.push(say('watchNone'));
    else keep.push(...watch.alerts.slice(0, MAX_QUOTED).map((alert) => alertWords(alert, locale)));
  } else if (
    watch &&
    !context.assumedPlace &&
    Date.now() - Date.parse(watch.checkedAt) <= SAFETY_RULES.checkStaleMs
  ) {
    // The boundary section has said these, from the same measurements.
    const said = new Set(
      (findings.geofence?.checks ?? [])
        .filter(({ warning, zone }) => warning !== null && zone.kind !== 'territorial_waters')
        .map(({ zone }) => zone.name),
    );
    const aboutBorder = asked.has('CHECK_BOUNDARY');
    notes.push(
      ...watch.alerts
        .filter(
          (alert) =>
            (alert.hazardClass === 'boundary' &&
              !said.has(String(alert.params.name)) &&
              !(aboutBorder && alert.params.neighbour)) ||
            alert.hazardClass === 'route' ||
            alert.params.destination,
        )
        .slice(0, MAX_QUOTED)
        .map((alert) => alertWords(alert, locale)),
    );
  }

  if (asked.has('EXPLAIN_ROUTE')) rest.push('EXPLAIN_ROUTE');
  if (asked.has('GENERAL_MARINE_QUERY') || plan.capabilities.length === 0) {
    rest.push('GENERAL_MARINE_QUERY');
    if (!ABOUT_THE_SEA.test(context.question)) answer.push(say('notSure'));
  }

  // --- What was not known ----------------------------------------------------------------------------------------
  if (issue('forecast_stale')) notes.push(say('forecastOld'));
  if (
    !bulletinSaid &&
    ![...lead, ...answer, ...keep].some((line) => askedAlready.some((ask) => line.includes(ask))) &&
    (stayAshore || asksAny([...BEFORE_LEAVING]))
  ) {
    notes.push(say(atSea || stayAshore ? 'bulletinSea' : 'bulletin'));
  }
  if (context.locationNote) notes.push(context.locationNote);
  if (trip || focus === 'wind' || plan.aspect === 'gusts') notes.push(...gustsFrom());
  notes.push(...aside);

  // The bulletin and the cyclone and port lists all unread: one reason, said once.
  const lists = keep.indexOf(say('cyclonePortUnread'));
  const gapAt = answer.indexOf(say('gapBulletin'));
  if (lists >= 0 && gapAt >= 0) {
    answer[gapAt] = say('gapAllOfficial');
    keep.splice(lists, 1);
  }
  // "Ask about official warnings" is said below, so that one list was not read is not.
  const official = keep.indexOf(say('cycloneNotOfficial'));
  if (calmAskHarbour && official >= 0) keep.splice(official, 1);
  // A trip: the checks before the zones, the zones before what to do.
  const spots = spotsFrom >= 0 ? answer.splice(spotsFrom) : [];
  // "Can I go, and are there any warnings?": the sea there, what could not be
  // checked and what to do about it, in one paragraph right under the decision,
  // because a phone shows about five lines at first. Then the wider sea, and the
  // zones last. An active cyclone or warning is in `lead`, above all of this.
  const combined =
    blocked && rest.length === 0 && asksAny(['CHECK_CYCLONE', 'CHECK_OFFICIAL_WARNINGS']);
  if (combined) {
    const about = new Set<string>([
      ...(['gapAllOfficial', 'gapBoth', 'gapRoute', 'gapBulletin'] as const).map((key) => say(key)),
      ...(['cyclonePortUnread', 'cycloneNotOfficial', 'cycloneUnreadShort'] as const).map((key) =>
        say(key),
      ),
      ...(['cycloneBackupNoneShort', 'portUnread', 'portNone', 'coastalNone'] as const).map((key) =>
        say(key),
      ),
      ...(['openSeaNone', 'openSeaUnread', 'noWarnings', 'noWarningsPart'] as const).map((key) =>
        say(key),
      ),
      withoutPlace(say('noCyclone', { where: '' })),
    ]);
    const all = [...answer.splice(0), ...keep.splice(0)];
    const inList = [say('noWarnings'), say('noWarningsPart')];
    const wider = new Set(outlookLines(context, findings, 'short'));
    answer.push(...all.filter((line) => !about.has(line) && !wider.has(line)));
    keep.push(
      ...all.filter((line) => about.has(line) && !inList.includes(line)),
      ...closing,
      ...paragraph([
        ...all.filter((line) => wider.has(line)),
        ...(all.some((line) => inList.includes(line)) ? [say('noWarningsShort')] : []),
      ]),
      ...paragraph([...spots, ...cautions]),
    );
  } else {
    keep.push(...paragraph([...spots, ...cautions, ...closing]));
  }

  // An answer about another day has to say so. The place is on the answer's own
  // label, so it is not said again here.
  answer.unshift(...signs);
  const spoken = [...lead, ...answer, ...keep].join(' ');
  // A day named in the question itself is the one asked about: only a day carried
  // over from an earlier question is said.
  if (
    !['the next 12 hours', 'today'].includes(window.label) &&
    !spoken.includes(when) &&
    !plan.timeExplicit &&
    !plan.atHour &&
    !plan.capabilities.every((entry) => OWN_TIMES.has(entry))
  ) {
    // After the decision, or after the first sentence of the answer.
    answer.splice(
      lead.length > 0 ? 0 : Math.min(1, answer.length),
      0,
      say('thisIsFor', { x: when }),
    );
  }

  const once = (lines: string[]): string[] => [...new Set(lines.filter(Boolean))];
  const given = [...lead, ...answer, ...keep, ...notes];
  const said = new Set(given.flatMap((line) => keyOf.get(line.trim()) ?? []));
  const { missing, repair } = checkRelevance(plan, said, rest.length > 0);
  answer.unshift(...repair.map((key) => say(key)));
  return {
    lead: once(lead),
    answer: once(answer),
    keep: once(keep),
    notes: once(notes),
    rest,
    ...(missing.length > 0 ? { repaired: missing } : {}),
  };
}

/** These lines in a paragraph of their own: see `sayIt`. */
const paragraph = ([first, ...others]: readonly string[]): string[] =>
  first ? [`\n\n${first}`, ...others] : [];

/** The official pages for what was asked by name and could not be read. */
export function officialPagesFor(
  context: Pick<AgentContext, 'plan' | 'question'>,
  findings: AgentFindings,
): OfficialPage[] {
  const pages: OfficialPage[] = [];
  if (
    context.plan.capabilities.includes('CHECK_CYCLONE') &&
    // RSMC New Delhi is the regional authority for a whole sea, read or not.
    (context.plan.seaBasin != null ||
      findings.cyclones === undefined ||
      findings.cycloneSource === 'gdacs-cyclone' ||
      findings.cycloneSource === 'supplementary')
  ) {
    pages.push('cyclones');
  }
  if (asksAboutPortWarnings(context.question) && !findings.portWarningsRead) {
    pages.push('portWarnings');
  }
  return pages;
}

const alertWords = (alert: SafetyAlert, locale: string): string =>
  [
    alert.code === 'official_warning'
      ? talk(locale, 'officialSays', { x: quoteExternal(alert.description) })
      : describeSafetyAlert(alert, locale),
    safetyAction(alert, locale),
  ].join(' ');

/** The answer as short paragraphs: the verdict, what was asked, what to watch for. */
export function sayIt(parts: ReadonlyArray<readonly string[]>): string {
  return parts
    .map((lines) =>
      lines
        .join(' ')
        .replace(/ ?\n ?/g, '\n')
        .trim(),
    )
    .filter(Boolean)
    .join('\n\n');
}
