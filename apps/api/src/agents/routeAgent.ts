import type { GeoPoint } from '@saagardrishti/shared';

import { emptyOutput, makeEvidence, type Agent, type AgentOutput } from './types';
import { buildSourceRef } from '../datasources';
import { findFeatureByName, findFeaturesNearby } from '../services/geoService';
import { planRoute } from '../services/routeService';
import { compassLabel } from '../utils/geo';
import { logger } from '../utils/logger';

/**
 * Route Agent.
 *
 * Resolves the destination the user named — or the nearest harbour when they
 * asked for shelter — then plans a sea route that avoids land and restricted
 * areas. When no destination can be resolved it says so and asks, rather than
 * routing the boat somewhere nobody asked for.
 */
export const routeAgent: Agent = {
  name: 'route_agent',

  async run(context): Promise<AgentOutput> {
    if (!context.location) {
      return emptyOutput('No position supplied, so no route could be planned.', 'skipped');
    }

    const output: AgentOutput = {
      findings: {},
      evidence: [],
      sources: [
        buildSourceRef({ id: 'saagardrishti-db', status: 'live', retrievedAt: new Date() }),
      ],
      status: 'ok',
      summary: '',
    };

    let destination: GeoPoint | null = null;
    let destinationName: string | null = null;
    /** Harbours reported to the user when they asked where the nearest ones are. */
    let shortlist: Awaited<ReturnType<typeof findFeaturesNearby>> = [];

    const hint = context.plan.destinationHint;
    const wantsNearestShelter =
      hint === null &&
      /\b(nearest|closest|shelter|safe harbour|safe harbor|back)\b/i.test(context.question);

    try {
      if (hint !== null && !/^(harbour|harbor|port|landing centre|landing center)$/i.test(hint)) {
        const feature = await findFeatureByName(hint);
        if (feature) {
          const [longitude, latitude] = feature.geometry.coordinates;
          destination = { latitude, longitude };
          destinationName = feature.properties.name;
        }
      }

      if (!destination && (wantsNearestShelter || hint !== null)) {
        // Three, not one: the user may have asked where the harbours are, and
        // the answer should name them rather than silently pick one.
        shortlist = await findFeaturesNearby({
          origin: context.location,
          radiusKm: 200,
          limit: 3,
        });
        const nearest = shortlist[0];
        if (nearest) {
          const [longitude, latitude] = nearest.geometry.coordinates;
          destination = { latitude, longitude };
          destinationName = nearest.properties.name;
        }
      }
    } catch (error) {
      logger.warn({ err: error }, 'Could not resolve a route destination');
      return emptyOutput('The destination could not be looked up.', 'failed');
    }

    if (shortlist.length > 0) {
      output.findings.nearbyHarbours = shortlist;
    }

    for (const feature of shortlist) {
      const distance = feature.properties.distanceKm;
      output.evidence.push(
        makeEvidence(
          'Nearby harbour',
          `${feature.properties.name}, ${feature.properties.state}` +
            `${distance === undefined ? '' : ` — ${distance.toFixed(1)} km away`}`,
          'saagardrishti-db',
        ),
      );
    }

    if (!destination) {
      output.status = 'skipped';
      output.summary =
        hint === null
          ? 'No destination was named, so no route was planned.'
          : `No harbour matching "${hint}" is in the reference dataset, so no route was planned.`;
      if (shortlist.length > 0) {
        output.status = 'degraded';
        output.summary = `Listed the ${shortlist.length} nearest harbours; no route was planned.`;
      }
      return output;
    }

    const result = await planRoute({ origin: context.location, destination, destinationName });

    if (!result.ok) {
      output.status = 'failed';
      output.summary = result.reason;
      return output;
    }

    output.findings.route = result.plan;

    const heading = result.plan.legs[0];
    output.evidence.push(
      makeEvidence(
        `Route to ${destinationName ?? 'destination'}`,
        `${result.plan.totalDistanceKm.toFixed(1)} km over ${result.plan.legs.length} leg(s)` +
          `${result.plan.estimatedHours !== null ? `, about ${result.plan.estimatedHours.toFixed(1)} h at ${result.plan.assumedSpeedKmh} km/h` : ''}` +
          `${heading ? `, initial heading ${compassLabel(heading.bearingDeg)}` : ''}`,
        'saagardrishti-db',
      ),
    );

    if (result.plan.risk !== 'unknown') {
      output.evidence.push(
        makeEvidence(
          'Worst conditions on route',
          `${result.plan.risk} sea state`,
          'open-meteo-marine',
        ),
      );
      output.sources.push(
        buildSourceRef({ id: 'open-meteo-marine', status: 'live', retrievedAt: new Date() }),
      );
    }

    const landChecked = result.plan.avoided.length > 0;
    output.status = landChecked && result.plan.risk !== 'unknown' ? 'ok' : 'degraded';
    output.summary = `Planned a ${result.plan.totalDistanceKm.toFixed(0)} km route to ${destinationName ?? 'the destination'}${
      landChecked ? ', avoiding land and restricted areas' : ' (land data unavailable)'
    }.`;

    return output;
  },
};
