import {
  shownMetres,
  type GeofenceSimulation,
  type SafetyLimitationCode,
  type SimulationFrame,
} from '@saagardrishti/shared';

import type { UiKey } from './i18n';

/** One sentence, with the figures it is filled with. */
export interface SimulationLine {
  key: UiKey;
  values?: Record<string, string | number>;
}

/**
 * The notices shown under a step's warning cards: only what no card already
 * says. A card on an approximate line says that the line is approximate, and a
 * card for a weak GPS says the GPS is weak, so neither is said twice. Details
 * still lists every one.
 */
export function shownLimitations(frame: SimulationFrame): SafetyLimitationCode[] {
  const approximate = frame.alerts.some(({ params }) => Boolean(params.approximate));
  const weakGps = frame.alerts.some(({ code }) => code === 'zone_uncertain');
  return frame.limitations.filter(
    (code) =>
      !(code === 'zones_approximate' && approximate) &&
      !(code === 'position_inaccurate' && weakGps),
  );
}

/**
 * What is said about the trip, in the order it matters, from the same route
 * that is drawn. A distance is said only for the route that is drawn, and it is
 * the line's, never the boat's: when the GPS error is as large as the margin,
 * keeping it on the water is said to be unconfirmed.
 */
export function routeLines(route: NonNullable<GeofenceSimulation['route']>): SimulationLine[] {
  const lines: SimulationLine[] = [];
  if (route.straightCrosses.length > 0) lines.push({ key: 'simStraightThrough' });
  if (route.planned?.tooClose) lines.push({ key: 'simTooClose' });
  if (route.outcome === 'rerouted') lines.push({ key: 'simFoundAround' });
  if (route.outcome === 'none' || !route.path) {
    lines.push({ key: 'simNoRoute' });
    return lines;
  }
  if (route.closestM !== null) {
    lines.push({ key: 'simKeeps', values: { d: shownMetres(route.closestM) } });
  }
  if (route.gpsBeyondMargin) lines.push({ key: 'simGpsOverMargin' });
  if (route.distanceKm !== null) {
    lines.push({ key: 'simRouteKm', values: { d: route.distanceKm.toFixed(1) } });
  }
  return lines;
}
