import type {
  ActivityLevel,
  CommunityReportCategory,
  PfzAdvisory,
  ZoneRankFact,
} from '@saagardrishti/shared';

import { talk, type TalkKey } from '../llm/talkText';

/**
 * What to say about other boats near the fishing zones, and about going farther for
 * one of them. Everything comes from the comparison already made
 * (`compareZoneActivity`, `rankPfz`); nothing is judged here, a catch is never
 * promised, and what is not known is never worded as empty water.
 */

type Say = (key: TalkKey, values?: Record<string, string | number>) => string;

export interface TalkZone {
  zone: PfzAdvisory;
  rank: number;
  fact: ZoneRankFact;
}

const boats = ({ zone }: TalkZone): ActivityLevel => zone.activity?.level ?? 'insufficient';

/** Why no zone can be called less busy, in the one sentence that fits. */
export function noComparison(zones: readonly TalkZone[], say: Say): string {
  const levels = zones.map(boats);
  if (levels.includes('later')) return say('boatsLater');
  if (levels.includes('unavailable')) return say('boatsUnread');
  return say(levels.includes('similar') ? 'boatsAlike' : 'boatsUnknown');
}

/** What was read that speaks for one zone over another. */
export function gainsOver(target: TalkZone, nearest: TalkZone, say: Say): string[] {
  const gains: string[] = [];
  if (target.fact.fewerBoats) gains.push(say('fewest', { n: target.rank }));
  const [there, here] = [target, nearest].map(({ zone }) => zone.conditions?.maxWaveHeightM);
  if (there != null && here != null && here - there >= 0.2) {
    gains.push(say('wavesLowerThan', { w: there.toFixed(1), v: here.toFixed(1) }));
  }
  return gains;
}

/** One zone against the nearest: how much farther, and what there is to gain. */
export function besideNearest(target: TalkZone, nearest: TalkZone, say: Say): string[] {
  if (target.zone.id === nearest.zone.id) {
    return boats(target) === 'higher' ? [say('moreBoats', { n: target.rank })] : [];
  }
  const { extraKm } = target.fact;
  return [
    ...(extraKm ? [say('farther', { e: extraKm, m: nearest.rank })] : []),
    ...gainsOver(target, nearest, say),
  ];
}

/** Whether nothing that was read speaks for the farther zone. */
export const gainsNothing = (target: TalkZone, nearest: TalkZone, say: Say): boolean =>
  target.zone.id !== nearest.zone.id && gainsOver(target, nearest, say).length === 0;

/** Boats and reports near one zone: published groups only, and reports are not boats. */
export function aroundZone(
  { zone, rank }: TalkZone,
  say: Say,
  locale: string,
  wants: { boats: boolean; reports: boolean },
): string[] {
  const { activity } = zone;
  if (activity?.level === 'unavailable') return [say('communityUnread')];
  const lines: string[] = [];
  if (wants.boats) {
    lines.push(
      activity?.level === 'later'
        ? say('boatsLater')
        : activity?.boats
          ? say('boatsNear', { n: rank, b: activity.boats })
          : say('boatsNearFew', { n: rank }),
      say('onlyUsers'),
    );
  }
  const list = (Object.entries(activity?.reports ?? {}) as Array<[CommunityReportCategory, number]>)
    .sort((a, b) => b[1] - a[1])
    .map(([category, count]) => `${talk(locale, category)} (${count})`)
    .join(', ');
  if (list) lines.push(say('reportsNear', { n: rank, list }), say('unverified'));
  else if (wants.reports) lines.push(say('reportsNearNone', { n: rank }));
  return lines;
}
