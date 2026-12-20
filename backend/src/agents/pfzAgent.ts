import {
  byPfzWay,
  PFZ_REACH_KM,
  pfzAvailability,
  pfzInReach,
  pfzUsable,
  ZONE_PROXIMITY_WARNING_KM,
  type GeofenceReport,
  type PfzAdvisory,
  type PfzState,
} from '@saagardrishti/shared';

import { makeEvidence, windowFor, type Agent, type AgentOutput } from './types';
import { fetchPfzAdvisories } from '../datasources';
import { matchShownZone } from '../services/conversationContext';
import { withSeaDistance } from '../services/seaReach';
import { checkGeofence } from '../services/zoneService';
import { compassLabel } from '../utils/geo';
import { logger } from '../utils/logger';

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
    const window = windowFor(context.plan);
    const trip = { from: new Date(window.fromIso), to: new Date(window.toIso) };
    const read = await fetchPfzAdvisories(context.location);
    // Which zones are in question is settled before any of them is compared.
    const result = {
      ...read,
      advisories: await withSeaDistance(
        context.location,
        read.advisories,
        trip,
        PFZ_REACH_KM,
        MAX_REPORTED,
      ),
    };
    const availability = pfzAvailability(
      {
        advisories: result.advisories,
        available: result.source.status !== 'unavailable',
        stored: result.stored,
        unreadable: result.unreadable,
        retrievedAt: result.source.retrievedAt,
      },
      trip,
    );

    const output: AgentOutput = {
      findings: { pfzAvailability: availability },
      evidence: [],
      sources: [result.source],
      status: STATUS[availability.state],
      summary: summaryOf(availability.state, availability.usable, window.label),
    };
    if (result.advisories.length === 0) {
      return output;
    }

    // Advisories that cover the trip come first, whatever the distance: an old
    // line close by is not a zone.
    const usable = (advisory: PfzAdvisory): boolean => pfzUsable(advisory, trip);
    const sorted = [...result.advisories].sort(
      (a, b) => Number(usable(b)) - Number(usable(a)) || byPfzWay(a, b),
    );
    const reachable = sorted.filter(pfzInReach);
    const good = reachable.filter(usable);
    // Nothing on another coast stands in for a zone that is not there: with none
    // in reach there is none, and an old one is at most shown as old.
    const shortlisted = (good.length > 0 ? good : reachable).slice(0, MAX_REPORTED);
    // A zone the user is asking about by number stays in the answer even if
    // the boat has moved and three others are now nearer.
    const asked = context.shownZone ? matchShownZone(context.shownZone, result.advisories) : null;
    if (asked && pfzInReach(asked) && !shortlisted.some(({ id }) => id === asked.id)) {
      shortlisted.push(asked);
    }
    const reported = (await flagGeofenceConcerns(shortlisted)).map((advisory) => ({
      ...advisory,
      checkedFor: { from: window.fromIso, to: window.toIso },
    }));
    output.findings.pfz = reported;

    for (const advisory of reported) {
      const distance =
        advisory.distanceKm === null
          ? 'distance unknown (no position supplied)'
          : `${advisory.distanceKm.toFixed(1)} km away`;
      const bearing =
        advisory.bearingDeg === null ? '' : ` to the ${compassLabel(advisory.bearingDeg)}`;
      const issued = advisory.advisoryDate
        ? ` (advisory dated ${advisory.advisoryDate})`
        : ' (advisory undated)';

      output.evidence.push(
        makeEvidence(
          usable(advisory) ? 'Potential fishing zone' : 'Old fishing-zone advisory, not current',
          `${distance}${bearing}${issued}`,
          result.source.id,
        ),
      );
      if (advisory.geofenceWarning) {
        output.evidence.push(
          makeEvidence('Avoid this zone', advisory.geofenceWarning, 'saagardrishti-db'),
        );
      }
    }

    const avoidCount = reported.filter((advisory) => advisory.geofenceWarning !== null).length;
    if (avoidCount > 0) {
      output.summary += ` ${avoidCount} of them should be avoided — inside a restricted/protected area or close to a boundary.`;
    }
    return output;
  },
};

const STATUS: Readonly<Record<PfzState, AgentOutput['status']>> = {
  current: 'ok',
  validity_unknown: 'ok',
  cached: 'degraded',
  partial: 'degraded',
  historical: 'degraded',
  none_nearby: 'degraded',
  none: 'degraded',
  unavailable: 'failed',
};

function summaryOf(state: PfzState, usable: number, when: string): string {
  switch (state) {
    case 'unavailable':
      return 'INCOIS PFZ advisory could not be retrieved, so no fishing zone is reported. This does not mean there are none.';
    case 'none':
      return 'The INCOIS advisory contained no fishing zone lines for this period.';
    case 'historical':
      return `INCOIS gave no advisory that covers ${when}; only older ones exist, and none is recommended.`;
    case 'none_nearby':
      return `No PFZ advisory within ${PFZ_REACH_KM} km; so none is reported.`;
    case 'cached':
      return `Reporting cached PFZ advisories (${usable} within reach); INCOIS was not reachable for a live update.`;
    case 'partial':
      return `Found ${usable} PFZ advisory line(s) within ${PFZ_REACH_KM} km, but part of the INCOIS list could not be read.`;
    case 'validity_unknown':
      return `Found ${usable} PFZ advisory line(s) within ${PFZ_REACH_KM} km. INCOIS does not state how long they hold.`;
    case 'current':
      return `Found ${usable} PFZ advisory line(s) within ${PFZ_REACH_KM} km, valid for ${when}.`;
  }
}
