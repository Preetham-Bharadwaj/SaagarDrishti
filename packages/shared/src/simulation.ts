import type { BoundaryMovement, PfzRestriction, ZoneRule } from './geofence';
import type { SafetyAlert, SafetyLimitationCode } from './safety';
import type { GeoPoint, Position } from './geo';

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

export interface SimulationFrame {
  minute: number;
  position: GeoPoint;
  accuracyM: number;
  /** False while the simulated phone cannot reach the server. */
  checked: boolean;
  nearest: {
    name: string;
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
    path: Position[] | null;
    distanceKm: number | null;
    avoided: string[];
    /** Areas the straight line would have run through. */
    straightCrosses: string[];
    reason: string | null;
  } | null;
}
