import {
  pfzUsable,
  COMMUNITY_LIMITS,
  type CommunityFindings,
  type GeoPoint,
  type PfzAdvisory,
} from '@saagardrishti/shared';

import { emptyOutput, makeEvidence, type Agent, type AgentOutput } from './types';
import { buildSourceRef } from '../datasources';
import {
  summariseArea,
  summariseAroundPoints,
  unavailableEvidence,
} from '../services/communityService';
import { logger } from '../utils/logger';

/** Radius around the user for "near me" questions. */
export const COMMUNITY_RADIUS_KM = 25;
/** Radius around each advisory point when comparing fishing areas. */
export const PFZ_COMMUNITY_RADIUS_KM = 15;
const MAX_PFZ_COMPARED = 5;

/** The nearest advisories that have a point to measure around. */
export function comparablePfz(
  pfz: PfzAdvisory[] | undefined,
): Array<{ id: string; point: GeoPoint }> {
  const located: Array<{ id: string; point: GeoPoint; distanceKm: number }> = [];
  for (const advisory of pfz ?? []) {
    // Boats around a line from an old advisory say nothing about a zone today.
    const { checkedFor } = advisory;
    const trip = checkedFor
      ? { from: new Date(checkedFor.from), to: new Date(checkedFor.to) }
      : { from: new Date() };
    if (advisory.nearestPoint && pfzUsable(advisory, trip)) {
      located.push({
        id: advisory.id,
        point: advisory.nearestPoint,
        distanceKm: advisory.distanceKm ?? Number.POSITIVE_INFINITY,
      });
    }
  }
  return located
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, MAX_PFZ_COMPARED)
    .map(({ id, point }) => ({ id, point }));
}

/**
 * Community Agent.
 *
 * Retrieval is entirely deterministic PostGIS: the model never sees a report
 * and never decides what one says. Runs after the data agents so it can
 * measure community activity around the INCOIS advisories the PFZ Agent
 * found ("which fishing areas have fewer reported boats?").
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
    try {
      const area = await summariseArea(
        context.location,
        COMMUNITY_RADIUS_KM,
        windowHours,
        context.viewerId ?? null,
      );
      const aroundPfz = await summariseAroundPoints(
        comparablePfz(context.findings.pfz),
        PFZ_COMMUNITY_RADIUS_KM,
        context.viewerId ?? null,
      );

      const community: CommunityFindings = {
        evidence: area.evidence,
        reports: area.reports.slice(0, 50),
        activity: area.activity,
        aroundPfz,
      };

      const { evidence } = area;
      const retrievedAt = new Date();
      return {
        findings: { community },
        evidence: [
          makeEvidence(
            `Participating boats within ${COMMUNITY_RADIUS_KM} km (user-shared)`,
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
          `participating boat(s) within ${COMMUNITY_RADIUS_KM} km; compared ${aroundPfz.length} fishing zone(s).`,
      };
    } catch (error) {
      logger.warn({ err: error }, 'Community store could not be read');
      return {
        findings: {
          community: {
            evidence: unavailableEvidence(context.location, COMMUNITY_RADIUS_KM, windowHours),
            reports: [],
            activity: [],
            aroundPfz: [],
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
