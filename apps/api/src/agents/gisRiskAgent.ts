import type { GeoPoint, MarineAlert } from '@saagardrishti/shared';

import { emptyOutput, makeEvidence, type Agent, type AgentOutput } from './types';
import { buildSourceRef } from '../datasources';
import { findAlertsNear } from '../services/alertService';
import { findNearestFeature } from '../services/geoService';
import { assessRisk } from '../services/riskService';
import { checkGeofence } from '../services/zoneService';
import { logger } from '../utils/logger';

/**
 * Drops alerts that name somewhere else entirely.
 *
 * SACHET alerts parsed from the HTML feed arrive with no polygon and no
 * centroid, and `findAlertsNear` includes unplaceable alerts for every
 * position on the reasoning that a national bulletin still matters. In
 * practice that handed a boat off Mangalore a "Very High Forest Fire Risk"
 * warning for Himachal Pradesh — listed as a warning in force *and* counted
 * as a hazard factor, which on its own pushed the rating to HIGH.
 *
 * An alert that cannot be placed but names its areas can still be judged: if
 * it names states and none of them is the one the user is off, it is not
 * about them. Matching is deliberately lenient in both directions, so
 * "Coastal Karnataka" still matches "Karnataka" — a missed warning is far
 * worse than one extra. An alert that names no area at all is kept, because
 * that is what a genuinely national bulletin looks like.
 *
 * Alerts that DO carry geometry are untouched: PostGIS already placed them.
 */
async function keepAlertsThatApplyHere(
  alerts: MarineAlert[],
  location: GeoPoint,
): Promise<MarineAlert[]> {
  const unplaceable = alerts.filter((alert) => alert.areas.length > 0);
  if (unplaceable.length === 0) {
    return alerts;
  }

  const nearest = await findNearestFeature(location);
  const state = nearest?.properties.state.toLowerCase();
  if (!state) {
    // No idea where this is; keeping everything is the safe direction.
    return alerts;
  }

  return alerts.filter((alert) => {
    if (alert.areas.length === 0) {
      return true;
    }
    return alert.areas.some((area) => {
      const named = area.toLowerCase();
      return named.includes(state) || state.includes(named);
    });
  });
}

/**
 * GIS & Risk Agent.
 *
 * Runs after the data agents so it can score what they actually retrieved.
 * Two jobs: say where the boat is in jurisdictional terms, and turn the
 * conditions into a single conservative hazard reading with every contributing
 * factor shown, so the user can check the reasoning rather than trust a number.
 */
export const gisRiskAgent: Agent = {
  name: 'gis_risk_agent',

  async run(context): Promise<AgentOutput> {
    if (!context.location) {
      return emptyOutput(
        'No position supplied, so no geofence or hazard assessment could be made.',
        'skipped',
      );
    }

    const output: AgentOutput = {
      findings: {},
      evidence: [],
      sources: [],
      status: 'ok',
      summary: '',
    };

    const degraded: string[] = [];

    // --- Where are we, jurisdictionally? ------------------------------------
    try {
      const geofence = await checkGeofence(context.location);
      output.findings.geofence = geofence;
      output.sources.push(
        buildSourceRef({ id: 'saagardrishti-db', status: 'live', retrievedAt: new Date() }),
      );

      for (const check of geofence.checks.filter((candidate) => candidate.warning !== null)) {
        output.evidence.push(
          makeEvidence(
            `Zone: ${check.zone.name}`,
            `${check.warning ?? ''}${
              check.zone.authority?.startsWith('Derived') ? ' (approximate boundary)' : ''
            }`,
            'saagardrishti-db',
          ),
        );
      }
    } catch (error) {
      logger.warn({ err: error }, 'Geofence check failed');
      degraded.push('maritime zone data unavailable');
    }

    // --- Official alerts affecting this position ----------------------------
    try {
      const nearby = await findAlertsNear(context.location, 250, { limit: 10 });
      const alerts = await keepAlertsThatApplyHere(nearby, context.location);
      if (alerts.length > 0) {
        output.findings.alerts = alerts;
        output.sources.push(
          buildSourceRef({ id: 'ndma-sachet', status: 'live', retrievedAt: new Date() }),
        );
        for (const alert of alerts.slice(0, 3)) {
          output.evidence.push(
            makeEvidence(
              `Official alert (${alert.severity})`,
              `${alert.headline}${alert.areas.length > 0 ? ` — ${alert.areas.slice(0, 2).join(', ')}` : ''}`,
              alert.sourceId,
            ),
          );
        }
      }
    } catch (error) {
      logger.warn({ err: error }, 'Alert lookup failed');
      degraded.push('alert store unavailable');
    }

    // --- Score ---------------------------------------------------------------
    const risk = assessRisk({
      ...context.findings,
      ...output.findings,
      nearbyAlerts: output.findings.alerts ?? [],
    });
    output.findings.risk = risk;

    output.evidence.push(
      makeEvidence(
        'Overall hazard level',
        `${risk.level}${risk.incomplete ? ' (incomplete — some inputs were missing)' : ''}, from ${risk.factors.length} factor(s)`,
        'saagardrishti-db',
      ),
    );

    // Every factor and the threshold it was judged against. The answer text
    // names only the factors driving the rating, so this is where the full
    // working is kept — an advisory has to be able to show it.
    for (const factor of risk.factors) {
      output.evidence.push(
        makeEvidence(
          factor.label,
          `${factor.observed} — rated ${factor.level} (${factor.threshold})`,
          'saagardrishti-db',
        ),
      );
    }

    if (risk.level === 'unknown') {
      output.status = 'degraded';
      output.summary = 'Not enough condition data to score the hazard at this position.';
      return output;
    }

    output.status = degraded.length > 0 || risk.incomplete ? 'degraded' : 'ok';
    output.summary =
      degraded.length > 0
        ? `Assessed hazard as ${risk.level}; ${degraded.join(', ')}.`
        : risk.incomplete
          ? `Assessed hazard as ${risk.level} from partial data.`
          : `Assessed hazard as ${risk.level} across ${risk.factors.length} factors.`;

    return output;
  },
};
