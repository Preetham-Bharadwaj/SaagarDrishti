import {
  ZONE_PROXIMITY_WARNING_KM,
  type GeofenceReport,
  type PfzAdvisory,
} from '@saagardrishti/shared';

import { emptyOutput, makeEvidence, type Agent, type AgentOutput } from './types';
import { fetchPfzAdvisories } from '../datasources';
import { matchShownZone } from '../services/conversationContext';
import { checkGeofence } from '../services/zoneService';
import { compassLabel } from '../utils/geo';
import { logger } from '../utils/logger';

/** Advisories further away than this are not worth mentioning to a day boat. */
const RELEVANT_RADIUS_KM = 200;
const MAX_REPORTED = 3;

/**
 * Picks the single most important reason to avoid an advisory's own point,
 * from a real geofence check against it — never a guess. Prioritises actually
 * being inside a no-fishing area over a distant boundary note, since that is
 * the one a fisherman most needs to hear first.
 */
function worstPfzGeofenceWarning(report: GeofenceReport): string | null {
  const byPriority = [
    report.checks.find(
      (check) =>
        check.inside &&
        (check.zone.kind === 'restricted_area' || check.zone.kind === 'marine_protected_area'),
    ),
    report.checks.find(
      (check) => check.warning !== null && check.zone.kind === 'international_boundary',
    ),
    // Only LEAVING the EEZ is a reason to avoid a zone. Being inside it is the
    // normal, legal case — and the "distance to the EEZ boundary" that
    // zoneService computes is distance to the whole polygon ring, whose
    // landward side hugs the coast, so an ordinary inshore zone would
    // otherwise be flagged as if it were about to cross the 200 nm limit.
    report.checks.find(
      (check) => check.warning !== null && check.zone.kind === 'eez' && !check.inside,
    ),
    report.checks.find(
      (check) =>
        check.warning !== null &&
        (check.zone.kind === 'restricted_area' || check.zone.kind === 'marine_protected_area'),
    ),
  ];
  return byPriority.find((check) => check !== undefined)?.warning ?? null;
}

/**
 * Checks each advisory's own point against the same geofence used for the
 * user's own position (zoneService.checkGeofence) — so "which zones should I
 * avoid" reflects a real PostGIS containment/distance check, never a guess.
 * A tighter radius than the user-position check: a PFZ is only worth flagging
 * when it is actually close to a boundary, not merely somewhere in the country.
 */
async function flagGeofenceConcerns(advisories: PfzAdvisory[]): Promise<PfzAdvisory[]> {
  return Promise.all(
    advisories.map(async (advisory) => {
      if (!advisory.nearestPoint) {
        return advisory;
      }
      try {
        const report = await checkGeofence(advisory.nearestPoint, ZONE_PROXIMITY_WARNING_KM);
        const warning = worstPfzGeofenceWarning(report);
        return warning ? { ...advisory, geofenceWarning: warning } : advisory;
      } catch (error) {
        logger.debug(
          { err: error },
          'Could not geofence-check a PFZ advisory; leaving it unflagged',
        );
        return advisory;
      }
    }),
  );
}

/**
 * PFZ Agent.
 *
 * Reports INCOIS Potential Fishing Zone advisory lines near the user. When the
 * INCOIS source is unconfigured or unreachable and no snapshot exists, this
 * agent says so plainly. It never derives a "likely fishing zone" of its own —
 * a fabricated advisory would send boats to burn fuel on empty water, and
 * possibly into worse weather than the trip was worth.
 */
export const pfzAgent: Agent = {
  name: 'pfz_agent',

  async run(context): Promise<AgentOutput> {
    const result = await fetchPfzAdvisories(context.location);

    const output: AgentOutput = {
      findings: {},
      evidence: [],
      sources: [result.source],
      status: 'ok',
      summary: '',
    };

    if (result.advisories.length === 0) {
      output.status = result.source.status === 'unavailable' ? 'failed' : 'degraded';
      output.summary =
        result.source.status === 'unavailable'
          ? 'INCOIS PFZ advisory could not be retrieved, so no fishing zone is reported.'
          : 'The INCOIS advisory contained no fishing zone lines for this period.';
      return output;
    }

    const sorted = context.location
      ? [...result.advisories].sort(
          (a, b) => (a.distanceKm ?? Number.MAX_VALUE) - (b.distanceKm ?? Number.MAX_VALUE),
        )
      : result.advisories;

    const relevant = context.location
      ? sorted.filter((advisory) => (advisory.distanceKm ?? Number.MAX_VALUE) <= RELEVANT_RADIUS_KM)
      : sorted;

    const shortlisted = (relevant.length > 0 ? relevant : sorted).slice(0, MAX_REPORTED);
    // A zone the user is asking about by number stays in the answer even if
    // the boat has moved and three others are now nearer.
    const asked = context.shownZone ? matchShownZone(context.shownZone, result.advisories) : null;
    if (asked && !shortlisted.some((advisory) => advisory.id === asked.id)) {
      shortlisted.push(asked);
    }
    const reported = await flagGeofenceConcerns(shortlisted);
    output.findings.pfz = reported;

    for (const advisory of reported) {
      const distance =
        advisory.distanceKm === null
          ? 'distance unknown (no position supplied)'
          : `${advisory.distanceKm.toFixed(1)} km away`;
      const bearing =
        advisory.bearingDeg === null ? '' : ` to the ${compassLabel(advisory.bearingDeg)}`;
      const issued = advisory.advisoryDate ? ` (advisory dated ${advisory.advisoryDate})` : '';

      output.evidence.push(
        makeEvidence('Potential fishing zone', `${distance}${bearing}${issued}`, result.source.id),
      );
      if (advisory.geofenceWarning) {
        output.evidence.push(
          makeEvidence('Avoid this zone', advisory.geofenceWarning, 'saagardrishti-db'),
        );
      }
    }

    const avoidCount = reported.filter((advisory) => advisory.geofenceWarning !== null).length;
    const avoidSuffix =
      avoidCount > 0
        ? ` ${avoidCount} of them should be avoided — inside a restricted/protected area or close to a boundary.`
        : '';

    if (result.source.status === 'cached') {
      output.status = 'degraded';
      output.summary = `Reporting ${reported.length} cached PFZ advisory line(s); INCOIS was not reachable for a live update.${avoidSuffix}`;
      return output;
    }

    if (relevant.length === 0) {
      output.status = 'degraded';
      output.summary = `No PFZ advisory within ${RELEVANT_RADIUS_KM} km; reporting the nearest available lines instead.${avoidSuffix}`;
      return output;
    }

    output.summary = `Found ${relevant.length} PFZ advisory line(s) within ${RELEVANT_RADIUS_KM} km.${avoidSuffix}`;
    return output;
  },
};

export { RELEVANT_RADIUS_KM as PFZ_RELEVANT_RADIUS_KM };
