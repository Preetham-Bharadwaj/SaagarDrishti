import type { Capability } from '@saagardrishti/shared';

import type { QueryPlan } from '../llm/planner';
import type { TalkKey } from '../llm/talkText';

/**
 * Whether an answer holds what was asked for, judged by which sentences it is made
 * of and never by the words in them: a "when" question needs a time, a "how long" a
 * duration, and each part of a compound question something of its own. What is
 * missing is put right with one honest sentence; nothing is looked up again and no
 * model is asked.
 */

const keys = (...names: TalkKey[]): ReadonlySet<TalkKey> => new Set(names);

/** Telling someone not to go answers whatever was asked about the trip. */
const DECIDED = keys('prohibited', 'bad', 'danger', 'notYet', 'unknown', 'unknownZonesRead');

const TIMES = keys(
  ...(['calmer', 'calmest', 'sameTimes', 'allRough', 'periodSea', 'periodWaves'] as const),
  ...(['periodSeaNoGust', 'periodWindNoGust', 'bestFigures'] as const),
  ...(['periodWind', 'periodRain', 'periodDry', 'timePassed', 'windEases', 'windNoEase'] as const),
  ...(['wavesEaseAt', 'wavesNoEase', 'returnBy', 'returnCalm', 'returnNow', 'sunsetAt'] as const),
  ...(['tideHigh', 'tideLow', 'tideUnread', 'askHours', 'hourUnread', 'seaUnread'] as const),
  ...(['atWaves', 'atWind', 'atRain', 'atNoRain', 'timeUnknown', 'rainFrom', 'noRain'] as const),
  ...(['rainUnread', 'storm', 'noStorm', 'windPeak', 'windRises', 'windNoRise'] as const),
);
const DURATION = keys(
  ...(['travelTime', 'travelUnknown', 'way', 'wayTo', 'backTo', 'zoneWay', 'spotWay'] as const),
  ...(['roundTrip', 'routeNone', 'askTravelTo', 'returnBy', 'returnCalm'] as const),
);
const DISTANCE = keys(
  ...(['travelWay', 'way', 'wayTo', 'backTo', 'zoneWay', 'spotWay', 'zoneAbout'] as const),
  ...(['zoneNearest', 'zoneFigures', 'travelUnknown', 'routeNone', 'noneWithin'] as const),
  ...(['zoneGone', 'zoneNoNumber', 'zonesElsewhere'] as const),
);
const COMPARED: ReadonlySet<TalkKey> = new Set([...TIMES, 'zoneFigures', 'zoneLowest']);

export interface Relevance {
  /** What was missing: 'time', 'duration', or the capability left unanswered. */
  missing: string[];
  /** The honest sentence for each, in order. */
  repair: TalkKey[];
}

/**
 * Capabilities whose answer is always one of these sentences. The others are
 * written from data in many ways, and are covered by their own tests.
 */
const NEEDS: Readonly<Partial<Record<Capability, ReadonlySet<TalkKey>>>> = {
  COMPARE_TIMES: COMPARED,
  PLAN_RETURN_TIME: TIMES,
  TRAVEL_TIME: DURATION,
};

export function checkRelevance(
  plan: Pick<QueryPlan, 'capabilities' | 'kind'>,
  said: ReadonlySet<TalkKey>,
  /** Lines the fixed sentences do not cover are written elsewhere. */
  hasRest: boolean,
): Relevance {
  const missing: string[] = [];
  const repair: TalkKey[] = [];
  const has = (wanted: ReadonlySet<TalkKey>): boolean => [...wanted].some((key) => said.has(key));
  const want = (what: string, wanted: ReadonlySet<TalkKey>, sentence: TalkKey): void => {
    if (has(wanted) || missing.includes(what)) return;
    missing.push(what);
    if (!repair.includes(sentence)) repair.push(sentence);
  };

  for (const capability of plan.capabilities) {
    const wanted = NEEDS[capability];
    if (!wanted || has(wanted)) continue;
    want(capability, wanted, capability === 'TRAVEL_TIME' ? 'travelUnknown' : 'timeUnknown');
  }
  if (hasRest || missing.length > 0) return { missing, repair };
  if (plan.kind === 'WHEN' && !has(DECIDED)) want('time', TIMES, 'timeUnknown');
  if (plan.kind === 'HOW_LONG' && plan.capabilities.includes('PLAN_FISHING_ROUTE')) {
    want('duration', DURATION, 'travelUnknown');
  }
  if (plan.kind === 'HOW_FAR' && plan.capabilities.includes('PLAN_FISHING_ROUTE')) {
    want('distance', DISTANCE, 'travelUnknown');
  }
  // Nothing at all was said to more than one question asked together.
  if (said.size === 0 && plan.capabilities.length > 1) want('answer', keys(), 'notAll');
  return { missing, repair };
}
