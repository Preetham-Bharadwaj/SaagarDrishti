import type { BoundaryMovement, PfzRestriction, ZoneRule } from './geofence';
import type { SafetyAlert, SafetyLimitationCode } from './safety';
import type { GeoPoint, Position } from './geo';
import type { SharedActivityCell } from './community';
import type { PfzAdvisory } from './marine';
import type { TripAssessment } from './tripAssessment';

/**
 * The geofencing demonstration: invented boats and invented restricted areas,
 * run through the same code that checks a real position.
 *
 * Development only. Nothing of it is stored, and nothing in it can reach a
 * safety watch, an account or the community map.
 */
export const SIMULATION_LABEL = 'SIMULATION — NOT LIVE MARINE DATA';

export const SIMULATION_SCENARIOS = [
  'far_from_boundary',
  'approaching_boundary',
  'approaching_restriction',
  'moving_away',
  'possible_crossing',
  'gps_uncertain',
  'inside_restricted',
  'pfz_restricted',
  'route_around',
  'no_route',
  'expired_restriction',
  'connection_lost',
  'dataset_missing',
  'datasets_conflict',
] as const;
export type SimulationScenarioId = (typeof SIMULATION_SCENARIOS)[number];

/**
 * Distances a demonstration route keeps from an area closed to boats, in
 * metres. Demonstration settings only: no official margin is known to us, and
 * real routes keep none beyond the area itself.
 */
export const SIMULATION_CLEARANCES = [100, 250, 500] as const;
export type SimulationClearance = (typeof SIMULATION_CLEARANCES)[number];
export const DEFAULT_SIMULATION_CLEARANCE: SimulationClearance = 250;

/**
 * How well the simulated boat knows where it is, in metres. The margin above is
 * kept by the planned line; whether the boat itself keeps it depends on a
 * position known only to within this much.
 */
export const SIMULATION_GPS_ACCURACIES = [15, 300, 600] as const;
export type SimulationGpsAccuracy = (typeof SIMULATION_GPS_ACCURACIES)[number];
export const DEFAULT_SIMULATION_GPS_ACCURACY: SimulationGpsAccuracy = 15;

/**
 * Metres from a closed area, as shown anywhere: rounded down, never to the
 * nearest. 249.6 m against a 250 m margin is a route that was turned down, and
 * must never be shown as "250 m". Comparisons use the full figure.
 */
export const shownMetres = (metres: number): number => Math.floor(metres);

export interface SimulationFrame {
  minute: number;
  position: GeoPoint;
  accuracyM: number;
  /** False while the simulated phone cannot reach the server. */
  checked: boolean;
  nearest: {
    name: string;
    /** A line or an area: "ahead" is said only of an area with rules. */
    area: boolean;
    distanceKm: number;
    movement: BoundaryMovement;
    uncertain: boolean;
    possibleCrossing: boolean;
    inside: boolean;
  } | null;
  alerts: SafetyAlert[];
  ended: Array<{ id: string; status: 'expired' | 'resolved' }>;
  limitations: SafetyLimitationCode[];
}

export interface SimulationShape {
  name: string;
  /** Published positions, or made up for this scenario. */
  simulated: boolean;
  rings: Position[][];
  paths: Position[][];
  fishing: ZoneRule | null;
  transit: ZoneRule | null;
  /** The demonstration margin around an area closed to boats, worked out by PostGIS. */
  margin: Position[][];
}

/** A route and how near it comes to an area closed to boats. */
export interface SimulatedRoute {
  path: Position[];
  distanceKm: number;
  /** Measured on the globe from the drawn line; null when none is within 50 km. */
  closestM: number | null;
}

export interface GeofenceSimulation {
  label: typeof SIMULATION_LABEL;
  id: SimulationScenarioId;
  title: string;
  /** What is set up, and what should be seen. Plain English: this page is for developers. */
  setup: string;
  expected: string;
  shapes: SimulationShape[];
  frames: SimulationFrame[];
  zones: Array<{ name: string; line: Position[]; restriction: PfzRestriction | null }>;
  route: {
    origin: GeoPoint;
    destination: GeoPoint;
    clearanceM: SimulationClearance;
    /**
     * The way the app would plan without a margin, judged against it. When it
     * comes too close it is never drawn as the suggested route.
     */
    planned: (SimulatedRoute & { tooClose: boolean }) | null;
    /** `kept`: the planned way keeps the margin. `rerouted`: another way does. */
    outcome: 'kept' | 'rerouted' | 'none';
    /** The suggested route: the only one drawn. */
    path: Position[] | null;
    distanceKm: number | null;
    closestM: number | null;
    avoided: string[];
    /** Areas the straight line would have run through. */
    straightCrosses: string[];
    reason: string | null;
    /** The simulated boat's GPS error. The margin above is the planned line's, not the boat's. */
    gpsAccuracyM: SimulationGpsAccuracy;
    /**
     * The GPS error is as large as the margin or larger, so whether the boat
     * itself keeps the margin cannot be confirmed, however well the line does.
     */
    gpsBeyondMargin: boolean;
  } | null;
}

// --- Fishing zones and other boats ---------------------------------------------------

/**
 * The same demonstration for choosing between fishing zones: invented zones, sea and
 * boats, put through the queries, the order and the sentences of a real answer.
 */
export const ZONE_SCENARIOS = [
  'comparable',
  'no_reports',
  'less_busy_dangerous',
  'expired_reports',
  'privacy',
  'new_activity',
  'no_bulletin',
  'overlapping',
  'preferences',
  'coast_change',
] as const;
export type ZoneScenarioId = (typeof ZONE_SCENARIOS)[number];

/** One question and its answer, with everything the screen shows beside it. */
export interface ZoneSimulationFrame {
  /** What changed before this question. English: this page is for developers. */
  note: string;
  origin: GeoPoint;
  question: string;
  answer: string;
  zones: PfzAdvisory[];
  /** Published groups of boats, as the community layer would draw them. */
  cells: SharedActivityCell[];
  trip: TripAssessment | null;
  selectedId: string | null;
  /** A way checked against the land and closed areas, or nothing. */
  route: { zoneId: string; path: Position[]; km: number } | null;
}

export interface ZoneSimulation {
  label: typeof SIMULATION_LABEL;
  id: ZoneScenarioId;
  title: string;
  setup: string;
  frames: ZoneSimulationFrame[];
  /** What must be true here, worked out from the result and not written by hand. */
  checks: Array<{ text: string; ok: boolean }>;
}
