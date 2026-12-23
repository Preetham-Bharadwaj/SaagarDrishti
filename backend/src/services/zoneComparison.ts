import {
  decidesTrip,
  isSevereAlert,
  rankPfz,
  unavailableActivity,
  WAVE_THRESHOLDS_M,
  WIND_THRESHOLDS_KMH,
  type GeoPoint,
  type PfzAdvisory,
  type RiskLevel,
  type SourceRef,
  type ZoneActivity,
  type ZoneConditions,
  type ZonePreference,
  type ZoneRankFact,
} from '@saagardrishti/shared';

import { forecastDaysFor, type TimeWindow } from '../agents/types';
import { fetchMarineForecast, fetchWeatherForecast, sliceHours } from '../datasources';
import { logger } from '../utils/logger';
import { alertFeedStatus, findAlertsNear } from './alertService';
import { activityAroundZones, comparablePfz } from './communityService';
import { matchShownZone, type ShownZone } from './conversationContext';
import { worstRiskLevel } from './riskService';

/**
 * Compares fishing zones on the water they are in, not the water the user is
 * in: the forecast at each zone for the time asked about, and any official
 * alert whose area reaches it.
 *
 * INCOIS does not rank its zones and neither does this claim to on its behalf.
 * The order comes from `rankPfz` (the checks here, then distance, then boats shared
 * near zones that are otherwise alike, then advisory date) and is always presented as SaagarDrishti's own.
 */

const ZONE_ALERT_RADIUS_KM = 5;

function grade(value: number | null, steps: readonly [number, number, number]): RiskLevel {
  if (value === null) return 'unknown';
  return value >= steps[2]
    ? 'severe'
    : value >= steps[1]
      ? 'high'
      : value >= steps[0]
        ? 'moderate'
        : 'low';
}

function peak(values: Array<number | null>): number | null {
  const present = values.filter((value): value is number => value !== null);
  return present.length > 0 ? Math.max(...present) : null;
}

async function conditionsAt(
  point: GeoPoint,
  window: TimeWindow,
): Promise<{ conditions: ZoneConditions; sources: SourceRef[] }> {
  const days = forecastDaysFor(window);
  const [marine, weather, feed, alerts] = await Promise.all([
    fetchMarineForecast(point, days),
    fetchWeatherForecast(point, days),
    alertFeedStatus().catch(() => null),
    // Only alerts that PostGIS can actually place over the zone.
    findAlertsNear(point, ZONE_ALERT_RADIUS_KM, {
      limit: 3,
      includeUnlocated: false,
      trip: window,
    }).catch((error: unknown) => {
      logger.debug({ err: error }, 'Could not check alerts at a fishing zone');
      return null;
    }),
  ]);

  const wave = marine.ok
    ? peak(
        sliceHours(marine.value.hours, window.fromIso, window.toIso).map(
          (hour) => hour.waveHeightM,
        ),
      )
    : null;
  const wind = weather.ok
    ? peak(
        sliceHours(weather.value.hours, window.fromIso, window.toIso).flatMap((hour) => [
          hour.windSpeedKmh,
          hour.windGustKmh,
        ]),
      )
    : null;

  return {
    conditions: {
      windowLabel: window.label,
      maxWaveHeightM: wave,
      maxWindKmh: wind,
      level: worstRiskLevel([
        grade(wave, [
          WAVE_THRESHOLDS_M.slight,
          WAVE_THRESHOLDS_M.moderate,
          WAVE_THRESHOLDS_M.rough,
        ]),
        grade(wind, [
          WIND_THRESHOLDS_KMH.fresh,
          WIND_THRESHOLDS_KMH.strong,
          WIND_THRESHOLDS_KMH.gale,
        ]),
      ]),
      officialWarning:
        (alerts ?? []).find((alert) => decidesTrip(alert) && isSevereAlert(alert))?.headline ??
        null,
      warningsChecked: alerts !== null && feed?.status === 'checked',
    },
    sources: [marine.source, weather.source],
  };
}

/** Attaches each zone's own conditions. A zone that cannot be read stays `unknown`. */
export async function attachZoneConditions(
  advisories: PfzAdvisory[],
  window: TimeWindow,
): Promise<{ advisories: PfzAdvisory[]; sources: SourceRef[]; checked: number }> {
  const sources: SourceRef[] = [];
  let checked = 0;
  const compared = await Promise.all(
    advisories.map(async (advisory) => {
      if (!advisory.nearestPoint) {
        return advisory;
      }
      const { conditions, sources: used } = await conditionsAt(advisory.nearestPoint, window);
      sources.push(...used);
      if (conditions.level !== 'unknown') {
        checked += 1;
      }
      return { ...advisory, conditions };
    }),
  );
  return { advisories: compared, sources, checked };
}

/**
 * The numbering used in the answer, on the cards and on the map. Zones among `shown`,
 * the list the question is still about, keep its numbers while they stand alike. Each
 * zone carries its number away with it: the phone sorts them again by itself, and must
 * come to the same ones.
 */
export function numberZones(
  zones: PfzAdvisory[],
  location: GeoPoint | null,
  prefer: ZonePreference = 'overall',
  shown: readonly ShownZone[] = [],
): { zones: PfzAdvisory[]; facts: ZoneRankFact[] } {
  const before = new Map<string, number>();
  for (const zone of shown) {
    const same = matchShownZone(zone, zones);
    if (same && !before.has(same.id)) before.set(same.id, zone.rank);
  }
  const ranked = rankPfz(
    zones.map((zone) => {
      const shownAs = before.get(zone.id);
      return shownAs === undefined ? zone : { ...zone, shownAs };
    }),
    location,
    [],
    new Date(),
    prefer,
  );
  const rankOf = new Map(ranked.map((zone) => [zone.advisory.id, zone.rank]));
  return {
    zones: zones.map((zone) => {
      const shownAs = rankOf.get(zone.id);
      return shownAs === undefined ? zone : { ...zone, shownAs };
    }),
    facts: ranked.map((zone) => ({
      id: zone.advisory.id,
      rank: zone.rank,
      recommended: zone.recommended,
      nearest: zone.nearest,
      lowerWaves: zone.lowerWaves,
      fewerBoats: zone.fewerBoats,
      extraKm: zone.extraKm,
      check: zone.check,
    })),
  };
}

/**
 * Adds what fishermen share near each zone. It is read beside the conditions and never
 * mixed with them: nothing here can change what a zone's sea or warnings say. When it
 * cannot be read every zone says so, and the order is what it would have been.
 */
export async function attachZoneActivity(
  advisories: PfzAdvisory[],
  window: TimeWindow,
  viewerId: string | null,
): Promise<PfzAdvisory[]> {
  let activity: Map<string, ZoneActivity>;
  try {
    activity = await activityAroundZones(
      comparablePfz(advisories),
      { from: new Date(window.fromIso) },
      viewerId,
    );
  } catch (error) {
    logger.warn({ err: error }, 'Shared boat activity near the fishing zones could not be read');
    return advisories.map((advisory) => ({ ...advisory, activity: unavailableActivity() }));
  }
  return advisories.map((advisory) => {
    const near = activity.get(advisory.id);
    return near ? { ...advisory, activity: near } : advisory;
  });
}
