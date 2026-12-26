import type {
  AgentFindings,
  RiskAssessment,
  RiskFactor,
  RiskLevel,
  ZoneCheck,
} from '@saagardrishti/shared';
import {
  decidesTrip,
  effectOf,
  isSevereAlert,
  RISK_ORDER,
  WAVE_THRESHOLDS_M,
  WIND_THRESHOLDS_KMH,
} from '@saagardrishti/shared';

/**
 * Hazard scoring.
 *
 * Three rules shape this module, and all three are deliberate:
 *
 *  1. The overall level is the WORST factor, never an average. Averaging lets a
 *     calm sea hide a cyclone.
 *  2. A missing input never improves the score. If waves are unknown the
 *     assessment is marked incomplete rather than quietly reported as low.
 *  3. The advice text never tells anyone it is safe to sail. It describes the
 *     conditions and points at the authority whose call it actually is.
 */

/** Shared with the safety watch, so one wave height is never rated two ways. */
export function levelFrom(value: number, thresholds: readonly [number, number, number]): RiskLevel {
  const [moderate, high, severe] = thresholds;
  if (value >= severe) {
    return 'severe';
  }
  if (value >= high) {
    return 'high';
  }
  if (value >= moderate) {
    return 'moderate';
  }
  return 'low';
}

function worst(levels: RiskLevel[]): RiskLevel {
  const known = levels.filter((level) => level !== 'unknown');
  if (known.length === 0) {
    return 'unknown';
  }
  return known.reduce((a, b) => (RISK_ORDER[b] > RISK_ORDER[a] ? b : a));
}

/** How near a mapped boundary line has to be before it counts, and counts fully. */
const LINE_CARE_KM = 5;
const LINE_HIGH_KM = 2;

const ADVICE: Readonly<Record<RiskLevel, string>> = {
  low: 'The forecast shows no strong wind or high waves. That is not an all-clear: check the IMD bulletin and ask your harbour before you go.',
  moderate:
    'Be careful. Small boats need extra care. Check the IMD bulletin and ask your harbour before you go.',
  high: 'Better not to go: the conditions are poor. Check the IMD bulletin and ask your harbour.',
  severe:
    'Do not go. It is dangerous. Stay in harbour, secure your boat, and follow IMD and your harbour.',
  unknown:
    'There is not enough data for this place. Do not go on this alone: check the IMD bulletin and ask your harbour.',
};

/** For a low reading made without the waves, the wind or its gusts. */
const PARTLY_READ =
  'Only part of the sea forecast could be read. That is not an all-clear: check the IMD bulletin and ask your harbour before you go.';

export interface RiskInput extends AgentFindings {
  /** Alerts already filtered to those near the user. */
  nearbyAlerts?: AgentFindings['alerts'];
}

export function assessRisk(input: RiskInput): RiskAssessment {
  const factors: RiskFactor[] = [];
  let missingInputs = 0;

  // --- Significant wave height --------------------------------------------
  const maxWave = input.marine?.summary.maxWaveHeightM ?? null;
  if (maxWave !== null) {
    factors.push({
      id: 'wave_height',
      label: 'Significant wave height',
      level: levelFrom(maxWave, [
        WAVE_THRESHOLDS_M.slight,
        WAVE_THRESHOLDS_M.moderate,
        WAVE_THRESHOLDS_M.rough,
      ]),
      observed: `${maxWave.toFixed(1)} m peak`,
      threshold: `moderate ≥ ${WAVE_THRESHOLDS_M.slight} m, high ≥ ${WAVE_THRESHOLDS_M.moderate} m, severe ≥ ${WAVE_THRESHOLDS_M.rough} m`,
      sourceId: 'open-meteo-marine',
    });
  } else {
    missingInputs += 1;
  }

  // --- Wind ----------------------------------------------------------------
  const windSource = input.weather?.sourceId ?? 'open-meteo-forecast';
  const maxWind = input.weather?.summary.maxWindSpeedKmh ?? null;
  const maxGust = input.weather?.summary.maxWindGustKmh ?? null;
  const windValue =
    maxGust !== null && maxWind !== null ? Math.max(maxWind, maxGust) : (maxWind ?? maxGust);

  // Gusts are stronger than the steady wind. Without them it is only partly read.
  if (windValue === null || maxGust === null) missingInputs += 1;
  if (windValue !== null) {
    factors.push({
      id: 'wind_speed',
      label: 'Wind speed',
      level: levelFrom(windValue, [
        WIND_THRESHOLDS_KMH.fresh,
        WIND_THRESHOLDS_KMH.strong,
        WIND_THRESHOLDS_KMH.gale,
      ]),
      observed: `${windValue.toFixed(0)} km/h peak${maxGust !== null ? ' (including gusts)' : ''}`,
      threshold: `moderate ≥ ${WIND_THRESHOLDS_KMH.fresh}, high ≥ ${WIND_THRESHOLDS_KMH.strong}, severe ≥ ${WIND_THRESHOLDS_KMH.gale} km/h`,
      sourceId: windSource,
    });
  }

  // --- Visibility ----------------------------------------------------------
  const visibility = input.weather?.summary.minVisibilityM ?? null;
  if (visibility !== null) {
    factors.push({
      id: 'visibility',
      label: 'Visibility',
      level: visibility < 1000 ? 'high' : visibility < 4000 ? 'moderate' : 'low',
      observed: `${(visibility / 1000).toFixed(1)} km minimum`,
      threshold: 'moderate < 4 km, high < 1 km',
      sourceId: windSource,
    });
  }

  // --- Cyclone proximity ---------------------------------------------------
  const cyclones = input.cyclones ?? [];
  if (cyclones.length > 0) {
    const nearest = cyclones
      .map((track) => track.nearestDistanceKm)
      .filter((value): value is number => value !== null)
      .sort((a, b) => a - b)[0];

    const level: RiskLevel =
      nearest === undefined
        ? 'high'
        : nearest <= 300
          ? 'severe'
          : nearest <= 600
            ? 'high'
            : 'moderate';

    factors.push({
      id: 'cyclone',
      label: 'Active cyclonic system',
      level,
      observed:
        nearest === undefined
          ? `${cyclones.length} system(s) on the cyclone track feed`
          : `${cyclones[0]?.name ?? 'System'} about ${nearest.toFixed(0)} km away`,
      threshold: 'severe ≤ 300 km, high ≤ 600 km',
      sourceId: cyclones[0]?.sourceId ?? 'imd-cyclone',
    });
  }

  // --- Official IMD bulletin warning ---------------------------------------
  const warningBulletin = (input.bulletins ?? []).find(
    (bulletin) => bulletin.warning !== null && bulletin.warning.trim().length > 0,
  );
  if (warningBulletin?.warning) {
    factors.push({
      id: 'imd_bulletin',
      label: 'IMD bulletin in force',
      // An official warning is never rated below high: it is the authority.
      level: 'high',
      observed: warningBulletin.warning.slice(0, 160),
      threshold: 'any warning text present in the official bulletin',
      sourceId: 'imd-marine-bulletin',
    });
  }

  // IMD's open-sea bulletin can raise the reading. Its "NIL" never lowers it.
  if (input.highSeas?.stormWarning) {
    factors.push({
      id: 'high_seas_warning',
      label: 'IMD storm warning for the open sea',
      level: 'high',
      observed: input.highSeas.stormWarning.slice(0, 160),
      threshold: 'any storm warning in the official high-seas bulletin',
      sourceId: 'imd-high-seas',
    });
  }

  // IMD's tropical outlook warning for this coast. It raises the reading; its
  // silence never lowers it, and it is never the coastal bulletin.
  if (input.outlookWarning) {
    factors.push({
      id: 'outlook_warning',
      label: 'IMD tropical outlook warning for this coast',
      level: 'high',
      observed: input.outlookWarning.slice(0, 160),
      threshold: 'a wind or sea warning in the outlook that names this coast',
      sourceId: 'imd-outlook',
    });
  }

  // --- Official alerts nearby ----------------------------------------------
  const alerts = input.nearbyAlerts ?? input.alerts ?? [];
  const severe = alerts.filter(isSevereAlert);
  const worstAlert = severe
    .filter(decidesTrip)
    .sort((a, b) => (a.severity === 'extreme' ? -1 : b.severity === 'extreme' ? 1 : 0))[0];

  if (worstAlert) {
    factors.push({
      id: 'official_alert',
      label: 'Official disaster alert',
      level: worstAlert.severity === 'extreme' ? 'severe' : 'high',
      observed: worstAlert.headline.slice(0, 160),
      threshold: 'CAP severity of severe or extreme',
      sourceId: worstAlert.sourceId,
    });
  }

  // Heat or cold for the people aboard, or a warning nobody could make sense of:
  // a reason for care, not a ban. A land warning says nothing about the sea.
  const other = severe.find(
    (alert) => effectOf(alert) === 'withholds' || alert.reading?.relevance === 'personal',
  );
  if (!worstAlert && other) {
    factors.push({
      id: 'official_alert_other',
      label: 'Official warning, effect on the sea not known',
      level: 'moderate',
      observed: other.headline.slice(0, 160),
      threshold: 'a severe warning about people, or one whose relevance is not known',
      sourceId: other.sourceId,
    });
  }

  // --- Jurisdiction --------------------------------------------------------
  const geofence = input.geofence;
  if (geofence) {
    // The 12 nm line is a jurisdiction, not a hazard: crossing it made a calm
    // sea "moderate". It is still reported, as a position, in the answer.
    const flagged = geofence.checks.filter(
      (check) => check.warning !== null && check.zone.kind !== 'territorial_waters',
    );
    // A line from a treaty text or a research dataset is only a distance here: close
    // to it is a reason for care, and a harbour 15 km off is no hazard by that.
    const levelOf = ({ zone, inside, distanceToBoundaryKm }: ZoneCheck): RiskLevel => {
      if (zone.kind === 'international_boundary') {
        if (zone.dataClass === undefined || distanceToBoundaryKm <= LINE_HIGH_KM) return 'high';
        return distanceToBoundaryKm <= LINE_CARE_KM ? 'moderate' : 'low';
      }
      return zone.kind === 'eez' && !inside ? 'high' : 'moderate';
    };
    const lead = [...flagged].sort((a, b) => RISK_ORDER[levelOf(b)] - RISK_ORDER[levelOf(a)])[0];
    if (lead && levelOf(lead) !== 'low') {
      factors.push({
        id: 'jurisdiction',
        label: 'Maritime boundary',
        level: levelOf(lead),
        observed: lead.warning ?? 'Near a restricted area',
        threshold: `inside or within 20 km of a boundary or restricted area; a mapped boundary line counts from ${LINE_CARE_KM} km`,
        sourceId: 'saagardrishti-db',
      });
    }
  }

  const level = worst(factors.map((factor) => factor.level));

  // Score is for display only; the factors are the real output.
  const score =
    level === 'unknown'
      ? 0
      : Math.min(
          100,
          Math.round(
            (factors.reduce((sum, factor) => sum + Math.max(0, RISK_ORDER[factor.level]), 0) /
              Math.max(1, factors.length * 3)) *
              60 +
              Math.max(0, RISK_ORDER[level]) * 13.3,
          ),
        );

  const incomplete = missingInputs > 0 || factors.length === 0;
  return {
    level,
    score,
    factors,
    advice: level === 'low' && incomplete ? PARTLY_READ : ADVICE[level],
    incomplete,
  };
}

export { worst as worstRiskLevel };
