import {
  SAFETY_DISCLAIMER,
  SAFETY_DISCLAIMER_TEXT,
  SAFETY_RULES,
  SEA_FRAMES,
  aboutAnotherVessel,
  emergencyText,
  seaOfPoint,
  seasIn,
  readDanger,
  replyToDanger,
  dangerAsked,
  dangerGuide,
  dangerOver,
  SAYS_NO,
  SAYS_YES,
  type AgentFindings,
  type AssistantMetadata,
  type Aspect,
  type Capability,
  type ChatClientContext,
  type ConversationTurn,
  type EmergencyPlace,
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
import { asksAboutMissingZones, namedNeighbour, ordinalSaid } from '../llm/capabilities';
import { detectLanguage, requestedLanguage } from '../llm/language';
import { localText } from '../llm/localText';
import { talk } from '../llm/talkText';
import { answerKindOf, NOT_CARRIED, planWithRules, type QueryPlan } from '../llm/planner';
import { departureNamed } from '../llm/vocabulary';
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
  keepsZoneNumbers,
  matchShownZone,
  type ConversationContext,
  type ShownZone,
} from './conversationContext';
import { pfzForMap } from './pfzForMap';
import { normaliseName, stateNamed } from './placeService';
import { placeFacts } from './routeNetwork';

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
    pfz: pfzForMap(typed.pfz ?? []),
    alerts: typed.alerts ?? [],
    cyclones: typed.cyclones ?? [],
    route: typed.route ?? null,
    routeAssessment: typed.routeAssessment ?? null,
    zones,
    // How the zones compare travels with each zone (`PfzAdvisory.activity`).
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
  PLAN_RETURN_TIME: ['waves'],
};

/** The picture for one thing asked about by name; rain and visibility have none. */
const LAYER_OF_ASPECT: Readonly<Record<Aspect, readonly string[]>> = {
  waves: ['waves'],
  swell: ['waves'],
  current: ['currents'],
  wind: ['wind'],
  gusts: ['wind'],
  windDirection: ['wind'],
  rain: [],
  visibility: [],
};
/** Questions about the sea or the sky, whose picture is that of the thing asked about. */
const ABOUT_THE_SEA: ReadonlySet<Capability> = new Set([
  'CHECK_WEATHER',
  'CHECK_WAVES',
  'COMPARE_TIMES',
]);

/** Answers somebody acts on, so the way to the official bulletin belongs under them. */
const FOR_THE_BULLETIN: ReadonlySet<Capability> = new Set([
  'CHECK_FISHING_CONDITIONS',
  'CHECK_OFFICIAL_WARNINGS',
  'CHECK_CYCLONE',
  'CHECK_LIGHTNING',
  'COMPARE_TIMES',
  'PLAN_RETURN_TIME',
  'EXPLAIN_DECISION',
  'EXPLAIN_ALERT',
  'EXPLAIN_SOURCES',
  'FIND_ZONES_TO_AVOID',
  'RETURN_TO_SHORE',
]);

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
    ? ranking.find((zone) => zone.fewerBoats)
    : null;
  const routed = findings.routeAssessment?.options[0]?.destination;
  const routedZone = routed?.type === 'fishing_zone' ? routed.id : null;
  const selectedPfzId =
    asked?.id ??
    fewest?.id ??
    // Opening the recommended zone would contradict "which should I avoid".
    (plan.capabilities.includes('FIND_ZONES_TO_AVOID')
      ? pfz.find((zone) => zone.geofenceWarning)?.id
      : // Nor is any zone opened for someone told to stay ashore.
        findings.risk?.level === 'high' || findings.risk?.level === 'severe'
        ? null
        : // The zone the answer's own route goes to: "compare the routes" once drew the
          // way to zone 2 beside the card of zone 1.
          (ranking.find(({ id }) => id === routedZone) ?? ranking.find((zone) => zone.recommended))
            ?.id) ??
    null;

  const wanted = new Set<string>(
    plan.capabilities.flatMap((capability) =>
      plan.aspect && ABOUT_THE_SEA.has(capability)
        ? LAYER_OF_ASPECT[plan.aspect]
        : (LAYERS_FOR[capability] ?? []),
    ),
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

/** What a question was about, kept for the next one. */
const topicOf = (plan: QueryPlan) => ({
  capabilities: plan.capabilities.slice(0, 8),
  trip: plan.fishingTrip ?? null,
  answered: answerKindOf(plan),
  aspect: plan.aspect ?? null,
  options: (plan.options ?? []).slice(0, 4),
  atHour: plan.atHour === true,
  limit: plan.limit ?? null,
  hoursOut: plan.hoursOut ?? null,
  timeframe: plan.timeframe,
  window: plan.window,
});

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
  // An answer about an answer leaves the topic where it was: "why?" and then "and
  // tomorrow?" still asks whether they can go.
  const aside =
    previous.capabilities.length > 0 && plan.capabilities.every((entry) => NOT_CARRIED.has(entry));
  const toZone = route !== undefined && route !== null && !plan.destinationHint && zones.length > 0;
  return {
    location,
    mode: client.mode ?? previous.mode,
    language: requestedLanguage(turn.question) ?? previous.language,
    ...(aside
      ? {
          capabilities: previous.capabilities,
          trip: previous.trip,
          answered: previous.answered,
          aspect: previous.aspect,
          options: previous.options,
          atHour: previous.atHour,
          limit: previous.limit,
          hoursOut: previous.hoursOut,
          timeframe: previous.timeframe,
          window: previous.window,
        }
      : topicOf(plan)),
    pending: null,
    // An answer that was not about zones leaves the earlier list standing, so
    // "the first one" still means something after a question about waves.
    zones: zones.length > 0 ? zones.slice(0, 6) : previous.zones,
    selectedZoneId: zones.length > 0 ? turn.selectedPfzId : previous.selectedZoneId,
    zonesFrom: zones.length > 0 ? from : previous.zonesFrom,
    zonesWithinKm:
      zones.length === 0
        ? previous.zonesWithinKm
        : (plan.withinKm ?? (keepsZoneNumbers(plan, previous) ? previous.zonesWithinKm : null)),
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

/** The rescue text never waits longer than this to learn whether the phone is on land. */
const LAND_CHECK_MS = 2_500;

/**
 * What may be said of where help is needed: this phone's own reading, and only when it
 * is recent, good enough and not on land. A harbour picked from a list, an old reading
 * or somebody else's boat give nothing to read out.
 */
async function emergencyPlace(input: OrchestratorInput, said: string): Promise<EmergencyPlace> {
  if (aboutAnotherVessel(said)) return { kind: 'other_vessel' };
  const { location, client } = input;
  const age = Date.now() - Date.parse(client?.locatedAt ?? '');
  const accuracyM = client?.accuracyM ?? null;
  const usable =
    client?.locationSource !== 'manual' &&
    age <= SAFETY_RULES.positionMaxAgeMs &&
    (accuracyM ?? 0) <= SAFETY_RULES.unusableAccuracyM;
  if (!location || !usable) return { kind: 'unknown' };
  let timer: NodeJS.Timeout | undefined;
  const onLand = await Promise.race([
    placeFacts(location).then(
      (facts) => facts.onLand,
      () => false,
    ),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), LAND_CHECK_MS);
    }),
  ]);
  clearTimeout(timer);
  // A boat tied up or run aground is on the coarse map's land as well: the words
  // "only if the phone is on the boat" go with every figure, and here there is none.
  return onLand ? { kind: 'unknown' } : { kind: 'phone', ...location, accuracyM };
}

/** "Malpe Fishing Harbour", said in reply to "which harbour?": a place and no question. */
function replyTo(
  pending: ConversationContext['pending'],
  text: string,
): { place: string | null; atSea: boolean | null; again?: 'same' | 'name' } | null {
  if (!pending || pending.missing === 'danger') return null;
  const said = text.trim().replace(/[.!?।]+$/, '');
  const same = (option: string): boolean => option.toLowerCase() === said.toLowerCase();
  if (pending.missing === 'position') {
    if (SAYS_NO.test(said)) return { place: null, atSea: false };
    return SAYS_YES.test(said) ? { place: null, atSea: true } : null;
  }
  if (departureNamed(said) !== null) return null;
  const chosen = pending.options.some(same) ? said : optionSaid(pending.options, said);
  if (chosen) return { place: chosen, atSea: null };
  // "No", or "yes" to several or to none: the question still stands, and neither is a
  // place's name.
  if (SAYS_NO.test(said)) return { place: null, atSea: null, again: 'name' };
  if (SAYS_YES.test(said) || (pending.options.length > 0 && ordinalSaid(said) !== null)) {
    return { place: null, atSea: null, again: 'same' };
  }
  const short = said.split(/\s+/).length <= 4 && !text.includes('?');
  const read = planWithRules(said);
  const names = read.kind === 'STATE' && read.capabilities.every((entry) => NOT_CARRIED.has(entry));
  return short && names && !read.timeExplicit ? { place: said, atSea: null } : null;
}

/** Words of a reply that say nothing about which one is meant. */
const SMALL_REPLY_WORDS =
  /^(the|one|in|at|of|near|from|that|this|its?|is|i|mean|meant|please|wala|wali)$/;

/**
 * Which of the places offered is meant by "yes", "the first one", "the one in Kerala":
 * what people say when the choices were read out to them. Only one of them may fit.
 */
function optionSaid(options: readonly string[], said: string): string | null {
  if (options.length === 1 && SAYS_YES.test(said)) return options[0] ?? null;
  const rank = ordinalSaid(said);
  if (rank !== null) return (rank === 'last' ? options.at(-1) : options[rank - 1]) ?? null;
  if (said.split(/\s+/).length > 6) return null;
  const words = normaliseName(said)
    .split(' ')
    .filter((word) => word !== '' && !SMALL_REPLY_WORDS.test(word));
  const state = stateNamed(said);
  const fits = options.filter((option) => {
    const has = normaliseName(option).split(' ');
    return (
      (words.length > 0 && words.every((word) => has.includes(word))) ||
      (state !== null && option.includes(state))
    );
  });
  return fits.length === 1 ? (fits[0] ?? null) : null;
}

/**
 * The reply to someone in danger: fixed rescue guidance and nothing else. It
 * goes out before any planning, data or model, because each of those takes
 * seconds and can fail.
 */
async function emergencyAnswer(
  input: OrchestratorInput,
  asked: ConversationContext['pending'],
): Promise<OrchestratorResult> {
  // "Yes" to "is someone in danger?" is about whichever boat the first words were about.
  const place = await emergencyPlace(input, asked ? asked.question : input.content);
  return {
    ...ruleAnswer(input, (locale) => emergencyText(locale, place), {
      emergency: true,
      emergencyPlace: place.kind,
    }),
    ...(asked && input.conversation ? { context: { ...input.conversation, pending: null } } : {}),
  };
}

/**
 * "My boat is thinking" may be a browser's "sinking". The numbers go out at once, as for
 * any call for help, and whether anybody is in danger is asked beside them.
 */
async function dangerQuestion(
  input: OrchestratorInput,
  conversation: ConversationContext,
): Promise<OrchestratorResult> {
  const place = await emergencyPlace(input, input.content);
  const { text, options } = dangerAsked(localeOf(input));
  return {
    ...ruleAnswer(input, () => text, {
      emergency: true,
      emergencyPlace: place.kind,
      clarification: { missing: 'danger', question: text, options },
    }),
    context: {
      ...conversation,
      pending: { missing: 'danger', question: input.content, asked: text, options },
    },
  };
}

const localeOf = (input: OrchestratorInput): string =>
  detectLanguage(input.content, input.locale, input.client?.languageChosen === true && 'menu')
    .locale;

/** Fixed words, for which nothing was looked up and no model was asked. */
function ruleAnswer(
  input: OrchestratorInput,
  words: (locale: string) => string,
  metadata: Partial<OrchestratorResult['metadata']> = {},
): OrchestratorResult {
  const locale = localeOf(input);
  return {
    content: words(locale),
    metadata: {
      ...failedAnswer(locale).metadata,
      llm: { provider: 'rule-based', model: null },
      partial: false,
      ...metadata,
    },
  };
}

/** The same, for a question that is then answered: nothing is left open. */
const plainAnswer = (
  input: OrchestratorInput,
  words: (locale: string) => string,
  conversation: ConversationContext,
): OrchestratorResult => ({
  ...ruleAnswer(input, words),
  context: { ...conversation, pending: null },
});

/** Which place is still open. Asked again, in a word: nothing is looked up for it. */
function askPlaceAgain(
  input: OrchestratorInput,
  conversation: ConversationContext,
  again: 'same' | 'name',
): OrchestratorResult {
  const { locale } = detectLanguage(
    input.content,
    input.locale,
    input.client?.languageChosen === true && 'menu',
  );
  const pending = conversation.pending!;
  const options = again === 'same' ? pending.options : [];
  const question = again === 'same' ? pending.asked : localText(locale, 'askPlaceAgain');
  const failed = failedAnswer(locale);
  return {
    content: question,
    metadata: {
      ...failed.metadata,
      llm: { provider: 'rule-based', model: null },
      partial: false,
      clarification: {
        missing: 'location',
        question,
        ...(options.length > 0 ? { options } : {}),
      },
    },
    context: { ...conversation, pending: { ...pending, asked: question, options } },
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
    const conversation = input.conversation ?? emptyContext();
    const danger = readDanger(input.content);
    const asked = conversation.pending?.missing === 'danger' ? conversation.pending : null;
    const told = asked && replyToDanger(input.content);
    if (danger === 'active' || told === 'yes') return emergencyAnswer(input, asked);
    if (told === 'no') return plainAnswer(input, dangerOver, conversation);
    if (danger === 'suspected') return dangerQuestion(input, conversation);
    if (danger === 'hypothetical') return plainAnswer(input, dangerGuide, conversation);
    if (asksAboutMissingZones(input.content)) {
      return missingZonesAnswer(input);
    }
    const startedAt = Date.now();
    // A reply to "which harbour?" answers that, and the question it stopped is then
    // answered. It is asked again in its own words, not guessed at from the reply.
    const reply = replyTo(conversation.pending, input.content);
    const question = reply ? conversation.pending!.question : input.content;
    // "No, I'm at home": there is no way back to plan, and nothing is asked again.
    if (reply?.atSea === false) {
      return plainAnswer(input, (locale) => talk(locale, 'returnNotAtSea'), conversation);
    }
    if (reply?.again) return askPlaceAgain(input, conversation, reply.again);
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
          question,
          replyPlace: reply?.place ?? null,
          saysAtSea: reply?.atSea === true,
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
    const plan = result.plan ?? planWithRules(question);
    const window = windowFor(plan);
    // Prefer the graph's own `location`: when the browser gave no position,
    // `resolveLocationNode` may have resolved one from a place named in the
    // question, and the map must centre on THAT, not stay with a null input.
    // While the place is being asked about there is none: the user's own
    // position would read as the answer for the place they named.
    // A whole-sea answer is for no place at all: not the phone's, not the harbour's.
    const effectiveLocation =
      result.clarification?.missing === 'location' ||
      result.clarification?.missing === 'position' ||
      result.seaWide
        ? null
        : (result.location ?? input.location);
    const layers = buildLayers(findings as Record<string, unknown>, effectiveLocation);
    const directives = buildDirectives(plan, findings, layers, result.shownZone, question);
    const sources = mergeSourceRefs(result.sources ?? []);
    const evidence = attachProvenance(
      collectEvidence(findings, result.evidence ?? []),
      sources,
      window,
      effectiveLocation,
    );
    const [primary = 'GENERAL_MARINE_QUERY', ...secondary] = plan.capabilities;

    const officialPages = officialPagesFor({ plan, question }, findings);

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
      ...(result.departure ? { departure: result.departure } : {}),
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
        ...(plan.kind ? { kind: plan.kind } : {}),
        ...(plan.aspect ? { aspect: plan.aspect } : {}),
        ...(plan.options
          ? {
              options: plan.options.map(({ fromIso, toIso, label }) => ({ fromIso, toIso, label })),
            }
          : {}),
        ...(result.repaired.length > 0 ? { repaired: result.repaired } : {}),
      },
      ...(result.clarification ? { clarification: result.clarification } : {}),
      execution: {
        tasks: withResults(result.tasks, result.taskResults),
        totalMs: Date.now() - startedAt,
        modelCalls: result.modelCalls,
      },
      ...(result.safety ? { safety: result.safety } : {}),
      ...(findings.officialBulletin &&
      (plan.fishingTrip || plan.capabilities.some((entry) => FOR_THE_BULLETIN.has(entry)))
        ? { officialBulletin: findings.officialBulletin }
        : {}),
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
                  ...topicOf(plan),
                  pending: {
                    missing: 'location',
                    question: question.slice(0, 2_000),
                    asked: result.clarification.question.slice(0, 1_000),
                    options: (result.clarification.options ?? []).slice(0, 6),
                  },
                },
              }
            : result.clarification.missing === 'position'
              ? {
                  context: {
                    ...conversation,
                    pending: {
                      missing: 'position',
                      question: question.slice(0, 2_000),
                      asked: result.clarification.question.slice(0, 1_000),
                      options: [],
                    },
                  },
                }
              : {}
        : {
            context: nextContext(conversation, {
              plan,
              question,
              location: effectiveLocation,
              placeSource: result.placeSource,
              placeLabel: result.assumedPlace,
              client: result.departure
                ? { ...client, locationSource: 'manual', harbourName: result.departure.name }
                : client,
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
