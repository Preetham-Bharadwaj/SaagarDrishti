import type { GeoPoint, Position } from './geo';
import type { RiskLevel, RoutePlan } from './risk';
import {
  greatCircleKm,
  isActiveAlert,
  SAFETY_RULES,
  SEVERITY_RANK,
  type SafetyAlert,
  type SafetyLimitationCode,
  type SafetySourceStatus,
} from './safety';
import type { AlertSeverity } from './alerts';

/**
 * Route assessment: the contract for comparing paths over water and for
 * noticing when an earlier comparison no longer holds.
 *
 * Every path here is an experimental planning candidate on a coarse map. It
 * is not navigation, and no status below means "safe".
 */

/**
 * DEMONSTRATION HEURISTICS. They bound the work and decide when this platform
 * speaks up. None is a navigational clearance or an official limit.
 */
export const ROUTE_RULES = {
  /** Harbours compared for a return to shore. */
  harbourShortlist: 4,
  harbourRadiusKm: 200,
  /** Forecast samples along a path: one about this often, within the bounds. */
  sampleEveryKm: 25,
  minSamples: 3,
  maxSamples: 7,
  /** A forecast hour further than this from the arrival time is not evidence for it. */
  sampleToleranceMs: 90 * 60_000,
  /** Share of samples that need both waves and wind before anything is suggested. */
  minCoverage: 0.75,
  /** An assessment older than this no longer describes the sea. */
  assessmentTtlMs: 60 * 60_000,
  /** Latest departure that can be planned: the forecast goes no further usefully. */
  maxDepartureHours: 72,
  /** User-reported hazards this close to the path are mentioned. */
  communityRadiusKm: 10,
  /** Two exposures this close count as equal, and the shorter path comes first. */
  similarExposure: 0.1,
  /** A calmer path must lower the highest waves by this much to be worth showing, metres. */
  calmerByM: 0.2,
  /** Distance off the path that counts as leaving it, beyond the GPS error. */
  deviationKm: 3,
  /** Distance from where the path was planned that earns a new assessment. */
  movedKm: 10,
  /** Never re-plan by itself more often than this. */
  cooldownMs: 3 * 60_000,
  /** A saved route older than this is not shown again at all. */
  savedMaxAgeMs: 24 * 3_600_000,
} as const;

// --- Request ------------------------------------------------------------------

export type RouteDestinationType = 'fishing_zone' | 'harbour' | 'marine_point';

export interface RouteRequest {
  origin: GeoPoint;
  /** `manual` is a harbour the user picked; defaults to `gps` when `locatedAt` is given. */
  originSource?: 'gps' | 'manual';
  locatedAt?: string;
  accuracyM?: number;
  /** Harbour to leave from, chosen by a user whose position is inland. */
  departureHarbourId?: string;
  destinationType?: RouteDestinationType;
  /** Harbour id, or the advisory id of a fishing zone. */
  destinationId?: string;
  destination?: GeoPoint;
  /** A harbour name, or "nearest". */
  destinationName?: string;
  /** `return` compares harbours when no destination is given. */
  mode?: 'outbound' | 'return';
  /** ISO time. Now when absent. */
  departAt?: string;
  speedKmh?: number;
  /** The user's own limit. A route above it is excluded. */
  maxWaveHeightM?: number;
  /** Recorded and reported as unchecked: there is no depth data to check it with. */
  draftM?: number;
  preferCalm?: boolean;
  /** Harbour the boat left from, so it can be offered for the way back. */
  homeHarbourId?: string;
  /** A harbour to compare as well as the nearest ones. */
  alsoHarbourId?: string;
}

// --- Result -------------------------------------------------------------------

/** None of these means safe or navigable. */
export type RouteStatus =
  'candidate_for_comparison' | 'caution' | 'insufficient_evidence' | 'excluded';

export const ROUTE_NOTE_CODES = [
  'ex_no_path',
  'ex_land',
  'ex_restricted',
  'ex_prohibited',
  'ex_limit',
  'ex_too_far',
  'in_forecast',
  'in_position',
  'in_boundary',
  'ca_waves',
  'ca_wind',
  'ca_swell',
  'ca_storm',
  'ca_visibility',
  'ca_warning',
  'ca_cyclone',
  'ca_community',
  'ca_zone',
  'ca_zone_approx',
  'ca_outside',
  'ca_boundary',
  'ca_forecast_partial',
  'se_only',
  'se_lower',
  'se_shorter',
  'se_calmer',
  'se_none',
  'li_grid',
  'li_depth',
  'li_approach',
  'li_harbour',
  'li_speed',
  'li_departure',
] as const;

/** A fixed sentence and its figures; worded by `routeText.ts` in ten languages. */
export interface RouteNote {
  code: (typeof ROUTE_NOTE_CODES)[number] | SafetyLimitationCode;
  params?: Record<string, string | number>;
}

export interface RouteDestination {
  type: RouteDestinationType;
  id: string | null;
  name: string | null;
  point: GeoPoint;
  /** Where its position comes from. */
  source: string;
  /** Harbours only. */
  state?: string;
  kind?: string;
  /** As the crow flies. Never the distance to sail. */
  straightLineKm: number;
  /** The harbour the boat left from. */
  home?: boolean;
}

/** Forecast at one point of the path, for the hour the boat would be there. */
export interface RouteSample {
  point: GeoPoint;
  alongKm: number;
  /** Estimated time there, at the stated speed. */
  at: string;
  waveM: number | null;
  swellM: number | null;
  swellPeriodS: number | null;
  windKmh: number | null;
  gustKmh: number | null;
  windFromDeg: number | null;
  currentKmh: number | null;
  currentToDeg: number | null;
  visibilityM: number | null;
  thunderstorm: boolean | null;
  level: RiskLevel;
}

/** Wording comes from `describeSafetyAlert`, like any other alert. */
export type RouteWarning = Pick<
  SafetyAlert,
  | 'id'
  | 'code'
  | 'hazardClass'
  | 'severity'
  | 'title'
  | 'description'
  | 'params'
  | 'distanceKm'
  | 'source'
  | 'validTo'
> & {
  /** The issuer tells fishermen to stay ashore. */
  prohibits: boolean;
};

export interface RouteOption {
  id: string;
  destination: RouteDestination;
  strategy: 'shortest' | 'calmer';
  status: RouteStatus;
  /** Null when no checked path exists. */
  plan: RoutePlan | null;
  reasons: RouteNote[];
  limitations: RouteNote[];
  samples: RouteSample[];
  /** Share of samples with both a wave and a wind forecast, 0 to 1. */
  coverage: number;
  worst: {
    level: RiskLevel;
    waveM: number | null;
    swellM: number | null;
    windKmh: number | null;
    gustKmh: number | null;
  };
  /**
   * Hours at sea weighted by forecast waves, swell and wind. A relative number
   * for comparing options in one assessment; meaningless on its own.
   */
  exposure: number | null;
  warnings: RouteWarning[];
}

export interface RouteDataset {
  name: string;
  use: string;
  version: string | null;
  limits: string;
}

export interface RouteAssessment {
  requestId: string;
  assessedAt: string;
  /** After this it has to be assessed again. */
  expiresAt: string;
  mode: 'outbound' | 'return';
  /** Where the paths start. */
  origin: GeoPoint;
  /** Set when they start from a harbour instead of the user's position. */
  departure: { id: string; name: string } | null;
  departAt: string;
  speed: { kmh: number; assumed: boolean };
  /** Best first; excluded ones last. */
  options: RouteOption[];
  /** The option to look at first. Null when none may be suggested. */
  selectedId: string | null;
  selection: RouteNote;
  limitations: RouteNote[];
  sources: SafetySourceStatus[];
  datasets: RouteDataset[];
  /** The boundary data it was checked against. Null when that is not known. */
  boundaryVersion?: string | null;
}

/** A harbour the user may choose to leave from. */
export interface DepartureChoice {
  id: string;
  name: string;
  state: string;
  distanceKm: number;
}

export interface RoutePlanResponse {
  /** The first drawable option's path. Kept for callers that predate `assessment`. */
  route: RoutePlan | null;
  assessment: RouteAssessment | null;
  /** Filled when the position is inland and the user has to say where they leave from. */
  departureChoices?: DepartureChoice[];
}

// --- Pure helpers -------------------------------------------------------------

export const kmToNm = (km: number): number => km / 1.852;
export const kmhToKnots = (kmh: number): number => kmh / 1.852;

/** May be put forward at all. */
export const isSuggestable = (status: RouteStatus): boolean =>
  status === 'candidate_for_comparison' || status === 'caution';

/** Distance from a point to a path, in kilometres, and how far along it that is. */
export function distanceToPath(
  point: GeoPoint,
  path: readonly Position[],
): { km: number; alongKm: number } | null {
  let best: { km: number; alongKm: number } | null = null;
  let along = 0;
  const kx = 111.32 * Math.cos((point.latitude * Math.PI) / 180);
  for (let i = 0; i + 1 < path.length; i += 1) {
    const [ax, ay] = path[i] as Position;
    const [bx, by] = path[i + 1] as Position;
    // Flat around the boat itself, where the answer has to be right.
    const x1 = (ax - point.longitude) * kx;
    const y1 = (ay - point.latitude) * 110.57;
    const dx = (bx - ax) * kx;
    const dy = (by - ay) * 110.57;
    const squared = dx * dx + dy * dy;
    const t = squared === 0 ? 0 : Math.min(1, Math.max(0, -(x1 * dx + y1 * dy) / squared));
    const km = Math.hypot(x1 + t * dx, y1 + t * dy);
    const length = greatCircleKm({ latitude: ay, longitude: ax }, { latitude: by, longitude: bx });
    if (!best || km < best.km) best = { km, alongKm: along + t * length };
    along += length;
  }
  return best;
}

/** What was in force when a route was assessed, to tell news from old news. */
export type AlertSnapshot = Readonly<Record<string, AlertSeverity>>;

export function snapshotAlerts(alerts: readonly SafetyAlert[]): AlertSnapshot {
  return Object.fromEntries(
    alerts.filter(isActiveAlert).map((alert) => [alert.id, alert.severity]),
  );
}

export interface RouteTrigger {
  code: 'moved' | 'deviated' | 'new_warning' | 'expired' | 'boundary_changed';
  params: Record<string, string | number>;
}

/**
 * Why an assessed route should be looked at again, or null.
 *
 * Runs on the phone for each GPS fix and each safety check, so it must be
 * cheap and must not fire on GPS noise: the fix's own error is added to the
 * distance that counts as leaving the path.
 */
export function routeTrigger(input: {
  assessment: Pick<RouteAssessment, 'origin' | 'expiresAt' | 'mode' | 'boundaryVersion'>;
  path: readonly Position[];
  fix: { point: GeoPoint; accuracyM: number; at: string } | null;
  alerts: readonly SafetyAlert[];
  known: AlertSnapshot;
  /** The boundary data in use now, from the last safety check. */
  boundaryVersion?: string | null;
  nowMs: number;
}): RouteTrigger | null {
  const { assessment, path, fix, alerts, known, nowMs } = input;
  const news = alerts
    .filter(
      (alert) =>
        isActiveAlert(alert) &&
        // The watch's own remark about this route is not news about it.
        alert.hazardClass !== 'route' &&
        SEVERITY_RANK[alert.severity] >= SEVERITY_RANK.moderate &&
        SEVERITY_RANK[alert.severity] > SEVERITY_RANK[known[alert.id] ?? 'unknown'],
    )
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])[0];
  if (news) return { code: 'new_warning', params: {} };
  if (
    input.boundaryVersion &&
    assessment.boundaryVersion &&
    input.boundaryVersion !== assessment.boundaryVersion
  ) {
    return { code: 'boundary_changed', params: {} };
  }

  const fresh =
    fix !== null &&
    nowMs - Date.parse(fix.at) <= SAFETY_RULES.positionMaxAgeMs &&
    fix.accuracyM <= SAFETY_RULES.unusableAccuracyM;
  if (fresh) {
    const errorKm = fix.accuracyM / 1000;
    const off = distanceToPath(fix.point, path);
    if (off && off.km > ROUTE_RULES.deviationKm + errorKm) {
      return { code: 'deviated', params: { d: Math.round(off.km) } };
    }
    if (greatCircleKm(assessment.origin, fix.point) > ROUTE_RULES.movedKm + errorKm) {
      return { code: 'moved', params: {} };
    }
  }
  return nowMs >= Date.parse(assessment.expiresAt) ? { code: 'expired', params: {} } : null;
}

export interface RouteChange {
  code: 'same' | 'waves' | 'wind' | 'warnings' | 'status' | 'gone' | 'other_first';
  params: Record<string, string | number>;
}

/** What is different about the option the user had chosen. */
export function compareAssessments(
  before: RouteOption,
  next: RouteAssessment,
): { current: RouteOption | null; changes: RouteChange[] } {
  const same = (option: RouteOption): boolean =>
    option.destination.type === before.destination.type &&
    (option.destination.id !== null && before.destination.id !== null
      ? option.destination.id === before.destination.id
      : greatCircleKm(option.destination.point, before.destination.point) < 3);
  const matches = next.options.filter(same);
  const current =
    matches.find((option) => option.strategy === before.strategy && option.plan) ??
    matches.find((option) => option.plan) ??
    null;
  if (!current) return { current: null, changes: [{ code: 'gone', params: {} }] };

  const changes: RouteChange[] = [];
  const [w0, w1] = [before.worst.waveM, current.worst.waveM];
  if (w0 !== null && w1 !== null && Math.abs(w1 - w0) >= SAFETY_RULES.waveTrendM) {
    changes.push({ code: 'waves', params: { a: w0.toFixed(1), b: w1.toFixed(1) } });
  }
  const [g0, g1] = [
    before.worst.gustKmh ?? before.worst.windKmh,
    current.worst.gustKmh ?? current.worst.windKmh,
  ];
  if (g0 !== null && g1 !== null && Math.abs(g1 - g0) >= 10) {
    changes.push({ code: 'wind', params: { a: Math.round(g0), b: Math.round(g1) } });
  }
  const held = new Map(before.warnings.map((warning) => [warning.id, warning.severity]));
  const added = current.warnings.filter(
    (warning) => SEVERITY_RANK[warning.severity] > SEVERITY_RANK[held.get(warning.id) ?? 'unknown'],
  ).length;
  if (added > 0) changes.push({ code: 'warnings', params: { n: added } });
  if (current.status !== before.status) changes.push({ code: 'status', params: {} });
  const first = next.options.find((option) => option.id === next.selectedId);
  if (first && !same(first)) {
    changes.push({ code: 'other_first', params: { name: first.destination.name ?? '' } });
  }
  return { current, changes: changes.length > 0 ? changes : [{ code: 'same', params: {} }] };
}

// --- Emergencies ----------------------------------------------------------------

/** Indian Coast Guard search and rescue, and the national emergency number. */
export const RESCUE_CONTACTS = { coastGuard: '1554', national: '112', vhf: '16' } as const;

/**
 * Words that mean people are in danger now. Matched as plain text before any
 * planning or model, so the rescue numbers never wait for either. Broad on
 * purpose: showing the numbers to someone who did not need them costs nothing.
 */
const EMERGENCY = new RegExp(
  [
    String.raw`\b(may ?day|s\.?o\.?s|sinking|capsiz\w*|overboard|drown\w*|taking (on )?water|boat (is )?on fire|fire on (the )?boat|adrift|engine (has )?(failed|stopped|died|dead|broke\w*)|rescue (me|us)|medical emergency|heart attack)\b`,
    'डूब रह|डूब गय|पलट गई|बचाओ|इंजन (बंद|खराब)',
    'बुडत आह|बुडाल|उलटली|वाचवा|इंजिन (बंद|बिघड)',
    'ডুবে যা|ডুবছ|উল্টে গ|বাঁচান|বাঁচাও|ইঞ্জিন (বন্ধ|নষ্ট|খারাপ)',
    'மூழ்கு|மூழ்கி|கவிழ்ந்|காப்பாற்று|என்ஜின் (நின்று|பழுது)|எஞ்சின் (நின்று|பழுது)',
    'మునిగి|మునుగుత|బోల్తా|కాపాడండి|రక్షించండి|ఇంజిన్ (ఆగి|పాడ)',
    'മുങ്ങുന്ന|മുങ്ങി|മറിഞ്ഞ|രക്ഷിക്ക|എഞ്ചിൻ (നിന്ന|കേടായ)|എൻജിൻ (നിന്ന|കേടായ)',
    'ಮುಳುಗುತ್ತ|ಮುಳುಗಿ|ಮಗುಚಿ|ಕಾಪಾಡಿ|ರಕ್ಷಿಸಿ|ಎಂಜಿನ್ (ನಿಂತ|ಕೆಟ್ಟ)',
    'ડૂબી ર|ડૂબી ગ|ઊંધી વળી|બચાવો|એન્જિન (બંધ|બગડ)',
    'ବୁଡ଼ି ଯା|ବୁଡ଼ୁଛ|ଓଲଟି|ବଞ୍ଚାଅ|ବଞ୍ଚାନ୍ତୁ|ଇଞ୍ଜିନ (ବନ୍ଦ|ଖରାପ)',
  ].join('|'),
  'iu',
);

/** "Surviving" questions such as "what if the engine fails" still show the numbers. */
export function soundsLikeEmergency(text: string): boolean {
  return EMERGENCY.test(text.normalize('NFC'));
}
