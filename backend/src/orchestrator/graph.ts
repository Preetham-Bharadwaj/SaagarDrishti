import type {
  AgentFindings,
  AgentName,
  AgentTrace,
  Evidence,
  GeoPoint,
  ProgressStep,
  SourceRef,
  ToolName,
} from '@saagardrishti/shared';
import type { RunnableConfig } from '@langchain/core/runnables';
import { END, START, StateGraph } from '@langchain/langgraph';

import { blockedBy, buildExecutionPlan, type TaskResult } from './executionPlan';
import { GraphState, type GraphStateType } from './state';
import { communityAgent } from '../agents/communityAgent';
import { gisRiskAgent } from '../agents/gisRiskAgent';
import { oceanDataAgent } from '../agents/oceanDataAgent';
import { pfzAgent } from '../agents/pfzAgent';
import { composeAnswer } from '../agents/responseAgent';
import { routeAgent } from '../agents/routeAgent';
import { windowFor, type Agent, type AgentContext } from '../agents/types';
import { weatherAgent } from '../agents/weatherAgent';
import { env } from '../config/env';
import { asksAboutFishingTrip, namesFishingZone, refersToHome } from '../llm/capabilities';
import { isLlmEnabled } from '../llm/client';
import { detectLanguage } from '../llm/language';
import { quoteExternal } from '../llm/grounding';
import { localText } from '../llm/localText';
import { talk } from '../llm/talkText';
import { applyFollowUp, planQuery, planWithRules, type QueryPlan } from '../llm/planner';
import { isTimezone } from '../llm/timeExpressions';
import {
  minutesSince,
  POSITION_FRESH_MINUTES,
  resolveZoneReference,
  reusableLocation,
  summariseContext,
} from '../services/conversationContext';
import { findFeaturesNearby, findNearestFeature, listFeatures } from '../services/geoService';
import { validateSafety } from '../services/safetyValidation';
import { readPlaceInText, type PlaceReading } from '../services/placeService';
import { attachZoneConditions, rankZones } from '../services/zoneComparison';
import { placeFacts } from '../services/routeNetwork';
import { restrictedAreasCrossed } from '../services/zoneService';
import { haversineKm } from '../utils/geo';
import { logger } from '../utils/logger';

/**
 * The multi-agent graph.
 *
 *   detect_language → plan_query → resolve_location → plan_tasks
 *        │ (something essential is missing) ──────────────────────────→ respond
 *        ├ weather_agent    ┐
 *        ├ pfz_agent        ├→ gather ┬ community_agent ┐
 *        └ ocean_data_agent ┘         ├ gis_risk_agent  ├→ correlate
 *                                     └ zone_comparison ┘
 *   correlate → route_agent (if asked) → validate_safety → respond
 *
 * Only tasks in the validated plan run (see `executionPlan.ts`). Within a step
 * they run in parallel: the slowest sets the latency, not the sum. A step
 * starts only once what it reads exists: community activity and conditions are
 * measured around the advisories, risk scores the forecast, and a route may go
 * to the zone that was ranked first.
 *
 * Every task has its own time limit inside the request's overall deadline, at
 * most one retry, and reports what became of it. A task that fails costs the
 * answer that part, never the whole answer.
 *
 * `community_agent` never feeds the risk score: user reports are not hazard
 * evidence. `validate_safety` is deterministic and runs before every answer.
 */

/** Nodes on the longest path, with room to spare. More than this is a loop. */
export const MAX_GRAPH_STEPS = 16;
/** Kept back from the deadline so there is always time to write the answer. */
const ANSWER_RESERVE_MS = 12_000;
/** A throw this fast was a glitch; a slow one has spent its time already. */
const RETRY_WITHIN_MS = 3_000;

const FIRST_STEP = ['weather_agent', 'pfz_agent', 'ocean_data_agent'] as const;
const SECOND_STEP = ['community_agent', 'gis_risk_agent', 'zone_comparison'] as const;

const AGENTS = {
  weather_agent: weatherAgent,
  pfz_agent: pfzAgent,
  ocean_data_agent: oceanDataAgent,
  community_agent: communityAgent,
  gis_risk_agent: gisRiskAgent,
  route_agent: routeAgent,
} as const satisfies Partial<Record<AgentName, Agent>>;

const PROGRESS: Readonly<Partial<Record<ToolName, ProgressStep>>> = {
  weather_agent: 'weather',
  pfz_agent: 'zones',
  ocean_data_agent: 'ocean',
  community_agent: 'community',
  gis_risk_agent: 'warnings',
  zone_comparison: 'compare',
  route_agent: 'route',
};

export type ProgressListener = (step: ProgressStep) => void;

/** Tells the listener, if the caller passed one. Never allowed to fail a task. */
function announce(config: RunnableConfig | undefined, step: ProgressStep | undefined): void {
  const listener = config?.configurable?.onProgress as ProgressListener | undefined;
  if (listener && step) {
    try {
      listener(step);
    } catch (error) {
      logger.debug({ err: error }, 'Progress could not be delivered');
    }
  }
}

function toContext(state: GraphStateType): AgentContext {
  return {
    question: state.question,
    location: state.location,
    locale: state.locale,
    plan: state.plan ?? planWithRules(state.question),
    history: state.history,
    findings: state.findings,
    assumedPlace: state.assumedPlace,
    viewerId: state.viewerId,
    shownZone: state.shownZone,
    locationNote: state.locationNote,
    nearestPort: state.nearestPort,
    placeIsNamed: state.placeSource === 'named' && state.client.locationSource !== undefined,
    safety: state.safety,
    client: state.client,
  };
}

class TaskTimeout extends Error {}

async function withinTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new TaskTimeout(`no answer within ${Math.round(ms / 1000)} s`)),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

interface TaskOutput {
  findings: AgentFindings;
  evidence: Evidence[];
  sources: SourceRef[];
  status: TaskResult['status'];
  summary: string;
}

type TaskState = Pick<GraphStateType, 'tasks' | 'taskResults' | 'deadlineAt'>;

/**
 * Runs one planned task: checks what it depends on, holds it to its time
 * limit, retries a quick glitch once, and records the outcome.
 */
export async function runTask(
  tool: ToolName,
  state: TaskState,
  work: () => Promise<TaskOutput>,
  config?: RunnableConfig,
): Promise<Partial<GraphStateType>> {
  const startedAt = Date.now();
  const task = state.tasks.find((candidate) => candidate.tool === tool);
  const agent = tool in AGENTS ? (tool as AgentName) : null;

  const finish = (
    status: Exclude<TaskResult['status'], 'pending'>,
    summary: string,
    attempts: number,
    output?: TaskOutput,
  ): Partial<GraphStateType> => {
    const durationMs = Date.now() - startedAt;
    const trace: AgentTrace[] = agent ? [{ agent, status, durationMs, summary }] : [];
    return {
      ...(output
        ? {
            findings: output.findings,
            evidence: output.evidence.map((item) => ({ ...item, ...(agent ? { agent } : {}) })),
            sources: output.sources,
          }
        : {}),
      trace,
      taskResults: { [tool]: { id: tool, status, attempts, durationMs, note: summary } },
    };
  };

  const blocker = task ? blockedBy(task, state.taskResults) : null;
  if (blocker) {
    return finish('skipped', `Not run: it needs ${blocker}, which returned nothing.`, 0);
  }
  const remaining = state.deadlineAt - Date.now() - ANSWER_RESERVE_MS;
  if (remaining < 500) {
    return finish('skipped', 'Not run: the request was out of time.', 0);
  }

  announce(config, PROGRESS[tool]);
  const limit = Math.min(task?.timeoutMs ?? 30_000, remaining);
  for (let attempt = 1; ; attempt += 1) {
    const attemptStarted = Date.now();
    try {
      const output = await withinTime(work(), Math.max(1, limit - (attemptStarted - startedAt)));
      return finish(
        output.status === 'pending' ? 'degraded' : output.status,
        output.summary,
        attempt,
        output,
      );
    } catch (error) {
      const glitch =
        !(error instanceof TaskTimeout) && Date.now() - attemptStarted < RETRY_WITHIN_MS;
      if (attempt === 1 && glitch) {
        logger.debug({ err: error, tool }, 'Task failed fast; retrying once');
        continue;
      }
      logger.error({ err: error, tool }, 'Task failed');
      const reason = error instanceof TaskTimeout ? error.message : 'an internal error';
      return finish('failed', `It did not finish: ${reason}.`, attempt);
    }
  }
}

const agentNode =
  (name: keyof typeof AGENTS) =>
  (state: GraphStateType, config: RunnableConfig): Promise<Partial<GraphStateType>> =>
    runTask(name, state, () => AGENTS[name].run(toContext(state)), config);

function detectLanguageNode(
  state: GraphStateType,
  config: RunnableConfig,
): Partial<GraphStateType> {
  announce(config, 'understanding');
  // "Answer in Hindi", said earlier in this conversation, still holds.
  const remembered = state.conversation.language;
  const detection = detectLanguage(
    state.question,
    remembered ?? state.sessionLocale,
    remembered !== null || state.client.languageChosen === true,
  );
  return {
    detectedLanguage: detection.method === 'default' ? null : detection.locale,
    locale: detection.locale,
    languageOpen: detection.ambiguous,
  };
}

async function planNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const { conversation, client } = state;
  const now = new Date();
  const timezone =
    client.timezone && isTimezone(client.timezone) ? client.timezone : env.chat.timezone;
  const contextSummary = summariseContext(conversation);
  const previous =
    conversation.capabilities.length > 0
      ? {
          capabilities: conversation.capabilities,
          timeframe: conversation.timeframe,
          window: conversation.window,
          zonesShown: conversation.zones.length,
        }
      : null;

  // Settle what earlier turns can settle before asking a model anything.
  let { plan, inherited } = applyFollowUp(
    planWithRules(state.question, now, timezone),
    state.question,
    previous,
    now,
    timezone,
  );
  let modelCalls = 0;
  if (!inherited.includes('topic')) {
    const read: QueryPlan = await planQuery(state.question, {
      now,
      timezone,
      ...(contextSummary ? { contextSummary } : {}),
      allowModel: state.deadlineAt - Date.now() > ANSWER_RESERVE_MS + 10_000,
    });
    modelCalls = read.planner === 'model' ? 1 : 0;
    ({ plan, inherited } = applyFollowUp(read, state.question, previous, now, timezone));
  }

  // "Can I go fishing today?" is answered with where and how as well. The zone
  // is only ever a recommended one, and the place named is where they leave from.
  const trip =
    asksAboutFishingTrip(state.question) ??
    // "And tomorrow?", or the harbour they were asked for, after such a question.
    (inherited.includes('topic') ? conversation.trip : null);
  if (
    trip &&
    plan.capabilities.includes('CHECK_FISHING_CONDITIONS') &&
    !plan.zoneReference &&
    !plan.capabilities.some((entry) => ABOUT_THE_BOAT.has(entry))
  ) {
    plan = {
      ...plan,
      fishingTrip: trip,
      destinationHint: null,
      destinationAssumed: true,
      agents: [
        ...new Set<AgentName>([
          ...plan.agents,
          'weather_agent',
          'gis_risk_agent',
          'pfz_agent',
          'route_agent',
        ]),
      ],
    };
  }

  // "Show me the route" or "a calmer route" after an answer: the same trip.
  const asksRoute = plan.capabilities.some(
    (entry) =>
      entry === 'PLAN_FISHING_ROUTE' || entry === 'COMPARE_ROUTES' || entry === 'EXPLAIN_ROUTE',
  );
  const tripNotNamed = asksRoute && !plan.zoneReference && !plan.destinationHint;
  // "The nearest fishing zone" names the trip itself, unless a route to one is
  // what is on the map and the question is about that route.
  const ownTrip =
    namesFishingZone(state.question) &&
    (plan.capabilities.includes('PLAN_FISHING_ROUTE') ||
      client.route?.destinationType !== 'fishing_zone');
  // The route on the map says which trip "my route" is better than memory does.
  if (tripNotNamed && !ownTrip && client.route) {
    if (client.route.destinationType === 'fishing_zone') {
      plan = { ...plan, agents: [...new Set<AgentName>([...plan.agents, 'pfz_agent'])] };
    }
    inherited = [...inherited, 'destination'];
  } else if (tripNotNamed && !ownTrip) {
    if (conversation.route?.destinationName && !conversation.route.zoneId) {
      plan = { ...plan, destinationHint: conversation.route.destinationName };
      inherited = [...inherited, 'destination'];
    } else if (conversation.zones.length > 0) {
      plan = {
        ...plan,
        zoneReference: { kind: 'selected' },
        agents: [...new Set<AgentName>([...plan.agents, 'pfz_agent'])],
      };
      inherited = [...inherited, 'zone'];
    } else if (
      // "The safest route for a fishing boat" names no destination. A fishing
      // boat goes to a fishing zone, so the recommended one is used, and the
      // answer says that this was assumed.
      !plan.capabilities.includes('RETURN_TO_SHORE') &&
      // "Is the route still fine?" is about a route there has to have been.
      !plan.capabilities.includes('EXPLAIN_ROUTE') &&
      !refersToHome(state.question) &&
      !/\b(back|home|shore|harbou?r|port)\b/i.test(state.question)
    ) {
      plan = {
        ...plan,
        destinationAssumed: true,
        agents: [...new Set<AgentName>([...plan.agents, 'pfz_agent'])],
      };
    }
  }

  return {
    plan,
    inherited,
    modelCalls,
    // The script and word lists left the language open; the model's reading
    // settles it. Never set when the user chose a language.
    ...(state.languageOpen && plan.languageHint && plan.languageHint !== state.locale
      ? { locale: plan.languageHint, detectedLanguage: plan.languageHint }
      : {}),
  };
}

/** Questions about where the boat itself is, never about a place mentioned. */
const ABOUT_THE_BOAT = new Set<string>([
  'RETURN_TO_SHORE',
  'PLAN_FISHING_ROUTE',
  'COMPARE_ROUTES',
  'EXPLAIN_ROUTE',
]);
/** A place this close to the GPS fix is where the user is; the fix is better. */
const SAME_PLACE_KM = 30;

/** The question back, in fixed text, with places that really exist to choose from. */
function askAboutPlace(read: Exclude<PlaceReading, { kind: 'place' }>, locale: string): string {
  const name = quoteExternal(read.name).slice(0, 60);
  const list = read.options.join(', ');
  const text =
    read.kind === 'unknown'
      ? localText(locale, 'askUnknownPlace', { name })
      : localText(locale, 'askWhichPlace', { name });
  return list ? `${text} ${localText(locale, 'placeOptions', { list })}` : text;
}

/**
 * Decides where the answer is for.
 *
 *   1. A place named in the question, unless it is where they want to go or
 *      they are standing there. "Fishing near Kochi tomorrow?" asked in
 *      Mangaluru is about Kochi.
 *      One that is unknown, or too wide to answer for, is asked about.
 *   2. The position sent with the question, saying so when the fix is old.
 *   3. For a later turn, the place the conversation was about. A remembered
 *      GPS fix is used only while fresh: an old one is not where the boat is.
 *
 * With none of these the answer asks, rather than guessing.
 */
async function placeFor(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const { plan, client, conversation } = state;
  const device = state.location;
  const aboutTheBoat =
    plan?.capabilities.some((capability) => ABOUT_THE_BOAT.has(capability)) ?? false;

  // "From Mangalore to Malpe": the trip starts where it says, not at the phone.
  const origin = plan?.originHint ?? null;
  if (origin && plan?.agents.includes('route_agent')) {
    const read = await readPlaceInText(origin, origin).catch(() => null);
    if (read?.kind === 'place') {
      return device && haversineKm(device, read.point) <= SAME_PLACE_KM
        ? { placeSource: client.locationSource === 'manual' ? 'manual' : 'gps' }
        : { location: read.point, assumedPlace: read.label, placeSource: 'named' };
    }
    if (read) {
      return {
        location: null,
        placeSource: 'none',
        clarification: {
          missing: 'location',
          question: askAboutPlace(read, state.locale),
          ...(read.options.length > 0 ? { options: read.options } : {}),
        },
      };
    }
  }

  if (!device || !aboutTheBoat) {
    try {
      const read = await readPlaceInText(state.question, plan?.placeHint ?? null);
      const destination = plan?.destinationHint?.toLowerCase();
      const spoken = read && 'matchedOn' in read ? read.matchedOn : read?.name;
      const isDestination =
        destination !== undefined &&
        read !== null &&
        (destination.includes(spoken?.toLowerCase() ?? '') ||
          (read.kind === 'place' && read.label.toLowerCase().includes(destination)));
      if (read?.kind === 'place' && !isDestination) {
        const alreadyThere = device !== null && haversineKm(device, read.point) <= SAME_PLACE_KM;
        if (!alreadyThere) {
          return { location: read.point, assumedPlace: read.label, placeSource: 'named' };
        }
      } else if (read && read.kind !== 'place' && !isDestination) {
        // "Any warnings in Kerala?" from a boat off Kerala is about the boat.
        const alreadyThere =
          device !== null &&
          read.kind === 'region' &&
          (await findNearestFeature(device))?.properties.state === read.state;
        if (!alreadyThere) {
          // Asking is the only honest answer: the phone's position and the last
          // place talked about are both somewhere else.
          return {
            location: null,
            placeSource: 'none',
            clarification: {
              missing: 'location',
              question: askAboutPlace(read, state.locale),
              ...(read.options.length > 0 ? { options: read.options } : {}),
            },
          };
        }
      }
    } catch (error) {
      logger.debug({ err: error }, 'Could not resolve a place from the question');
    }
  }

  if (device) {
    if (client.locationSource === 'manual') {
      return { placeSource: 'manual' };
    }
    // A follow-up to an answer about a named place stays about that place.
    const remembered = conversation.location;
    const continuing = state.inherited.length > 0 || state.plan?.zoneReference != null;
    if (remembered?.source === 'named' && continuing && !aboutTheBoat) {
      return {
        location: remembered.point,
        assumedPlace: remembered.label,
        placeSource: 'named',
        inherited: ['place'],
      };
    }
    const age = client.locatedAt ? minutesSince(client.locatedAt) : 0;
    let locationNote: string | null = null;
    if (age > POSITION_FRESH_MINUTES && Number.isFinite(age)) {
      locationNote = talk(state.locale, 'posOld', { n: Math.round(age) });
    } else if (client.accuracyM !== undefined && client.accuracyM > 5_000) {
      locationNote = talk(state.locale, 'posRough', { n: Math.round(client.accuracyM / 1000) });
    }
    return { placeSource: 'gps', locationNote };
  }

  const remembered = reusableLocation(conversation);
  if (!remembered) {
    return { placeSource: 'none' };
  }
  const age = Math.round(minutesSince(remembered.at));
  return {
    location: remembered.point,
    assumedPlace: remembered.source === 'gps' ? null : remembered.label,
    placeSource: 'previous',
    inherited: ['place'],
    locationNote: remembered.source === 'gps' ? talk(state.locale, 'posOld', { n: age }) : null,
  };
}

/** On land and further than this from the sea, a phone is not on a boat. */
const INLAND_KM = 2;
/** The coastline is coarse: a boat up a creek may look this far inland. */
const INLAND_AT_SEA_KM = 10;
/** A port this near is the one they mean. Further off, only they can say. */
const OWN_PORT_KM = 50;
/** Harbours offered to choose from, and how far away they may be. */
const HARBOURS_OFFERED = 3;
const HARBOUR_SEARCH_KM = 1_500;

/**
 * Someone asking from home has no sea where they stand. A port close by stands
 * in for them, and the answer names it. From further inland, in Bengaluru say,
 * no harbour is theirs by distance alone: the one they chose earlier in this
 * conversation is used, and otherwise they are asked which one.
 *
 * Never for a place the user named, and never for a way back to shore: that is
 * about where the boat really is.
 */
async function nearestPortFor(
  state: GraphStateType,
  found: Partial<GraphStateType>,
): Promise<Partial<GraphStateType> | null> {
  const point = found.location ?? state.location;
  const measured =
    found.placeSource === 'gps' || (found.placeSource === 'previous' && !found.assumedPlace);
  if (
    !point ||
    !measured ||
    found.clarification ||
    state.plan?.capabilities.includes('RETURN_TO_SHORE')
  ) {
    return null;
  }
  const { onLand, coastKm } = await placeFacts(point);
  if (!onLand || coastKm <= (state.client.mode === 'sea' ? INLAND_AT_SEA_KM : INLAND_KM)) {
    return null;
  }
  const port = await findNearestFeature(point);
  if (!port) return null;
  const [longitude, latitude] = port.geometry.coordinates;
  const km = haversineKm(point, { latitude, longitude });
  if (km <= OWN_PORT_KM) {
    const label = `${port.properties.name}, ${port.properties.state}`;
    return {
      location: { latitude, longitude },
      assumedPlace: label,
      placeSource: 'nearest_port',
      nearestPort: { label, km },
      // How old or rough the fix is makes no difference on land.
      locationNote: null,
    };
  }
  const chosen = state.conversation.location;
  if (chosen && chosen.source !== 'gps' && chosen.label) {
    return {
      location: chosen.point,
      assumedPlace: chosen.label,
      placeSource: 'previous',
      inherited: ['place'],
      locationNote: null,
    };
  }
  const options = await harboursToOffer(point);
  return {
    location: null,
    placeSource: 'none',
    locationNote: null,
    clarification: {
      missing: 'location',
      question: [
        talk(state.locale, 'askHarbour'),
        ...(options.length > 0
          ? [talk(state.locale, 'askHarbourNear', { list: options.join(', ') })]
          : []),
      ].join(' '),
      ...(options.length > 0 ? { options } : {}),
    },
  };
}

/** Real harbours nearby, by names that are understood when sent back. */
async function harboursToOffer(point: GeoPoint): Promise<string[]> {
  const found = await findFeaturesNearby({
    origin: point,
    radiusKm: HARBOUR_SEARCH_KM,
    limit: HARBOURS_OFFERED * 3,
  });
  const names: string[] = [];
  for (const { properties } of found) {
    const read = await readPlaceInText(properties.name, properties.name).catch(() => null);
    if (read?.kind === 'place' && !names.includes(properties.name)) names.push(properties.name);
    if (names.length === HARBOURS_OFFERED) break;
  }
  return names;
}

async function resolveLocationNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const found = await placeFor(state);
  try {
    const port = await nearestPortFor(state, found);
    return port ? { ...found, ...port } : found;
  } catch (error) {
    logger.warn({ err: error }, 'Could not tell whether the user is inland');
    return found;
  }
}

/**
 * Fixes the execution plan, or the one question to ask instead.
 *
 * Asking happens here, before any agent runs: without a position or a zone to
 * talk about, retrieving data would only delay the question.
 */
function planTasksNode(state: GraphStateType): Partial<GraphStateType> {
  const plan = state.plan ?? planWithRules(state.question);
  if (state.clarification) {
    return {};
  }
  if (!state.location) {
    return {
      clarification: { missing: 'location', question: localText(state.locale, 'askLocation') },
    };
  }

  const reference = plan.zoneReference;
  // "Another zone" with nothing shown yet is just a request for zones.
  const pointsAtZone =
    (reference !== null && reference.kind !== 'another') ||
    plan.capabilities.includes('EXPLAIN_PREVIOUS_RESULT');
  if (state.conversation.zones.length === 0 && pointsAtZone) {
    return { clarification: { missing: 'zone', question: localText(state.locale, 'askZone') } };
  }

  const shownZone = resolveZoneReference(
    reference,
    state.conversation,
    state.client.selectedPfzId ?? null,
  );
  return {
    shownZone,
    tasks: buildExecutionPlan({
      plan,
      location: state.location,
      window: windowFor(plan),
      locale: state.locale,
      zoneId: shownZone?.id ?? null,
    }),
  };
}

/** Join point: carries state forward so the dependent stages have everything. */
function joinNode(): Partial<GraphStateType> {
  return {};
}

function zoneComparisonNode(
  state: GraphStateType,
  config: RunnableConfig,
): Promise<Partial<GraphStateType>> {
  return runTask(
    'zone_comparison',
    state,
    async () => {
      const window = windowFor(state.plan ?? planWithRules(state.question));
      const zones = state.findings.pfz ?? [];
      const compared = await attachZoneConditions(zones, window);
      return {
        findings: { pfz: compared.advisories },
        evidence: [],
        sources: compared.sources,
        status: compared.checked === zones.length ? 'ok' : 'degraded',
        summary: `Read conditions at ${compared.checked} of ${zones.length} fishing zone(s) for ${window.label}.`,
      };
    },
    config,
  );
}

/**
 * Brings the parallel findings together: numbers the zones from distance,
 * advisory date, boundary checks and the conditions at each one.
 */
async function correlateNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const zones = state.findings.pfz ?? [];
  if (zones.length === 0) {
    return {};
  }
  const harbours = await listFeatures({ limit: 500 }).catch(() => []);
  return {
    findings: {
      zoneRanking: rankZones(zones, state.location, harbours).map((zone) => ({
        id: zone.advisory.id,
        rank: zone.rank,
        recommended: zone.recommended,
        nearest: zone.nearest,
        lowerWaves: zone.lowerWaves,
        check: zone.check,
      })),
    },
  };
}

async function validateSafetyNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const startedAt = Date.now();
  const { route } = state.findings;
  let routeCrossings: string[] | null = null;
  if (route) {
    try {
      routeCrossings = await withinTime(
        restrictedAreasCrossed(route.path, { prohibitedOnly: true }),
        5_000,
      );
    } catch (error) {
      logger.warn({ err: error }, 'Could not re-check the route against restricted areas');
    }
  }
  const safety = validateSafety({
    plan: state.plan ?? planWithRules(state.question),
    findings: state.findings,
    sources: state.sources,
    ran: new Set(
      state.trace.filter((entry) => entry.status !== 'skipped').map((entry) => entry.agent),
    ),
    locationNote: state.locationNote,
    routeCrossings,
  });

  return {
    safety,
    // `undefined` overwrites the key: a withheld route must not reach the
    // writer, the map or the report.
    ...(safety.routeWithheld
      ? {
          findings: {
            route: undefined,
            alternativeRoute: undefined,
            routeAssessment: undefined,
          } as AgentFindings,
        }
      : {}),
    taskResults: {
      safety_validation: {
        id: 'safety_validation',
        status: 'ok',
        attempts: 1,
        durationMs: Date.now() - startedAt,
        note: `${safety.issues.length} issue(s); official warnings: ${safety.officialWarnings}.`,
      },
    },
  };
}

async function respondNode(
  state: GraphStateType,
  config: RunnableConfig,
): Promise<Partial<GraphStateType>> {
  const startedAt = Date.now();
  if (state.clarification) {
    return { answer: state.clarification.question };
  }
  announce(config, 'answer');

  const context = toContext(state);
  const remaining = state.deadlineAt - Date.now();
  // Whether a model is worth asking at all is `composeAnswer`'s to decide.
  const allowModel = remaining > 4_000;
  const timeoutMs = Math.max(1_000, remaining - 2_000);
  const composed = await withinTime(
    composeAnswer(context, state.findings, { allowModel, timeoutMs }),
    Math.max(2_000, timeoutMs + 500),
  ).catch((error: unknown) => {
    if (!(error instanceof TaskTimeout)) {
      throw error;
    }
    return composeAnswer(context, state.findings, { allowModel: false });
  });

  const durationMs = Date.now() - startedAt;
  const status = composed.fallbackReason ? 'degraded' : 'ok';
  let summary = 'Used the fixed sentences; this question needed no model.';
  if (composed.usedModel) {
    summary = `Rendered the answer with ${composed.provider ?? 'the language model'} (${composed.model ?? 'unknown model'}) in ${state.locale}.`;
  } else if (composed.fallbackReason) {
    summary = `Used the deterministic writer; the model was not used (${composed.fallbackReason}).`;
  } else if (!isLlmEnabled()) {
    summary = 'Used the deterministic writer; no language model is configured.';
  }

  return {
    answer: composed.text,
    usedModel: composed.usedModel,
    llmProvider: composed.provider ?? null,
    llmModel: composed.model ?? null,
    fallbackReason: composed.fallbackReason ?? null,
    brief: composed.brief ?? null,
    partlyEnglish: composed.partlyEnglish ?? false,
    modelCalls: composed.modelCalls,
    trace: [{ agent: 'response_agent', status, durationMs, summary }],
    taskResults: {
      response_agent: {
        id: 'response_agent',
        status,
        attempts: Math.max(1, composed.modelCalls),
        durationMs,
        note: summary,
      },
    },
  };
}

const isPlanned = (state: GraphStateType, tool: ToolName): boolean =>
  state.tasks.some((task) => task.tool === tool);

function afterPlan(
  state: GraphStateType,
): Array<(typeof FIRST_STEP)[number] | 'gather' | 'respond'> {
  if (state.clarification) {
    return ['respond'];
  }
  const selected = FIRST_STEP.filter((name) => isPlanned(state, name));
  return selected.length > 0 ? selected : ['gather'];
}

function afterGather(state: GraphStateType): Array<(typeof SECOND_STEP)[number] | 'correlate'> {
  const selected = SECOND_STEP.filter((name) => isPlanned(state, name));
  return selected.length > 0 ? selected : ['correlate'];
}

export function buildGraph() {
  const graph = new StateGraph(GraphState)
    .addNode('detect_language', detectLanguageNode)
    // Named `plan_query`, not `plan`: LangGraph forbids a node name that
    // collides with a state channel, and `plan` is a channel.
    .addNode('plan_query', planNode)
    .addNode('resolve_location', resolveLocationNode)
    .addNode('plan_tasks', planTasksNode)
    .addNode('weather_agent', agentNode('weather_agent'))
    .addNode('pfz_agent', agentNode('pfz_agent'))
    .addNode('ocean_data_agent', agentNode('ocean_data_agent'))
    .addNode('gather', joinNode)
    .addNode('community_agent', agentNode('community_agent'))
    .addNode('gis_risk_agent', agentNode('gis_risk_agent'))
    .addNode('zone_comparison', zoneComparisonNode)
    .addNode('correlate', correlateNode)
    .addNode('route_agent', agentNode('route_agent'))
    .addNode('validate_safety', validateSafetyNode)
    .addNode('respond', respondNode);

  graph.addEdge(START, 'detect_language');
  graph.addEdge('detect_language', 'plan_query');
  graph.addEdge('plan_query', 'resolve_location');
  graph.addEdge('resolve_location', 'plan_tasks');

  graph.addConditionalEdges('plan_tasks', afterPlan, [...FIRST_STEP, 'gather', 'respond']);
  for (const name of FIRST_STEP) {
    graph.addEdge(name, 'gather');
  }
  graph.addConditionalEdges('gather', afterGather, [...SECOND_STEP, 'correlate']);
  for (const name of SECOND_STEP) {
    graph.addEdge(name, 'correlate');
  }
  graph.addConditionalEdges(
    'correlate',
    (state: GraphStateType) =>
      isPlanned(state, 'route_agent') ? 'route_agent' : 'validate_safety',
    ['route_agent', 'validate_safety'],
  );
  graph.addEdge('route_agent', 'validate_safety');
  // Every answer built from data passes the safety layer; only a clarifying
  // question, which states nothing, goes around it.
  graph.addEdge('validate_safety', 'respond');
  graph.addEdge('respond', END);

  return graph.compile();
}

/** Compiled once: building the graph on every request is pure overhead. */
let compiled: ReturnType<typeof buildGraph> | null = null;

export function getGraph(): ReturnType<typeof buildGraph> {
  compiled ??= buildGraph();
  return compiled;
}
