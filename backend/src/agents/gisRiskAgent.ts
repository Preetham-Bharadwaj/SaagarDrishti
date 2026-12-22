import type { AlertFeedReport } from '@saagardrishti/shared';

import {
  emptyOutput,
  istDay,
  makeEvidence,
  windowFor,
  type Agent,
  type AgentOutput,
} from './types';
import { buildSourceRef } from '../datasources';
import { alertFeedStatus, findAlertsNear } from '../services/alertService';
import { assessRisk } from '../services/riskService';
import { checkGeofence, hasInternationalBoundary } from '../services/zoneService';
import { logger } from '../utils/logger';

const feedNote = (feed: AlertFeedReport): string =>
  feed.status === 'partial'
    ? 'Part of the official alert feed could not be read'
    : 'The official alert feed has not been read recently';

const ASKED_REACH_KM = 500;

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
    const aboutBoundary = context.plan.capabilities.includes('CHECK_BOUNDARY');

    // Asked together: each is a round trip, and none needs another's answer.
    const asked = {
      geofence: checkGeofence(context.location, undefined, {
        // "How far is the boundary?" deserves a figure from any harbour on the coast.
        ...(aboutBoundary ? { lineRadiusKm: ASKED_REACH_KM } : {}),
        day: istDay(windowFor(context.plan).fromIso),
      }),
      boundary: aboutBoundary ? hasInternationalBoundary() : null,
      alerts: findAlertsNear(context.location, 250, {
        limit: 10,
        trip: { fromIso: windowFor(context.plan).fromIso, toIso: windowFor(context.plan).toIso },
      }),
      feed: alertFeedStatus(),
    };
    // Each is awaited, and its failure said, below.
    for (const work of Object.values(asked)) work?.catch(() => undefined);

    // --- Where are we, jurisdictionally? ------------------------------------
    try {
      const geofence = await asked.geofence;
      output.findings.geofence = asked.boundary
        ? { ...geofence, internationalBoundaryLoaded: await asked.boundary }
        : geofence;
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
      const alerts = await asked.alerts;
      if (alerts.length > 0) {
        output.findings.alerts = alerts;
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
      // An empty list is only worth something if the feed was really read.
      const feed = await asked.feed;
      output.findings.alertFeed = feed;
      output.sources.push(
        buildSourceRef({
          id: 'ndma-sachet',
          status:
            feed.status === 'checked' || feed.status === 'partial'
              ? 'live'
              : feed.status === 'stale'
                ? 'cached'
                : 'unavailable',
          retrievedAt: feed.checkedAt,
          ...(feed.status === 'checked' ? {} : { note: feedNote(feed) }),
        }),
      );
      if (feed.status !== 'checked') {
        degraded.push(feedNote(feed));
      }
    } catch (error) {
      logger.warn({ err: error }, 'Alert lookup failed');
      output.findings.alertFeed = { status: 'unavailable', checkedAt: null };
      output.sources.push(
        buildSourceRef({
          id: 'ndma-sachet',
          status: 'unavailable',
          note: 'The alert store could not be read.',
        }),
      );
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
