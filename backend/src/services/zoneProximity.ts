import {
  SEVERITY_RANK,
  type AlertSeverity,
  type GeofenceFinding,
  type GeoPoint,
  type ZoneKind,
} from '@saagardrishti/shared';

import { worded, type Hazard } from './safetyHazard';
import type { ZoneMeasurement, ZoneSurvey } from './zoneService';
import { bearingDeg, roundTo } from '../utils/geo';

/**
 * Boundaries over time: near, closing, crossed, or too uncertain to say.
 *
 * Pure. PostGIS measured the distances (`surveyZones`); this compares them
 * with the last check and with the GPS error.
 */

export interface NotificationDistances {
  noticeKm: number;
  closeKm: number;
}

type Tier = 'none' | 'notice' | 'close';

/** How far each zone was at an earlier check. Distances only: no position. */
export interface ZoneMemory {
  distanceKm: number;
  inside: boolean;
  accuracyKm: number;
  atMs: number;
  /** The nearest tier that was announced, for hysteresis. */
  tier: Tier;
}

/** A tier is left only once the boat is this much further out than it starts. */
const HYSTERESIS = 1.2;
/** An earlier distance is compared with only inside this span. */
const COMPARE_MIN_MS = 20_000;
const COMPARE_MAX_MS = 30 * 60_000;
/** The same reading stays the one compared with while nothing much moves. */
const ANCHOR_MAX_MS = 10 * 60_000;
/** Closing on an edge this soon is treated as being close to it. */
const APPROACH_ETA_MIN = 30;
/** Below walking pace a phone's heading is noise. */
const MIN_HEADING_SPEED_KMH = 3;
const HEADING_CONE_DEG = 45;

const isLine = (kind: ZoneKind): boolean => kind === 'international_boundary' || kind === 'eez';

/** Movement smaller than the GPS error, or than 100 m, is not movement. */
const noiseKm = (a: number, b: number): number => Math.max(0.1, (a + b) / 2);

function tierFor(
  distanceKm: number,
  { noticeKm, closeKm }: NotificationDistances,
  previous: Tier,
): Tier {
  const closeLimit = previous === 'close' ? closeKm * HYSTERESIS : closeKm;
  const noticeLimit = previous === 'none' ? noticeKm : noticeKm * HYSTERESIS;
  return distanceKm <= closeLimit ? 'close' : distanceKm <= noticeLimit ? 'notice' : 'none';
}

export interface ZoneEvaluation {
  hazards: Hazard[];
  findings: GeofenceFinding[];
  memory: Record<string, ZoneMemory>;
  /** A derived line lies near enough to matter. */
  approximate: boolean;
}

export interface ZoneInput {
  survey: ZoneSurvey;
  position: GeoPoint;
  accuracyKm: number;
  headingDeg: number | null;
  speedKmh: number | null;
  memory: Readonly<Record<string, ZoneMemory>>;
  distances: { boundary: NotificationDistances; area: NotificationDistances };
  now: Date;
}

export function evaluateZones(input: ZoneInput): ZoneEvaluation {
  const { survey, accuracyKm } = input;
  const result: ZoneEvaluation = { hazards: [], findings: [], memory: {}, approximate: false };
  const nearCoast = survey.zones.some(
    (zone) =>
      zone.inside && (zone.kind === 'territorial_waters' || zone.kind === 'contiguous_zone'),
  );

  for (const zone of survey.zones) {
    if (zone.kind === 'territorial_waters' || zone.kind === 'contiguous_zone') continue;
    // The EEZ polygon's landward edge follows the coast, so near the coast its
    // distance says nothing about the outer limit; on land it is meaningless.
    if (zone.kind === 'eez' && (survey.onLand || (zone.inside && nearCoast))) continue;

    const limits = isLine(zone.kind) ? input.distances.boundary : input.distances.area;
    const before = input.memory[zone.id];
    // Inside an area is where its rules apply. Inside the EEZ is where a boat belongs.
    const crossed = zone.kind === 'eez' ? !zone.inside : zone.inside;
    const uncertain = zone.distanceKm <= accuracyKm;
    const etaMinutes = crossed ? null : approachEta(zone, before, input);

    // The worst the reading allows: GPS error counts against the boat.
    const reach = Math.max(0, zone.distanceKm - accuracyKm);
    let tier: Tier = crossed ? 'close' : tierFor(reach, limits, before?.tier ?? 'none');
    if (tier === 'notice' && etaMinutes !== null && etaMinutes <= APPROACH_ETA_MIN) {
      tier = 'close';
    }
    result.memory[zone.id] = nextMemory(zone, before, accuracyKm, input.now.getTime(), tier);

    result.findings.push({
      zoneId: zone.id,
      name: zone.name,
      kind: zone.kind,
      inside: zone.inside,
      distanceKm: roundTo(zone.distanceKm, 2),
      uncertain,
      approaching: etaMinutes !== null,
      etaMinutes: etaMinutes === null ? null : Math.round(etaMinutes),
      nearestPoint: zone.nearestPoint,
      provenance: zone.provenance,
    });
    if (tier === 'none') continue;
    if (!zone.provenance.official) result.approximate = true;
    result.hazards.push(zoneHazard(zone, { tier, uncertain, crossed, etaMinutes, accuracyKm }));
  }
  return result;
}

/**
 * Minutes to the edge when the boat is closing on it, judged by distance
 * gained since an earlier check, or else by course and speed. Null when
 * there is not enough movement to tell.
 */
function approachEta(
  zone: ZoneMeasurement,
  before: ZoneMemory | undefined,
  input: ZoneInput,
): number | null {
  const elapsed = before ? input.now.getTime() - before.atMs : 0;
  if (
    before &&
    before.inside === zone.inside &&
    elapsed >= COMPARE_MIN_MS &&
    elapsed <= COMPARE_MAX_MS
  ) {
    const closed = before.distanceKm - zone.distanceKm;
    if (closed >= noiseKm(before.accuracyKm, input.accuracyKm)) {
      return zone.distanceKm / (closed / (elapsed / 60_000));
    }
  }
  const { headingDeg, speedKmh } = input;
  if (
    !zone.nearestPoint ||
    headingDeg === null ||
    speedKmh === null ||
    speedKmh < MIN_HEADING_SPEED_KMH
  ) {
    return null;
  }
  const bearing = bearingDeg(input.position, zone.nearestPoint);
  const off = Math.abs(((headingDeg - bearing + 540) % 360) - 180);
  return off <= HEADING_CONE_DEG
    ? (zone.distanceKm / (speedKmh * Math.cos((off * Math.PI) / 180))) * 60
    : null;
}

/**
 * Keeps comparing with the same earlier reading until the boat has really
 * moved. Comparing each check with the one 45 seconds before would never see
 * a slow boat drift towards a boundary.
 */
function nextMemory(
  zone: ZoneMeasurement,
  before: ZoneMemory | undefined,
  accuracyKm: number,
  nowMs: number,
  tier: Tier,
): ZoneMemory {
  const still =
    before !== undefined &&
    before.inside === zone.inside &&
    nowMs - before.atMs < ANCHOR_MAX_MS &&
    Math.abs(before.distanceKm - zone.distanceKm) < noiseKm(before.accuracyKm, accuracyKm);
  return still
    ? { ...before, tier }
    : {
        distanceKm: roundTo(zone.distanceKm, 2),
        inside: zone.inside,
        accuracyKm: roundTo(accuracyKm, 3),
        atMs: nowMs,
        tier,
      };
}

const ZONE_TITLE: Readonly<Record<ZoneKind, string>> = {
  eez: 'Outer limit of Indian waters',
  international_boundary: 'International boundary',
  restricted_area: 'Restricted area',
  marine_protected_area: 'Marine protected area',
  territorial_waters: 'Territorial waters',
  contiguous_zone: 'Contiguous zone',
};

interface ZoneState {
  tier: Tier;
  uncertain: boolean;
  crossed: boolean;
  etaMinutes: number | null;
  accuracyKm: number;
}

function zoneSeverity(zone: ZoneMeasurement, state: ZoneState): AlertSeverity {
  const close = state.tier === 'close';
  let severity: AlertSeverity;
  if (isLine(zone.kind)) {
    severity = state.crossed ? 'extreme' : close || state.uncertain ? 'severe' : 'moderate';
  } else if (zone.kind === 'restricted_area') {
    severity = state.crossed ? 'severe' : close ? 'moderate' : 'minor';
  } else {
    // A protected area does not by itself forbid passage or fishing.
    severity = state.crossed || close ? 'moderate' : 'minor';
  }
  // A derived line is worth mentioning, never worth an alarm.
  return !zone.provenance.official && SEVERITY_RANK[severity] > SEVERITY_RANK.moderate
    ? 'moderate'
    : severity;
}

function zoneCode(zone: ZoneMeasurement, state: ZoneState): Hazard['code'] {
  if (state.uncertain) return 'zone_uncertain';
  if (zone.kind === 'eez' && state.crossed) return 'zone_outside';
  if (state.crossed) return 'zone_inside';
  return state.etaMinutes === null ? 'zone_near' : 'zone_approaching';
}

function zoneAction(zone: ZoneMeasurement, state: ZoneState): Hazard['action'] {
  if (state.uncertain || (isLine(zone.kind) && state.crossed)) return 'confirm_position';
  if (state.crossed || zone.kind === 'marine_protected_area') return 'confirm_rules';
  // "Turn away" is wrong advice for a boat that is already heading off.
  return state.etaMinutes === null ? 'confirm_position' : 'turn_away';
}

function zoneHazard(zone: ZoneMeasurement, state: ZoneState): Hazard {
  const { provenance } = zone;
  const { official } = provenance;
  const facts: Array<[string, string]> = [
    ['Distance to the edge', `${zone.distanceKm.toFixed(2)} km`],
    ['GPS accuracy', `${Math.round(state.accuracyKm * 1000)} m`],
    ['Boundary data', official ? 'Official dataset' : 'Approximate, not a legal boundary'],
    ['Authority', provenance.authority ?? 'not stated'],
    [
      'Dataset',
      [provenance.source ?? 'not stated', provenance.version, provenance.updatedAt]
        .filter(Boolean)
        .join(', '),
    ],
    ['Restrictions', provenance.restrictions ?? 'not stated in the dataset'],
  ];
  if (provenance.usageNote) facts.push(['Limits of use', provenance.usageNote]);

  return worded({
    id: `zone.${zone.id}`,
    family: 'zones',
    code: zoneCode(zone, state),
    hazardClass: 'boundary',
    severity: zoneSeverity(zone, state),
    title: ZONE_TITLE[zone.kind],
    params: {
      name: zone.name,
      zoneKind: zone.kind,
      d: zone.distanceKm < 10 ? roundTo(zone.distanceKm, 1) : Math.round(zone.distanceKm),
      a: Math.round(state.accuracyKm * 1000),
      ...(state.etaMinutes === null ? {} : { m: Math.max(1, Math.round(state.etaMinutes)) }),
      ...(official ? {} : { approximate: 1 }),
    },
    location: { label: zone.name, point: zone.nearestPoint, coverage: 'area' },
    // Inside, the distance to the edge is not a distance to the hazard.
    distanceKm: state.crossed ? null : roundTo(zone.distanceKm, 2),
    source: {
      id: 'saagardrishti-db',
      name: provenance.authority ?? provenance.source ?? 'SaagarDrishti reference dataset',
      url: null,
      official,
    },
    publishedAt: provenance.updatedAt,
    validFrom: null,
    validTo: null,
    evidence: facts.map(([label, value]) => ({
      label,
      value,
      sourceId: 'saagardrishti-db',
      retrievedAt: null,
    })),
    action: zoneAction(zone, state),
    materialKey: state.crossed ? 'crossed' : 'clear',
  });
}
