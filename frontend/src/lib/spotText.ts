import type { ZoneStanding } from '@saagardrishti/shared';

import { restrictionReason } from './boundaryLook';
import type { RankedPfz } from './pfzRanking';
import type { Translate, UiKey } from './i18n';

/**
 * One wording for a ranked fishing spot, used by the chat cards, the map list
 * and the map labels alike, so "spot 1", "nearest" and the reason under it
 * can never disagree between them. Every label is a comparison `rankPfz`
 * already made from the zone's own figures; nothing here judges anything.
 */
export const WHY_TEXT: Record<RankedPfz['whyKind'], UiKey> = {
  old: 'pfzWhyOld',
  far: 'pfzWhyFar',
  unchecked: 'pfzWhyUnchecked',
  partial: 'pfzWhyPartial',
  avoid: 'pfzWhyAvoid',
  rough: 'pfzWhyRough',
  nearest: 'pfzWhyNearest',
  nearestChecked: 'pfzWhyNearestChecked',
  lowerWaves: 'pfzWhyLowerWaves',
  alternative: 'pfzWhyAlternative',
};

/** "27 km away", or "distance unknown". */
export function distanceText(zone: RankedPfz, t: Translate): string {
  return zone.distanceKm === null
    ? t('distanceUnknown')
    : t('distanceAway', { d: zone.distanceKm.toFixed(0) });
}

/**
 * The spot's one-line reason, in the user's language. `zone.why` is the same
 * sentence in English, kept for the exported report.
 */
export function whyText(zone: RankedPfz, t: Translate, locale = 'en'): string {
  if (zone.whyKind === 'avoid') {
    const { restriction, geofenceWarning } = zone.advisory;
    // The API's own English sentence, where no other wording is certain.
    return t('pfzWhyAvoid', {
      w: restrictionReason(restriction, t, locale) ?? geofenceWarning ?? '',
    });
  }
  return t(WHY_TEXT[zone.whyKind], { d: distanceText(zone, t) });
}

export type SpotTag = {
  key: UiKey;
  tone: 'good' | 'info' | 'warn' | 'bad' | 'neutral';
  /** A fact to compare by, not a decision: shown as plain words, never a badge. */
  quiet?: boolean;
};

const STANDING_TAG: Readonly<Record<Exclude<ZoneStanding, null>, SpotTag>> = {
  recommended: { key: 'pfzRecommended', tone: 'good' },
  route_not_verified: { key: 'tagNotYet', tone: 'warn' },
  warnings_not_verified: { key: 'tagNotYet', tone: 'warn' },
  route_checking: { key: 'tagRouteChecking', tone: 'neutral' },
  not_suggested: { key: 'tagNotSuggested', tone: 'bad' },
};

/**
 * One decision, then the plain facts to compare by. "Nearest" is a distance, not
 * advice, so it is never a badge beside the decision. `fewerBoats` is
 * set only from real community reports (`compareCrowding`); there is no
 * other way for a spot to be called less busy. `standing` comes from the one
 * judgement of the trip: a place in the list alone never says "Recommended".
 */
export function spotTags(
  zone: RankedPfz,
  standing: ZoneStanding = null,
  fewerBoats = false,
): SpotTag[] {
  const tags: SpotTag[] = [];
  if (!zone.usable) return [{ key: 'pfzOldBadge', tone: 'warn' }];
  if (zone.advisory.geofenceWarning) tags.push({ key: 'pfzAvoidBadge', tone: 'bad' });
  else if (standing) tags.push(STANDING_TAG[standing]);
  if (zone.nearest) tags.push({ key: 'tagNearest', tone: 'info', quiet: true });
  if (zone.lowerWaves) tags.push({ key: 'tagLowerWaves', tone: 'info', quiet: true });
  if (fewerBoats) tags.push({ key: 'tagFewerBoats', tone: 'info', quiet: true });
  if (zone.check !== 'full' && !zone.advisory.geofenceWarning && standing === null) {
    tags.push({ key: 'tagMoreInfo', tone: 'warn' });
  }
  if (tags.length === 0 && !zone.recommended)
    tags.push({ key: 'tagAlternative', tone: 'neutral', quiet: true });
  return tags;
}

/** The short label drawn on the map: "Spot 1 · 27 km". */
export function spotLabel(zone: RankedPfz, t: Translate): string {
  const name = t('spotTitle', { n: zone.rank });
  return zone.distanceKm === null ? name : `${name} · ${zone.distanceKm.toFixed(0)} km`;
}
