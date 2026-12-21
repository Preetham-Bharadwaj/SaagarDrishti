import {
  byPfzWay,
  PFZ_REACH_KM,
  pfzAvailability,
  pfzInReach,
  pfzUsable,
  type GeoPoint,
  type PfzAdvisory,
  type PfzState,
} from '@saagardrishti/shared';

import { makeEvidence, windowFor, type Agent, type AgentOutput } from './types';
import { fetchPfzAdvisories } from '../datasources';
import { matchShownZone } from '../services/conversationContext';
import { withSeaDistance } from '../services/seaReach';
import { NOT_CHECKED, pfzRestrictions, restrictionText } from '../services/pfzRestrictions';
import type { TripDays } from '../services/routeNetwork';
import { compassLabel } from '../utils/geo';
import { logger } from '../utils/logger';

const MAX_REPORTED = 3;

/**
 * Checks every advisory's whole line against areas with rules of their own and
 * against the boundaries with neighbours. One query for all of them.
 */
async function flagGeofenceConcerns(
  advisories: PfzAdvisory[],
  origin: GeoPoint | null,
  days: TripDays,
): Promise<{ advisories: PfzAdvisory[]; checked: boolean }> {
  try {
    const found = await pfzRestrictions(advisories, origin, days);
    return {
      checked: true,
      advisories: advisories.map((advisory) => {
        const restriction = found.get(advisory.id);
        return restriction
          ? { ...advisory, geofenceWarning: restrictionText(restriction), restriction }
          : advisory;
      }),
    };
  } catch (error) {
    logger.warn({ err: error }, 'Fishing zones could not be checked against boundaries');
    return {
      checked: false,
      advisories: advisories.map((advisory) => ({
        ...advisory,
        geofenceWarning: restrictionText(NOT_CHECKED),
        restriction: NOT_CHECKED,
      })),
    };
  }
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
    const day = (iso: string): string =>
      new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const flagged = await flagGeofenceConcerns(shortlisted, context.location, {
      first: day(window.fromIso),
      last: day(window.toIso),
    });
    if (!flagged.checked) {
      output.status = output.status === 'ok' ? 'degraded' : output.status;
      output.summary += ' They could not be checked against boundaries and restricted areas.';
    }
    const reported = flagged.advisories.map((advisory) => ({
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

    const avoidCount = flagged.checked
      ? reported.filter((advisory) => advisory.geofenceWarning !== null).length
      : 0;
    if (avoidCount > 0) {
      output.summary += ` ${avoidCount} of them should be avoided: in a restricted or protected area, or at a boundary.`;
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
