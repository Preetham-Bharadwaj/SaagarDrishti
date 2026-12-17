import {
  rankPfz,
  WAVE_THRESHOLDS_M,
  WIND_THRESHOLDS_KMH,
  type CommunityEvidence,
  type CoastalFeature,
  type GeoPoint,
  type PfzAdvisory,
  type PfzCommunityEvidence,
  type RankedPfz,
  type RiskLevel,
  type SourceRef,
  type ZoneConditions,
} from '@saagardrishti/shared';

import type { TimeWindow } from '../agents/types';
import { fetchMarineForecast, fetchWeatherForecast, sliceHours } from '../datasources';
import { logger } from '../utils/logger';
import { alertFeedStatus, findAlertsNear } from './alertService';
import { worstRiskLevel } from './riskService';

/**
 * Compares fishing zones on the water they are in, not the water the user is
 * in: the forecast at each zone for the time asked about, and any official
 * alert whose area reaches it.
 *
 * INCOIS does not rank its zones and neither does this claim to on its behalf.
 * The order comes from `rankPfz` (distance, advisory date, estimated pressure,
 * plus the checks here) and is always presented as SaagarDrishti's own.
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
  const days = Date.parse(window.toIso) - Date.now() > 2 * 86_400_000 ? 4 : 3;
  const [marine, weather, feed, alerts] = await Promise.all([
    fetchMarineForecast(point, days),
    fetchWeatherForecast(point, days),
    alertFeedStatus().catch(() => null),
    // Only alerts that PostGIS can actually place over the zone.
    findAlertsNear(point, ZONE_ALERT_RADIUS_KM, { limit: 3, includeUnlocated: false }).catch(
      (error: unknown) => {
        logger.debug({ err: error }, 'Could not check alerts at a fishing zone');
        return null;
      },
    ),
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
        (alerts ?? []).find((alert) => alert.severity === 'extreme' || alert.severity === 'severe')
          ?.headline ?? null,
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

/** The numbering used in the answer, on the cards and on the map. */
export function rankZones(
  advisories: PfzAdvisory[],
  location: GeoPoint | null,
  harbours: CoastalFeature[],
): RankedPfz[] {
  return rankPfz(advisories, location, harbours);
}

export type CrowdingComparison =
  | { kind: 'fewest'; pfzId: string; observed: number }
  /** Nobody reported from enough zones to compare them. */
  | { kind: 'not_comparable'; observed: number };

const activity = (evidence: CommunityEvidence): number =>
  evidence.participatingVessels + evidence.crowdingReports;

/**
 * Which zone has the fewest reported boats.
 *
 * Only zones somebody has actually reported from take part. A zone with no
 * reports is unknown, not quiet, so it can never win; with fewer than two
 * observed zones, or a tie, there is nothing honest to conclude.
 */
export function compareCrowding(around: readonly PfzCommunityEvidence[]): CrowdingComparison {
  const observed = around
    .filter(({ evidence }) => evidence.status === 'available' || evidence.status === 'limited')
    .sort((a, b) => activity(a.evidence) - activity(b.evidence));
  const [least, next] = observed;
  return least && next && activity(least.evidence) < activity(next.evidence)
    ? { kind: 'fewest', pfzId: least.pfzId, observed: observed.length }
    : { kind: 'not_comparable', observed: observed.length };
}
