import {
  SAFETY_DISCLAIMER,
  SAFETY_DISCLAIMER_TEXT,
  SAFETY_RULES,
  SEA_FRAMES,
  emergencyText,
  seaOfPoint,
  seasIn,
  soundsLikeEmergency,
  type AgentFindings,
  type AssistantMetadata,
  type Capability,
  type ChatClientContext,
  type ConversationTurn,
  type Evidence,
  type GeoPoint,
  type MapDirectives,
  type MapLayerPayload,
  type MonitoringEvidence,
  type QueryUnderstanding,
  type RegionAnswer,
  type SeaScope,
  type SourceRef,
  AREA_KINDS,
} from '@saagardrishti/shared';

import { officialPagesFor } from '../agents/conversation';
import { claimsFor, collectEvidence, detailsFor } from '../agents/responseAgent';
import { windowFor } from '../agents/types';
import { env } from '../config/env';
import { mergeSourceRefs, outlookCoversUntil } from '../datasources';
import { asksAboutMissingZones, namedNeighbour } from '../llm/capabilities';
import { detectLanguage, requestedLanguage } from '../llm/language';
import { localText } from '../llm/localText';
import { talk } from '../llm/talkText';
import { planWithRules, type QueryPlan } from '../llm/planner';
import { withResults } from '../orchestrator/executionPlan';
import {
  getGraph,
  MAX_GRAPH_STEPS,
  type ProgressListener,
  type ReadingListener,
  type FoundListener,
} from '../orchestrator/graph';
import type { GraphStateType } from '../orchestrator/state';
import { logger } from '../utils/logger';
import {
  emptyContext,
  matchShownZone,
  type ConversationContext,
  type ShownZone,
} from './conversationContext';
import { compareCrowding } from './zoneComparison';

/**
 * The seam the chat layer talks to.
 *
 * Phase 1 shipped a rule-based stub behind this interface; Phase 2 onward it is
 * backed by the LangGraph multi-agent graph. Nothing above this file changed
 * when that swap happened, which is the point of the interface.
 */
export interface OrchestratorInput {
  content: string;
  location: GeoPoint | null;
  locale: string;
  history?: ConversationTurn[];
  viewerId?: string | null;
  client?: ChatClientContext;
  /** This conversation's memory. Omitted means none. */
  conversation?: ConversationContext;
  /** The last check of the user's own safety watch, if one is running. */
  monitoring?: MonitoringEvidence;
  onProgress?: ProgressListener;
  onReading?: ReadingListener;
  onFound?: FoundListener;
  /** Aborted when the asker has gone: no further step is begun. */
  signal?: AbortSignal;
}

export interface OrchestratorResult {
  content: string;
  metadata: AssistantMetadata;
  /** What the conversation should remember; absent when nothing changed. */
  context?: ConversationContext;
}

export interface Orchestrator {
  handle(input: OrchestratorInput): Promise<OrchestratorResult>;
}

/** Assembles the map payload from whatever the agents actually found. */
export function buildLayers(
  findings: Awaited<ReturnType<typeof getGraph>> extends never ? never : Record<string, unknown>,
  location: GeoPoint | null,
): MapLayerPayload {
  const typed = findings as {
    pfz?: MapLayerPayload['pfz'];
    alerts?: MapLayerPayload['alerts'];
    cyclones?: MapLayerPayload['cyclones'];
    route?: MapLayerPayload['route'];
    routeAssessment?: MapLayerPayload['routeAssessment'];
    geofence?: { checks: Array<{ zone: { id: string; name: string; kind: string } }> };
    community?: AgentFindings['community'];
  };

  // Which areas are near, not their outlines: the map reads those once, and a
  // hundred kilobytes of them travelled to and from the database with every answer.
  const zones = (typed.geofence?.checks ?? []).map(({ zone: { id, name, kind } }) => ({
    id,
    name,
    kind,
  }));

  return {
    focus: location,
    pfz: typed.pfz ?? [],
    alerts: typed.alerts ?? [],
    cyclones: typed.cyclones ?? [],
    route: typed.route ?? null,
    routeAssessment: typed.routeAssessment ?? null,
    zones,
    // Only what the map draws: the per-zone comparison stays in the findings.
    community: typed.community
      ? {
          reports: typed.community.reports,
          activity: typed.community.activity,
          evidence: typed.community.evidence,
        }
      : null,
  };
}

/** Map layers that show what a question was about. */
const LAYERS_FOR: Readonly<Partial<Record<Capability, readonly string[]>>> = {
  ANALYZE_SST: ['sst'],
  ANALYZE_CHLOROPHYLL: ['chlorophyll'],
  CHECK_WAVES: ['waves'],
  CHECK_WEATHER: ['wind'],
  CHECK_BOUNDARY: ['zones'],
  FIND_ZONES_TO_AVOID: ['zones'],
  RETURN_TO_SHORE: ['features'],
};

const AREAS_TO_SHOW: ReadonlySet<string> = new Set([...AREA_KINDS, 'international_boundary']);

/** The stretch of boundary a question was about, for the map to show. */
function askedLine(
  plan: QueryPlan,
  findings: AgentFindings,
  question: string,
): MapDirectives['boundary'] {
  if (!plan.capabilities.includes('CHECK_BOUNDARY') || plan.zoneReference) return null;
  const country = namedNeighbour(question);
  const line = findings.geofence?.boundary?.lines.find(
    ({ kind, neighbour }) =>
      kind === 'international_boundary' && (country === null || neighbour === country),
  );
  return line?.nearestPoint && line.neighbour
    ? { neighbour: line.neighbour, nearest: line.nearestPoint }
    : null;
}

/**
 * What the map should do with this answer. Every id is one of this answer's
 * own advisories and every point one the agents retrieved.
 */
export function buildDirectives(
  plan: QueryPlan,
  findings: AgentFindings,
  layers: MapLayerPayload,
  shownZone: ShownZone | null,
  question = '',
): MapDirectives {
  const pfz = findings.pfz ?? [];
  const ranking = findings.zoneRanking ?? [];
  const asked = shownZone ? matchShownZone(shownZone, pfz) : null;
  const fewest = plan.capabilities.includes('FIND_LESS_CROWDED_PFZ')
    ? compareCrowding(findings.community?.aroundPfz ?? [])
    : null;
  const selectedPfzId =
    asked?.id ??
    (fewest?.kind === 'fewest' ? fewest.pfzId : null) ??
    // Opening the recommended zone would contradict "which should I avoid".
    (plan.capabilities.includes('FIND_ZONES_TO_AVOID')
      ? pfz.find((zone) => zone.geofenceWarning)?.id
      : // Nor is any zone opened for someone told to stay ashore.
        findings.risk?.level === 'high' || findings.risk?.level === 'severe'
        ? null
        : ranking.find((zone) => zone.recommended)?.id) ??
    null;

  const wanted = new Set<string>(
    plan.capabilities.flatMap((capability) => LAYERS_FOR[capability] ?? []),
  );
  if (pfz.length > 0) wanted.add('pfz');
  if (layers.route) wanted.add('route');
  if (layers.cyclones.length > 0) wanted.add('cyclones');
  if (layers.alerts.length > 0) wanted.add('alerts');
  // Limit lines lie along the whole coast, so some are near every answer. Only
  // an area to stay out of puts itself on the map; the rest wait to be asked for.
  if (layers.zones.some(({ kind }) => AREAS_TO_SHOW.has(kind))) wanted.add('zones');
  if (layers.community) wanted.add('community');

  return {
    highlightPfzIds: ranking.map((zone) => zone.id),
    selectedPfzId: pfz.some((advisory) => advisory.id === selectedPfzId) ? selectedPfzId : null,
    layers: [...wanted],
    focus: asked?.nearestPoint ?? layers.focus,
    boundary: askedLine(plan, findings, question),
  };
}

/** Sources whose facts hold for the window asked about, not for "now". */
const isForecast = (sourceId: string): boolean => sourceId.startsWith('open-meteo');

/** Adds when, where and from whom to each fact, from the source that gave it. */
export function attachProvenance(
  evidence: Evidence[],
  sources: SourceRef[],
  window: { fromIso: string; toIso: string },
  location: GeoPoint | null,
): Evidence[] {
  const byId = new Map(sources.map((source) => [source.id, source]));
  const round = (value: number): number => Math.round(value * 100) / 100;
  return evidence.map((item) => {
    const source = byId.get(item.sourceId);
    const forecast = isForecast(item.sourceId);
    return {
      ...item,
      provenance: {
        provider: source?.name ?? null,
        availability: source?.status ?? null,
        retrievedAt: source?.retrievedAt ?? null,
        ageSeconds: source?.ageSeconds ?? null,
        validFrom: forecast ? window.fromIso : null,
        validTo: forecast ? window.toIso : null,
        coverage: location
          ? { latitude: round(location.latitude), longitude: round(location.longitude) }
          : null,
        limitation: source?.note ?? null,
      },
    };
  });
}

/** What this conversation should remember after this turn. */
export function nextContext(
  previous: ConversationContext,
  turn: {
    plan: QueryPlan;
    question: string;
    location: GeoPoint | null;
    placeSource: QueryUnderstanding['place']['source'];
    placeLabel: string | null;
    client: ChatClientContext;
    /** Where the phone said it was, whatever place the answer is for. */
    device?: GeoPoint | null;
    findings: AgentFindings;
    selectedPfzId: string | null;
    evidenceIds: string[];
    /** The answer was for a whole sea: see `GraphState.seaWide`. */
    seaWide?: boolean;
    now?: Date;
  },
): ConversationContext {
  const { plan, findings, client } = turn;
  const now = (turn.now ?? new Date()).toISOString();

  let { location } = previous;
  if (turn.placeSource === 'nearest_port') {
    // The phone sends where it is with every question, so the port is worked
    // out again each time; an older place must not outlive it either.
    location = null;
  } else if (turn.location && turn.placeSource !== 'previous' && turn.placeSource !== 'none') {
    location = {
      point: turn.location,
      source: turn.placeSource,
      label: turn.placeSource === 'manual' ? (client.harbourName ?? null) : turn.placeLabel,
      // When the fix was taken, not when the question was asked.
      at: turn.placeSource === 'gps' ? (client.locatedAt ?? now) : now,
      accuracyM: turn.placeSource === 'gps' ? (client.accuracyM ?? null) : null,
      device:
        turn.placeSource === 'named' && turn.device
          ? { point: turn.device, source: client.locationSource === 'manual' ? 'manual' : 'gps' }
          : null,
    };
  }

  const zones = (findings.zoneRanking ?? []).flatMap(({ id, rank }) => {
    const advisory = findings.pfz?.find((candidate) => candidate.id === id);
    return advisory?.nearestPoint
      ? [{ id, rank, point: advisory.nearestPoint, advisoryDate: advisory.advisoryDate }]
      : [];
  });

  const { route } = findings;
  const from = turn.location && { point: turn.location, moving: turn.placeSource === 'gps' };
  const toZone = route !== undefined && route !== null && !plan.destinationHint && zones.length > 0;
  return {
    location,
    mode: client.mode ?? previous.mode,
    language: requestedLanguage(turn.question) ?? previous.language,
    capabilities: plan.capabilities.slice(0, 8),
    trip: plan.fishingTrip ?? null,
    timeframe: plan.timeframe,
    window: plan.window,
    // An answer that was not about zones leaves the earlier list standing, so
    // "the first one" still means something after a question about waves.
    zones: zones.length > 0 ? zones.slice(0, 6) : previous.zones,
    selectedZoneId: zones.length > 0 ? turn.selectedPfzId : previous.selectedZoneId,
    zonesFrom: zones.length > 0 ? from : previous.zonesFrom,
    route: route
      ? {
          // "fishing zone 2" is a number in this answer, not a place to look up.
          destinationName: toZone ? null : route.destinationName,
          zoneId: toZone ? turn.selectedPfzId : null,
          from,
        }
      : previous.route,
    // The sea a cyclone answer spoke of: the one asked about, or the harbour's own.
    sea:
      plan.seaBasin ??
      (plan.capabilities.includes('CHECK_CYCLONE') && turn.location
        ? seaOfPoint(turn.location)
        : previous.sea),
    seaWide: turn.seaWide === true,
    warningIds: (findings.alerts ?? []).slice(0, 10).map((alert) => alert.id),
    evidenceIds: turn.evidenceIds.slice(0, 60),
  };
}

/** Where the map looks for a whole-sea answer, and the outlook it was read from. */
export function regionAnswer(scope: SeaScope, findings: AgentFindings): RegionAnswer {
  const outlook = findings.outlook;
  return {
    seas: seasIn(scope),
    frame: SEA_FRAMES[scope],
    outlook: outlook
      ? {
          issuedAt: outlook.issuedAt,
          coversUntil: outlookCoversUntil(outlook),
          usableUntil: outlook.usableUntil,
        }
      : null,
  };
}

/** The reply when the graph itself broke: no data, and no hint of an all-clear. */
function failedAnswer(locale: string): OrchestratorResult {
  const disclaimer = SAFETY_DISCLAIMER_TEXT[locale] ?? SAFETY_DISCLAIMER;
  return {
    content: `${localText(locale, 'warningsUnverified')}\n\n${talk(locale, 'noData')}\n\n⚠ ${disclaimer}`,
    metadata: {
      phase: 6,
      locale,
      detectedLanguage: null,
      plannedAgents: [],
      trace: [],
      evidence: [],
      sources: [],
      risk: null,
      assumedLocation: null,
      layers: null,
      llm: { provider: 'rule-based', model: null, fallbackReason: 'the planner failed' },
      partial: true,
    },
  };
}

/**
 * The reply to someone in danger: fixed rescue guidance and nothing else. It
 * goes out before any planning, data or model, because each of those takes
 * seconds and can fail.
 */
function emergencyAnswer(input: OrchestratorInput): OrchestratorResult {
  const measured = input.client?.locationSource !== 'manual';
  const age = Date.now() - Date.parse(input.client?.locatedAt ?? '');
  // An old fix would send the rescue to the wrong place.
  const position =
    measured && age <= SAFETY_RULES.positionMaxAgeMs ? (input.location ?? null) : null;
  const { locale } = detectLanguage(
    input.content,
    input.locale,
    input.client?.languageChosen === true && 'menu',
  );
  const failed = failedAnswer(locale);
  return {
    content: emergencyText(locale, position),
    metadata: {
      ...failed.metadata,
      llm: { provider: 'rule-based', model: null },
      partial: false,
      emergency: true,
    },
  };
}

/** How the app behaves is a fact about the app: nothing is fetched to say it. */
function missingZonesAnswer(input: OrchestratorInput): OrchestratorResult {
  const { locale } = detectLanguage(
    input.content,
    input.locale,
    input.client?.languageChosen === true && 'menu',
  );
  const failed = failedAnswer(locale);
  return {
    content: localText(locale, 'ifZonesUnread'),
    metadata: {
      ...failed.metadata,
      llm: { provider: 'rule-based', model: null },
      partial: false,
    },
  };
}

export const graphOrchestrator: Orchestrator = {
  async handle(input: OrchestratorInput): Promise<OrchestratorResult> {
    if (soundsLikeEmergency(input.content)) {
      return emergencyAnswer(input);
    }
    if (asksAboutMissingZones(input.content)) {
      return missingZonesAnswer(input);
    }
    const startedAt = Date.now();
    const conversation = input.conversation ?? emptyContext();
    // A position with no stated source came from a device; a source with no
    // position says nothing.
    const { locationSource, ...rest } = input.client ?? {};
    const client: ChatClientContext = input.location
      ? { ...rest, locationSource: locationSource ?? 'gps' }
      : rest;

    let result: GraphStateType;
    try {
      result = await getGraph().invoke(
        {
          question: input.content,
          location: input.location,
          sessionLocale: input.locale,
          locale: input.locale,
          history: input.history ?? [],
          viewerId: input.viewerId ?? null,
          client,
          conversation,
          ...(input.monitoring ? { findings: { monitoring: input.monitoring } } : {}),
          deadlineAt: startedAt + env.chat.deadlineMs,
        },
        {
          recursionLimit: MAX_GRAPH_STEPS,
          configurable: {
            onProgress: input.onProgress,
            onReading: input.onReading,
            onFound: input.onFound,
          },
          ...(input.signal ? { signal: input.signal } : {}),
        },
      );
    } catch (error) {
      if (input.signal?.aborted) throw error;
      // Nothing inside the graph should throw. If it does, say nothing was
      // found rather than lose the fisherman's question to a 500.
      logger.error({ err: error }, 'The agent graph failed');
      return failedAnswer(input.locale);
    }

    const findings = result.findings ?? {};
    const trace = result.trace ?? [];
    const plan = result.plan ?? planWithRules(input.content);
    const window = windowFor(plan);
    // Prefer the graph's own `location`: when the browser gave no position,
    // `resolveLocationNode` may have resolved one from a place named in the
    // question, and the map must centre on THAT, not stay with a null input.
    // While the place is being asked about there is none: the user's own
    // position would read as the answer for the place they named.
    // A whole-sea answer is for no place at all: not the phone's, not the harbour's.
    const effectiveLocation =
      result.clarification?.missing === 'location' || result.seaWide
        ? null
        : (result.location ?? input.location);
    const layers = buildLayers(findings as Record<string, unknown>, effectiveLocation);
    const directives = buildDirectives(plan, findings, layers, result.shownZone, input.content);
    const sources = mergeSourceRefs(result.sources ?? []);
    const evidence = attachProvenance(
      collectEvidence(findings, result.evidence ?? []),
      sources,
      window,
      effectiveLocation,
    );
    const [primary = 'GENERAL_MARINE_QUERY', ...secondary] = plan.capabilities;

    const officialPages = officialPagesFor({ plan, question: input.content }, findings);

    const metadata: AssistantMetadata = {
      phase: 6,
      locale: result.locale ?? input.locale,
      detectedLanguage: result.detectedLanguage ?? null,
      plannedAgents: result.clarification ? [] : plan.agents,
      trace,
      evidence,
      sources,
      risk: findings.risk ?? null,
      assumedLocation: result.assumedPlace ?? null,
      layers,
      llm: {
        provider: result.usedModel && result.llmProvider ? result.llmProvider : 'rule-based',
        model: result.usedModel ? (result.llmModel ?? null) : null,
        ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
      },
      ...(result.partlyEnglish ? { partlyEnglish: true } : {}),
      details: result.brief ? detailsFor(result.brief) : null,
      partial: trace.some((entry) => entry.status === 'degraded' || entry.status === 'failed'),
      understanding: {
        language: result.locale,
        primary,
        secondary,
        timeWindow: window,
        place: {
          source: result.placeSource,
          // A whole sea is no harbour's answer, not even the one picked.
          label: result.seaWide ? null : (result.assumedPlace ?? client.harbourName ?? null),
        },
        zoneReference: plan.zoneReference,
        inherited: [...new Set(result.inherited)].filter((item) => !result.letGo.includes(item)),
        understoodBy: plan.planner,
      },
      ...(result.clarification ? { clarification: result.clarification } : {}),
      execution: {
        tasks: withResults(result.tasks, result.taskResults),
        totalMs: Date.now() - startedAt,
        modelCalls: result.modelCalls,
      },
      ...(result.safety ? { safety: result.safety } : {}),
      ...(findings.officialBulletin ? { officialBulletin: findings.officialBulletin } : {}),
      ...(result.clarification || officialPages.length === 0 ? {} : { officialPages }),
      // A clarifying question is no reason to move the map.
      ...(result.clarification ? {} : { map: directives, trip: findings.trip ?? null }),
      claims: result.brief ? claimsFor(result.brief, evidence) : [],
      region: result.seaWide && plan.seaBasin ? regionAnswer(plan.seaBasin, findings) : null,
    };

    return {
      content:
        result.answer && result.answer.trim().length > 0
          ? result.answer
          : talk(result.locale, 'noData'),
      metadata,
      // A question back keeps what was asked, so that the place alone is enough
      // of a reply, and drops the old place, which is not the one meant.
      ...(result.clarification
        ? result.clarification.missing === 'sea'
          ? {
              // The sea they pick ("Arabian Sea") is enough of a reply.
              context: { ...conversation, capabilities: ['CHECK_CYCLONE'], seaWide: true },
            }
          : result.clarification.missing === 'location'
            ? {
                context: {
                  ...conversation,
                  location: null,
                  capabilities: plan.capabilities.slice(0, 8),
                  trip: plan.fishingTrip ?? null,
                  timeframe: plan.timeframe,
                  window: plan.window,
                },
              }
            : {}
        : {
            context: nextContext(conversation, {
              plan,
              question: input.content,
              location: effectiveLocation,
              placeSource: result.placeSource,
              placeLabel: result.assumedPlace,
              client,
              device: input.location,
              findings,
              selectedPfzId: directives.selectedPfzId,
              evidenceIds: evidence.map((item) => item.id),
              seaWide: result.seaWide,
            }),
          }),
    };
  },
};
