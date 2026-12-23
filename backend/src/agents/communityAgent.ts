import { COMMUNITY_LIMITS, ZONE_ACTIVITY, type CommunityFindings } from '@saagardrishti/shared';

import { emptyOutput, makeEvidence, type Agent, type AgentOutput } from './types';
import { buildSourceRef } from '../datasources';
import { comparablePfz, summariseArea, unavailableEvidence } from '../services/communityService';
import { logger } from '../utils/logger';

/** Radius around the user for "near me" questions. */
export const COMMUNITY_RADIUS_KM = 25;
/** Asked while zones farther out are talked about, the boats near those are meant too. */
const FARTHEST_KM = 60;
/** Kept here for its callers; the zones themselves are compared in `zone_comparison`. */
export { comparablePfz };

/**
 * Community Agent.
 *
 * Retrieval is entirely deterministic PostGIS: the model never sees a report
 * and never decides what one says. This is what was shared around one place; how the
 * fishing zones compare is read for every answer with zones, in `zone_comparison`.
 *
 * What it hands on is counts and categories only. The reports' free-text
 * descriptions go to the map, where they are displayed as text, and never
 * into the brief the language model rewrites — a description is written by a
 * stranger and must not be able to act as an instruction.
 *
 * Its findings never feed the hazard rating: a user's "sea is calm" must not
 * outweigh an IMD warning, and a user's "rough sea" is reported as a report.
 */
export const communityAgent: Agent = {
  name: 'community_agent',

  async run(context): Promise<AgentOutput> {
    if (!context.location) {
      return emptyOutput(
        'No position, so there was no area to look for community reports in.',
        'skipped',
      );
    }

    const windowHours = COMMUNITY_LIMITS.summaryWindowHours;
    const zones = context.zonesReachKm ?? 0;
    const radiusKm = Math.round(
      zones > 0 && zones < FARTHEST_KM
        ? Math.max(COMMUNITY_RADIUS_KM, zones + ZONE_ACTIVITY.radiusKm)
        : COMMUNITY_RADIUS_KM,
    );
    try {
      const area = await summariseArea(
        context.location,
        radiusKm,
        windowHours,
        context.viewerId ?? null,
      );

      const community: CommunityFindings = {
        evidence: area.evidence,
        reports: area.reports.slice(0, 50),
        activity: area.activity,
      };

      const { evidence } = area;
      const retrievedAt = new Date();
      return {
        findings: { community },
        evidence: [
          makeEvidence(
            `Participating boats within ${radiusKm} km (user-shared)`,
            String(evidence.participatingVessels),
            'saagardrishti-community',
          ),
          makeEvidence(
            `Community reports in the last ${windowHours} h (unverified)`,
            String(evidence.activityReports),
            'saagardrishti-community',
          ),
        ],
        sources: [
          buildSourceRef({
            id: 'saagardrishti-community',
            status: 'live',
            retrievedAt,
            note: 'User-reported and unverified. Not an official advisory.',
          }),
        ],
        status: 'ok',
        summary:
          `Found ${evidence.activityReports} community report(s) and ${evidence.participatingVessels} ` +
          `participating boat(s) within ${radiusKm} km.`,
      };
    } catch (error) {
      logger.warn({ err: error }, 'Community store could not be read');
      return {
        findings: {
          community: {
            evidence: unavailableEvidence(context.location, radiusKm, windowHours),
            reports: [],
            activity: [],
          },
        },
        evidence: [],
        sources: [
          buildSourceRef({
            id: 'saagardrishti-community',
            status: 'unavailable',
            note: 'The community store could not be read.',
          }),
        ],
        status: 'failed',
        summary: 'Community reports could not be read; nothing was assumed about crowding.',
      };
    }
  },
};
