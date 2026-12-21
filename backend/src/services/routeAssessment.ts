import {
  ROUTE_RULES,
  SAFETY_RULES,
  SEVERITY_RANK,
  isSuggestable,
  WAVE_THRESHOLDS_M,
  WIND_THRESHOLDS_KMH,
  type GeoPoint,
  type MarineForecast,
  type Position,
  type RiskLevel,
  type RouteNote,
  type RouteOption,
  type RouteSample,
  type RouteStatus,
  type RouteWarning,
  type WeatherForecast,
} from '@saagardrishti/shared';

import { levelFrom } from './riskService';
import { THUNDERSTORM_CODE } from '../agents/weatherAgent';
import { haversineKm, roundTo } from '../utils/geo';

/**
 * Judging a path: conditions along it at the time the boat would be there,
 * what rules it out, and how it compares with the others.
 *
 * Pure and deterministic. No model is asked, missing evidence never counts in
 * a path's favour, and what rules a path out is settled before any cost is
 * compared, so no saving in distance or time can buy it back.
 */

// --- Sampling -----------------------------------------------------------------

/** Points along a path with the time the boat would reach each, ends included. */
export function samplePoints(
  path: readonly GeoPoint[],
  departAt: Date,
  speedKmh: number,
): Array<Pick<RouteSample, 'point' | 'alongKm' | 'at'>> {
  const marks = [0];
  for (let i = 1; i < path.length; i += 1) {
    marks.push(
      (marks[i - 1] as number) + haversineKm(path[i - 1] as GeoPoint, path[i] as GeoPoint),
    );
  }
  const total = marks.at(-1) ?? 0;
  const count = Math.min(
    ROUTE_RULES.maxSamples,
    Math.max(ROUTE_RULES.minSamples, Math.ceil(total / ROUTE_RULES.sampleEveryKm) + 1),
  );
  return Array.from({ length: count }, (_, index) => {
    const along = (total * index) / (count - 1);
    const next = Math.max(
      1,
      marks.findIndex((mark) => mark >= along - 1e-9),
    );
    const start = marks[next - 1] as number;
    const length = (marks[next] as number) - start;
    const t = length === 0 ? 0 : Math.min(1, Math.max(0, (along - start) / length));
    const [a, b] = [path[next - 1] as GeoPoint, path[next] as GeoPoint];
    return {
      point: {
        latitude: a.latitude + (b.latitude - a.latitude) * t,
        longitude: a.longitude + (b.longitude - a.longitude) * t,
      },
      alongKm: roundTo(along, 1),
      at: new Date(departAt.getTime() + (along / speedKmh) * 3_600_000).toISOString(),
    };
  });
}

/** The forecast hour for that moment, or null when the forecast has none near it. */
function hourAt<T extends { time: string }>(hours: readonly T[], at: string): T | null {
  const wanted = Date.parse(at);
  let best: { hour: T; off: number } | null = null;
  for (const hour of hours) {
    const off = Math.abs(Date.parse(hour.time) - wanted);
    if (off <= ROUTE_RULES.sampleToleranceMs && (!best || off < best.off)) best = { hour, off };
  }
  return best?.hour ?? null;
}

export function readSample(
  where: Pick<RouteSample, 'point' | 'alongKm' | 'at'>,
  marine: MarineForecast | null,
  weather: WeatherForecast | null,
): RouteSample {
  const sea = marine && hourAt(marine.hours, where.at);
  const air = weather && hourAt(weather.hours, where.at);
  const sample = {
    ...where,
    waveM: sea?.waveHeightM ?? null,
    swellM: sea?.swellWaveHeightM ?? null,
    swellPeriodS: sea?.swellPeriodS ?? null,
    windKmh: air?.windSpeedKmh ?? null,
    gustKmh: air?.windGustKmh ?? null,
    windFromDeg: air?.windDirectionDeg ?? null,
    currentKmh: sea?.currentVelocityKmh ?? null,
    currentToDeg: sea?.currentDirectionDeg ?? null,
    visibilityM: air?.visibilityM ?? null,
    thunderstorm: air?.weatherCode == null ? null : air.weatherCode >= THUNDERSTORM_CODE,
  };
  return { ...sample, level: sampleLevel(sample) };
}

const LEVELS: readonly RiskLevel[] = ['unknown', 'low', 'moderate', 'high', 'severe'];
const worstOf = (levels: readonly RiskLevel[]): RiskLevel =>
  LEVELS[Math.max(0, ...levels.map((level) => LEVELS.indexOf(level)))] ?? 'unknown';

/** Same levels as the rest of the platform uses; its own, not an official limit. */
function sampleLevel(sample: Omit<RouteSample, 'level'>): RiskLevel {
  const { slight, moderate, rough } = WAVE_THRESHOLDS_M;
  const { fresh, strong, gale } = WIND_THRESHOLDS_KMH;
  const wind = strongestWind(sample);
  const [murky, blind] = SAFETY_RULES.visibilityThresholdsM;
  return worstOf([
    sample.waveM === null ? 'unknown' : levelFrom(sample.waveM, [slight, moderate, rough]),
    sample.swellM === null ? 'unknown' : levelFrom(sample.swellM, SAFETY_RULES.swellThresholdsM),
    wind === null ? 'unknown' : levelFrom(wind, [fresh, strong, gale]),
    sample.thunderstorm ? 'high' : 'unknown',
    sample.visibilityM !== null && sample.visibilityM < murky
      ? sample.visibilityM < blind
        ? 'high'
        : 'moderate'
      : 'unknown',
  ]);
}

const strongestWind = (sample: Pick<RouteSample, 'windKmh' | 'gustKmh'>): number | null =>
  sample.windKmh === null && sample.gustKmh === null
    ? null
    : Math.max(sample.windKmh ?? 0, sample.gustKmh ?? 0);

// --- Cost -----------------------------------------------------------------------

const isComplete = (sample: RouteSample): boolean =>
  sample.waveM !== null && strongestWind(sample) !== null;

const highest = (values: ReadonlyArray<number | null>): number | null => {
  const known = values.filter((value): value is number => value !== null);
  return known.length === 0 ? null : Math.max(...known);
};

/** What a stretch with no forecast is assumed to be like at best. */
const UNKNOWN_LOAD = 0.5;

/**
 * Hours at sea, each weighted by the largest of waves, swell and wind as a
 * share of this platform's own "severe" level. A DEMONSTRATION HEURISTIC for
 * putting paths in order, not a validated measure of danger. A stretch with no
 * forecast counts as the worst stretch that has one, and never as calm.
 */
export function exposureOf(samples: readonly RouteSample[]): number | null {
  if (samples.length < 2 || !samples.some(isComplete)) return null;
  const load = (sample: RouteSample): number =>
    Math.max(
      (sample.waveM ?? 0) / WAVE_THRESHOLDS_M.rough,
      (sample.swellM ?? 0) / SAFETY_RULES.swellThresholdsM[2],
      (strongestWind(sample) ?? 0) / WIND_THRESHOLDS_KMH.gale,
    );
  const worst = Math.max(UNKNOWN_LOAD, ...samples.map(load));
  const loads = samples.map((sample) => (isComplete(sample) ? load(sample) : worst));
  let total = 0;
  for (let i = 1; i < samples.length; i += 1) {
    const hours =
      (Date.parse((samples[i] as RouteSample).at) -
        Date.parse((samples[i - 1] as RouteSample).at)) /
      3_600_000;
    total += (hours * ((loads[i - 1] as number) + (loads[i] as number))) / 2;
  }
  return roundTo(total, 3);
}

// --- Verdict --------------------------------------------------------------------

export interface Findings {
  samples: RouteSample[];
  warnings: RouteWarning[];
  /** Areas it passes through that are not known to prohibit it. */
  areas: string[];
  /** Those of them drawn only approximately: whether it really does is not known. */
  approximateAreas?: string[];
  /** Passes outside the approximate outline of Indian waters. */
  outsideWaters: boolean;
  /** Countries whose mapped boundary it goes over. */
  borders?: string[];
  /** User-reported hazards close to it. */
  communityReports: number;
  /** At least one official warning source was read. */
  warningsRead: boolean;
  /** False for a GPS position too old or too rough to start from. */
  positionUsable: boolean;
  /** The user's own limit. */
  maxWaveHeightM: number | null;
  /** On the way back, "do not go to sea" is a reason to hurry, not to stay out. */
  returning: boolean;
}

export type Verdict = Pick<
  RouteOption,
  'status' | 'reasons' | 'samples' | 'coverage' | 'worst' | 'exposure' | 'warnings'
>;

export function judgeRoute(findings: Findings): Verdict {
  const { samples, warnings } = findings;
  const coverage = samples.length === 0 ? 0 : samples.filter(isComplete).length / samples.length;
  const worst: RouteOption['worst'] = {
    level: worstOf(samples.map((sample) => sample.level)),
    waveM: highest(samples.map((sample) => sample.waveM)),
    swellM: highest(samples.map((sample) => sample.swellM)),
    windKmh: highest(samples.map((sample) => sample.windKmh)),
    gustKmh: highest(samples.map((sample) => sample.gustKmh)),
  };

  const out: RouteNote[] = [];
  const unsure: RouteNote[] = [];
  const care: RouteNote[] = [];

  for (const warning of warnings) {
    if (warning.prohibits && !findings.returning) {
      out.push({ code: 'ex_prohibited', params: { issuer: warning.source.name } });
      break;
    }
  }
  const limit = findings.maxWaveHeightM;
  if (limit !== null && worst.waveM !== null && worst.waveM > limit) {
    out.push({ code: 'ex_limit', params: { v: worst.waveM.toFixed(1), limit } });
  }

  // Nobody here can clear a crossing. On the way back it is said and not held
  // against the path: a boat on the other side has to be able to come home.
  for (const neighbour of findings.borders ?? []) {
    if (findings.returning) care.push({ code: 'ca_boundary', params: { neighbour } });
    else unsure.push({ code: 'in_boundary', params: { neighbour } });
  }
  if (!findings.positionUsable) unsure.push({ code: 'in_position' });
  if (coverage < ROUTE_RULES.minCoverage) unsure.push({ code: 'in_forecast' });
  if (!findings.warningsRead) unsure.push({ code: 'warnings_unverified' });

  const official = warnings.filter((warning) => warning.source.official);
  if (official.length > 0) care.push({ code: 'ca_warning', params: { n: official.length } });
  const cyclone = warnings.find((warning) => warning.code === 'cyclone_near');
  if (cyclone) {
    care.push({
      code: 'ca_cyclone',
      params: { name: cyclone.params.name ?? '', d: Math.round(cyclone.distanceKm ?? 0) },
    });
  }
  const wind = highest([worst.windKmh, worst.gustKmh]);
  if (worst.waveM !== null && worst.waveM >= WAVE_THRESHOLDS_M.slight) {
    care.push({ code: 'ca_waves', params: { v: worst.waveM.toFixed(1) } });
  }
  if (worst.swellM !== null && worst.swellM >= SAFETY_RULES.swellThresholdsM[0]) {
    care.push({ code: 'ca_swell', params: { v: worst.swellM.toFixed(1) } });
  }
  if (wind !== null && wind >= WIND_THRESHOLDS_KMH.fresh) {
    care.push({ code: 'ca_wind', params: { v: Math.round(wind) } });
  }
  if (samples.some((sample) => sample.thunderstorm)) care.push({ code: 'ca_storm' });
  const clearest = samples
    .map((sample) => sample.visibilityM)
    .filter((value): value is number => value !== null);
  const murk = Math.min(Infinity, ...clearest);
  if (murk < SAFETY_RULES.visibilityThresholdsM[0]) {
    care.push({ code: 'ca_visibility', params: { v: (murk / 1000).toFixed(1) } });
  }
  for (const name of findings.areas) {
    // An outline nobody official drew cannot say that a route goes through the area.
    const approximate = findings.approximateAreas?.includes(name) === true;
    care.push({ code: approximate ? 'ca_zone_approx' : 'ca_zone', params: { name } });
  }
  if (findings.outsideWaters) care.push({ code: 'ca_outside' });
  if (findings.communityReports > 0) {
    care.push({ code: 'ca_community', params: { n: findings.communityReports } });
  }
  if (coverage < 1 && coverage >= ROUTE_RULES.minCoverage) {
    care.push({ code: 'ca_forecast_partial' });
  }

  const status: RouteStatus =
    out.length > 0
      ? 'excluded'
      : unsure.length > 0
        ? 'insufficient_evidence'
        : care.length > 0
          ? 'caution'
          : 'candidate_for_comparison';
  return {
    status,
    reasons: [...out, ...unsure, ...care],
    samples,
    coverage: roundTo(coverage, 2),
    worst,
    exposure: exposureOf(samples),
    warnings,
  };
}

// --- Comparison -----------------------------------------------------------------

const STATUS_ORDER: readonly RouteStatus[] = [
  'candidate_for_comparison',
  'caution',
  'insufficient_evidence',
  'excluded',
];

/** Comparable parts of an option, for ranking. */
type Ranked = Pick<
  RouteOption,
  'id' | 'strategy' | 'status' | 'exposure' | 'worst' | 'warnings'
> & {
  plan: { totalDistanceKm: number } | null;
};

const distanceOf = (option: Ranked): number => option.plan?.totalDistanceKm ?? Infinity;
const similar = (a: Ranked, b: Ranked): boolean =>
  a.exposure !== null &&
  b.exposure !== null &&
  Math.abs(a.exposure - b.exposure) <=
    ROUTE_RULES.similarExposure * Math.max(a.exposure, b.exposure);

/**
 * Best first. What rules a path out, or leaves it unknown, comes before any
 * cost; then the level of the worst stretch; then exposure; and distance only
 * between paths that are otherwise alike.
 */
export function rankOptions<T extends Ranked>(options: readonly T[]): T[] {
  // "Alike" is not transitive, so near-ties are settled against the best left.
  const left = [...options].sort(
    (a, b) =>
      STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
      LEVELS.indexOf(a.worst.level) - LEVELS.indexOf(b.worst.level) ||
      (a.exposure ?? Infinity) - (b.exposure ?? Infinity) ||
      distanceOf(a) - distanceOf(b),
  );
  const ranked: T[] = [];
  while (left.length > 0) {
    const best = left[0] as T;
    const alike = left.filter(
      (option) =>
        option === best ||
        (option.status === best.status &&
          option.worst.level === best.worst.level &&
          similar(option, best)),
    );
    const next = alike.reduce((a, b) => (distanceOf(b) < distanceOf(a) ? b : a));
    ranked.push(next);
    left.splice(left.indexOf(next), 1);
  }
  return ranked;
}

/**
 * Which option to look at first, and why. Null when none may be put forward:
 * nothing known well enough, or, for a trip that has not started, a sea or a
 * warning so severe that choosing a path to it would be the wrong advice.
 */
export function selectOption<T extends RouteOption>(
  ranked: readonly T[],
  returning: boolean,
  preferCalm = false,
): { selected: T | null; why: RouteNote } {
  const eligible = ranked.filter(
    (option) =>
      option.plan !== null &&
      isSuggestable(option.status) &&
      (returning ||
        (option.worst.level !== 'severe' &&
          option.warnings.every(
            (warning) => SEVERITY_RANK[warning.severity] < SEVERITY_RANK.extreme,
          ))),
  );
  const selected =
    (preferCalm ? eligible.find((option) => option.strategy === 'calmer') : undefined) ??
    eligible[0];
  if (!selected) return { selected: null, why: { code: 'se_none' } };
  if (eligible.length === 1) return { selected, why: { code: 'se_only' } };

  const direct = eligible.find(
    (option) => option.strategy === 'shortest' && option.destination.id === selected.destination.id,
  );
  const [calmM, directM] = [selected.worst.waveM, direct?.worst.waveM ?? null];
  if (selected.strategy === 'calmer' && direct && calmM !== null && directM !== null) {
    return {
      selected,
      why: {
        code: 'se_calmer',
        params: {
          km: Math.max(1, Math.round(distanceOf(selected) - distanceOf(direct))),
          a: calmM.toFixed(1),
          b: directM.toFixed(1),
        },
      },
    };
  }
  const others = eligible.filter((option) => option !== selected);
  const shorter = others.some(
    (option) => similar(option, selected) && distanceOf(option) >= distanceOf(selected),
  );
  return { selected, why: { code: shorter ? 'se_shorter' : 'se_lower' } };
}

// --- Shapes ---------------------------------------------------------------------

/** Whether a path passes through, or starts or ends in, an area the issuer drew. */
export function pathTouchesRing(path: readonly Position[], ring: readonly Position[]): boolean {
  const inside = ([x, y]: Position): boolean => {
    let within = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const [xi, yi] = ring[i] as Position;
      const [xj, yj] = ring[j] as Position;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) within = !within;
    }
    return within;
  };
  const side = (a: Position, b: Position, c: Position): number =>
    Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  if (path.some(inside)) return true;
  for (let i = 1; i < path.length; i += 1) {
    const [a, b] = [path[i - 1] as Position, path[i] as Position];
    for (let k = 0, j = ring.length - 1; k < ring.length; j = k, k += 1) {
      const [c, d] = [ring[j] as Position, ring[k] as Position];
      if (side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)) return true;
    }
  }
  return false;
}

const STAY_ASHORE = new RegExp(
  [
    String.raw`\b(not|never|refrain from|avoid)\b[^.;]{0,60}\b(ventur\w*|(go(ing)?|put(ting)?) (out )?(in)?to (the )?(deep )?seas?)\b`,
    String.raw`\bfishing( activit(y|ies)| operations?)?\b[^.;]{0,30}\b(suspended|banned|prohibited)\b`,
    String.raw`\b(total |complete )?suspension of fishing\b`,
  ].join('|'),
  'i',
);

/** Whether an issuer's own words tell fishermen to stay ashore. */
export const tellsToStayAshore = (text: string): boolean => STAY_ASHORE.test(text);
