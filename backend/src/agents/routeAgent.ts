import type { CoastalFeature, PfzAdvisory, RouteOption, RouteRequest } from '@saagardrishti/shared';
import { pfzUsable, routeStatusLabel, tripDeparture } from '@saagardrishti/shared';

import {
  emptyOutput,
  makeEvidence,
  windowFor,
  type Agent,
  type AgentContext,
  type AgentOutput,
} from './types';
import { buildSourceRef } from '../datasources';
import { asksAboutRouteCrossing, namesFishingZone, refersToHome } from '../llm/capabilities';
import { quoteExternal } from '../llm/grounding';
import { matchShownZone } from '../services/conversationContext';
import { findFeatureByName, findFeaturesNearby } from '../services/geoService';
import { readPlace } from '../services/placeService';
import { assessRoutes, leadingOption } from '../services/routeService';
import { haversineKm } from '../utils/geo';
import { HttpError } from '../utils/httpError';

/** The zone a route question is about: the one pointed at, else the top-ranked. */
function routeZone(context: AgentContext): PfzAdvisory | null {
  const zones = context.findings.pfz ?? [];
  const window = windowFor(context.plan);
  const trip = { from: new Date(window.fromIso), to: new Date(window.toIso) };
  if (context.shownZone) {
    const shown = matchShownZone(context.shownZone, zones);
    return shown && pfzUsable(shown, trip) ? shown : null;
  }
  const first = context.findings.zoneRanking?.find((zone) => zone.rank === 1)?.id;
  const best = zones.find((advisory) => advisory.id === first) ?? null;
  // Never route a boat by default to a zone marked to avoid, or to an old one.
  return best && !best.geofenceWarning && pfzUsable(best, trip) ? best : null;
}

const GENERIC_HARBOUR = /^(harbour|harbor|port|landing centre|landing center)$/i;

type Destination = Pick<
  RouteRequest,
  | 'mode'
  | 'destinationType'
  | 'destinationId'
  | 'destination'
  | 'destinationName'
  | 'homeHarbourId'
  | 'alsoHarbourId'
>;

/**
 * Where the question wants to go, from names and ids that are looked up, or
 * the reason there is nowhere. Nothing here comes from a language model
 * except a place name, and that is looked up like any other.
 */
async function destinationFor(context: AgentContext): Promise<Destination | { none: string }> {
  const { plan, client = {}, findings } = context;
  const has = (capability: (typeof plan.capabilities)[number]): boolean =>
    plan.capabilities.includes(capability);
  const home = client.homeHarbourId ? { homeHarbourId: client.homeHarbourId } : {};
  const hint = plan.destinationHint;

  if (refersToHome(context.question) && client.homeHarbourId) {
    return {
      mode: 'return',
      destinationType: 'harbour',
      destinationId: client.homeHarbourId,
      ...home,
    };
  }

  let named: CoastalFeature | null = null;
  if (hint !== null && !GENERIC_HARBOUR.test(hint)) named = await findFeatureByName(hint);

  const onMap = client.route;
  const aboutShownRoute =
    has('EXPLAIN_ROUTE') ||
    has('COMPARE_ROUTES') ||
    asksAboutRouteCrossing(context.question) ||
    // "How long will it take?" names no trip: it is the one on their map.
    ((has('TRAVEL_TIME') || has('PLAN_FISHING_ROUTE')) &&
      !has('RETURN_TO_SHORE') &&
      hint === null &&
      !namesFishingZone(context.question));
  const otherTrip = namesFishingZone(context.question) && onMap?.destinationType !== 'fishing_zone';
  if (aboutShownRoute && !named && !context.shownZone && onMap && !otherTrip) {
    // Another way home is another harbour; another way to a zone is another path.
    if (onMap.mode === 'return') {
      return {
        mode: 'return',
        ...home,
        ...(onMap.destinationId ? { alsoHarbourId: onMap.destinationId } : {}),
      };
    }
    return {
      destinationType: onMap.destinationType,
      ...(onMap.destinationId ? { destinationId: onMap.destinationId } : {}),
      destination: onMap.destination,
    };
  }

  if (named) {
    if (has('COMPARE_ROUTES') && client.mode === 'sea') {
      return { mode: 'return', ...home, alsoHarbourId: named.properties.id };
    }
    return {
      mode: has('RETURN_TO_SHORE') ? 'return' : 'outbound',
      destinationType: 'harbour',
      destinationId: named.properties.id,
    };
  }

  // The recommended zone, or the one a follow-up points at. The point is the
  // advisory's own, as retrieved for this answer.
  if (!has('RETURN_TO_SHORE') && hint === null && (findings.pfz ?? []).length > 0) {
    const target = routeZone(context);
    if (!target && context.shownZone) {
      return {
        none: 'The fishing zone asked about is no longer in the current advisory, so no route was planned.',
      };
    }
    if (target?.nearestPoint) {
      const ranked = findings.zoneRanking?.find((zone) => zone.id === target.id);
      const rank = ranked?.rank;
      // Nobody asked for this zone by name, so it has to be one worth going to.
      if (plan.destinationAssumed && !ranked?.recommended) {
        return {
          none: 'You did not say where to go, and no fishing zone near you can be recommended now, because of a warning, rough water or something that could not be checked. So no route was picked for you. Name a harbour or a zone to see the way there.',
        };
      }
      return {
        destinationType: 'fishing_zone',
        destinationId: target.id,
        destination: target.nearestPoint,
        destinationName: rank ? `fishing zone ${rank}` : 'the fishing zone',
      };
    }
  }

  const wantsShelter =
    has('RETURN_TO_SHORE') ||
    (hint !== null && GENERIC_HARBOUR.test(hint)) ||
    (hint === null &&
      /\b(nearest|closest|shelter|back)\b/i.test(context.question) &&
      !plan.agents.includes('pfz_agent'));
  if (wantsShelter && (hint === null || GENERIC_HARBOUR.test(hint))) {
    return { mode: 'return', ...home };
  }
  if (hint !== null) {
    const read = readPlace(hint, []);
    if (read?.kind === 'place') {
      const [nearest] = await findFeaturesNearby({ origin: read.point, radiusKm: 400, limit: 1 });
      return {
        none:
          `${read.label} has no harbour in our list, so no route was planned there.` +
          (nearest
            ? ` The nearest harbour in our list is ${nearest.properties.name}, about ${(nearest.properties.distanceKm ?? 0).toFixed(0)} km from it. Ask for it by name if that is where you want to go.`
            : ''),
      };
    }
    // Never sail someone to a place they did not name.
    return {
      none: `No harbour matching "${hint}" is in the reference dataset, so no route was planned.`,
    };
  }
  return {
    none: plan.agents.includes('pfz_agent')
      ? 'No current INCOIS fishing zone could be used as a destination, so no route was planned. Name a harbour to see the route there.'
      : 'No destination was named, so no route was planned.',
  };
}

const describeOption = (option: RouteOption): string =>
  [
    option.plan ? `${option.plan.totalDistanceKm.toFixed(0)} km by sea` : 'no route shown',
    `${option.destination.straightLineKm.toFixed(0)} km in a straight line`,
    option.worst.waveM === null ? null : `waves up to ${option.worst.waveM.toFixed(1)} m`,
    routeStatusLabel(option.status, 'en'),
  ]
    .filter((part) => part !== null)
    .join(', ');

/**
 * Route Agent.
 *
 * Works out which trip is meant, then hands it to the deterministic route
 * assessment, which compares harbours or paths and may well suggest none. When
 * no destination can be resolved it says so, rather than routing the boat
 * somewhere nobody asked for.
 */
export const routeAgent: Agent = {
  name: 'route_agent',

  async run(context): Promise<AgentOutput> {
    const { location, plan, client = {} } = context;
    if (!location) {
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

    const target = await destinationFor(context);
    if ('none' in target) {
      output.findings.routeProblem = quoteExternal(target.none);
      return { ...output, status: 'skipped', summary: target.none };
    }

    const gps =
      context.placeIsNamed !== true && !context.nearestPort && client.locationSource === 'gps';
    // "Tomorrow" is read for tomorrow, whichever way the question said it.
    const departAt = tripDeparture(windowFor(plan))?.at;
    let result;
    try {
      result = await assessRoutes(
        {
          ...target,
          origin: location,
          originSource: gps ? 'gps' : 'manual',
          ...(gps && client.locatedAt ? { locatedAt: client.locatedAt } : {}),
          ...(gps && client.accuracyM !== undefined ? { accuracyM: client.accuracyM } : {}),
          ...(departAt ? { departAt } : {}),
          ...(client.speedKmh === undefined ? {} : { speedKmh: client.speedKmh }),
          // "Safest" asks for the calmer water to be looked at as well.
          preferCalm:
            plan.capabilities.includes('COMPARE_ROUTES') ||
            /\bsafe(st|r)\b/i.test(context.question),
        },
        context.viewerId ?? null,
      );
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      // "Nearest fishing zone from Mangalore": the planner may read the start
      // as the destination. Routing a place to itself is no failure.
      const trivial = error.status === 400;
      return { ...output, status: trivial ? 'skipped' : 'failed', summary: error.message };
    }

    if ('departureChoices' in result) {
      output.findings.departureChoices = result.departureChoices;
      output.status = 'degraded';
      output.summary =
        'The position is inland, so the user was asked which harbour they leave from.';
      return output;
    }

    const { assessment } = result;
    const lead = leadingOption(assessment);
    output.findings.routeAssessment = assessment;
    if (lead?.plan) output.findings.route = lead.plan;
    const other = assessment.options.find(
      (option) =>
        option !== lead &&
        option.plan !== null &&
        haversineKm(option.destination.point, lead?.destination.point ?? location) < 1,
    );
    if (other?.plan) output.findings.alternativeRoute = other.plan;

    for (const option of assessment.options) {
      output.evidence.push(
        makeEvidence(
          `${option.strategy === 'calmer' ? 'Calmer route' : 'Route'} to ${option.destination.name ?? 'the destination'}`,
          describeOption(option),
          'saagardrishti-db',
        ),
      );
    }
    for (const source of assessment.sources) {
      if (source.id.startsWith('open-meteo') && source.status !== 'unavailable') {
        output.sources.push(
          buildSourceRef({
            id: source.id as 'open-meteo-marine' | 'open-meteo-forecast',
            status: source.status === 'cached' ? 'cached' : 'live',
            retrievedAt: source.retrievedAt,
          }),
        );
      }
    }
    const drawn = assessment.options.filter((option) => option.plan !== null).length;
    output.status = assessment.selectedId ? 'ok' : 'degraded';
    output.summary = `Compared ${assessment.options.length} option(s); ${drawn} had a checked path; ${
      assessment.selectedId ? 'one was put first' : 'none was suggested'
    }.`;
    return output;
  },
};
