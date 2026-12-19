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
export function whyText(zone: RankedPfz, t: Translate): string {
  // The geofence text comes from the API's own check and is quoted unchanged.
  if (zone.whyKind === 'avoid') return t('pfzWhyAvoid', { w: zone.advisory.geofenceWarning ?? '' });
  return t(WHY_TEXT[zone.whyKind], { d: distanceText(zone, t) });
}

export type SpotTag = { key: UiKey; tone: 'good' | 'info' | 'warn' | 'bad' | 'neutral' };

/**
 * The few labels a spot card shows, most important first. `fewerBoats` is
 * set only from real community reports (`compareCrowding`); there is no
 * other way for a spot to be called less busy.
 */
export function spotTags(zone: RankedPfz, fewerBoats = false): SpotTag[] {
  const tags: SpotTag[] = [];
  if (!zone.usable) return [{ key: 'pfzOldBadge', tone: 'warn' }];
  if (zone.advisory.geofenceWarning) tags.push({ key: 'pfzAvoidBadge', tone: 'bad' });
  if (zone.recommended) tags.push({ key: 'pfzRecommended', tone: 'good' });
  if (zone.nearest) tags.push({ key: 'tagNearest', tone: 'info' });
  if (zone.lowerWaves) tags.push({ key: 'tagLowerWaves', tone: 'info' });
  if (fewerBoats) tags.push({ key: 'tagFewerBoats', tone: 'info' });
  if (zone.check !== 'full' && !zone.advisory.geofenceWarning) {
    tags.push({ key: 'tagMoreInfo', tone: 'warn' });
  }
  if (tags.length === 0) tags.push({ key: 'tagAlternative', tone: 'neutral' });
  return tags;
}

/** The short label drawn on the map: "Spot 1 · 27 km". */
export function spotLabel(zone: RankedPfz, t: Translate): string {
  const name = t('spotTitle', { n: zone.rank });
  return zone.distanceKm === null ? name : `${name} · ${zone.distanceKm.toFixed(0)} km`;
}
