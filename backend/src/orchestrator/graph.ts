import { bearsOnTrip } from '@saagardrishti/shared';
import type {
  AgentFindings,
  AgentName,
  AgentTrace,
  Clarification,
  Capability,
  CoastalFeature,
  Evidence,
  GeoPoint,
  ProgressStep,
  SeaReading,
  SourceRef,
  ToolName,
  TurnFinding,
} from '@saagardrishti/shared';
import type { RunnableConfig } from '@langchain/core/runnables';
import { END, START, StateGraph } from '@langchain/langgraph';

import { blockedBy, buildExecutionPlan, type TaskResult } from './executionPlan';
import { GraphState, type GraphStateType } from './state';
import { communityAgent, comparablePfz } from '../agents/communityAgent';
import { calmButForBulletin } from '../agents/conversation';
import { gisRiskAgent } from '../agents/gisRiskAgent';
import { oceanDataAgent } from '../agents/oceanDataAgent';
import { pfzAgent } from '../agents/pfzAgent';
import { composeAnswer } from '../agents/responseAgent';
import { routeAgent } from '../agents/routeAgent';
import { istDay, windowFor, type Agent, type AgentContext } from '../agents/types';
import { weatherAgent } from '../agents/weatherAgent';
import { env } from '../config/env';
import {
  CAPABILITY_AGENTS,
  asksAboutFishingTrip,
  asksEffectOn,
  asksOtherSea,
  namesFishingZone,
  refersToHome,
  seaBasinIn,
  talksOfFishingOrGoing,
} from '../llm/capabilities';
import { isLlmEnabled } from '../llm/client';
import { detectLanguage } from '../llm/language';
import { quoteExternal } from '../llm/grounding';
import { localText } from '../llm/localText';
import { talk } from '../llm/talkText';
import {
  applyFollowUp,
  atTheTimeTalkedOf,
  planQuery,
  planWithRules,
  type QueryPlan,
} from '../llm/planner';
import { isTimezone } from '../llm/timeExpressions';
import {
  departureNamed,
  refersToHere,
  refersToThere,
  saysFromNative,
  saysMyPosition,
  saysWhereTheyAre,
} from '../llm/vocabulary';
import {
  forDeparture,
  hasMoved,
  keepsZoneNumbers,
  minutesSince,
  POSITION_FRESH_MINUTES,
  resolveZoneReference,
  reusableLocation,
  SAME_HARBOUR_KM,
  SAME_PLACE_KM,
  sameDeparture,
  summariseContext,
  matchShownZone,
} from '../services/conversationContext';
import { findFeaturesNearby, findNearestFeature } from '../services/geoService';
import { validateSafety } from '../services/safetyValidation';
import { tripFrom } from '../services/tripAssessment';
import {
  placeById,
  readInlandTown,
  readPlaceInText,
  type PlaceReading,
} from '../services/placeService';
import { attachZoneActivity, attachZoneConditions, numberZones } from '../services/zoneComparison';
import { placeFacts } from '../services/routeNetwork';
import { restrictedAreasCrossed } from '../services/zoneService';
import { haversineKm, roundTo } from '../utils/geo';
import { logger } from '../utils/logger';
import { stage } from '../utils/turnTiming';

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
export type ReadingListener = (reading: SeaReading) => void;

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

/** Sends on the forecast as soon as it is read. Figures only, no judgement. */
function sendReading(config: RunnableConfig, findings: AgentFindings | undefined): void {
  const listener = config.configurable?.onReading as ReadingListener | undefined;
  const maxWaveM = findings?.marine?.summary.maxWaveHeightM ?? null;
  const maxWindKmh = findings?.weather?.summary.maxWindSpeedKmh ?? null;
  if (!listener || (maxWaveM === null && maxWindKmh === null)) return;
  try {
    listener({ maxWaveM, maxWindKmh });
  } catch (error) {
    logger.debug({ err: error }, 'A reading could not be delivered');
  }
}

export type FoundListener = (found: TurnFinding) => void;

/** Sends on a fact that is settled, while the rest is still being read. */
function tell(config: RunnableConfig, found: TurnFinding): void {
  const listener = config.configurable?.onFound as FoundListener | undefined;
  try {
    listener?.(found);
  } catch (error) {
    logger.debug({ err: error }, 'A finding could not be delivered');
  }
}

/** What the answer will plan or judge, so that an older trip on screen can make way. */
const PLANS_A_TRIP: ReadonlySet<Capability> = new Set<Capability>([
  'CHECK_FISHING_CONDITIONS',
  'FIND_PFZ',
  'COMPARE_PFZ',
  'FIND_LESS_CROWDED_PFZ',
  'PLAN_FISHING_ROUTE',
  'COMPARE_ROUTES',
]);

async function locateNode(
  state: GraphStateType,
  config: RunnableConfig,
): Promise<Partial<GraphStateType>> {
  if (await isSeaWide(state)) {
    // The phone's position and the harbour picked stay where they are, in the
    // client and in the conversation: this answer is only not about them.
    return {
      location: null,
      placeSource: 'none',
      assumedPlace: null,
      locationNote: null,
      seaWide: true,
    };
  }
  const found = letGoOfOtherTrips(state, await stage('location', () => resolveLocationNode(state)));
  const { plan, location, assumedPlace, clarification } = { ...state, ...found };
  if (plan && !clarification) {
    const asked = plan.capabilities;
    tell(config, {
      kind: 'place',
      label: assumedPlace ?? state.client.harbourName ?? null,
      point: location && {
        latitude: roundTo(location.latitude, 2),
        longitude: roundTo(location.longitude, 2),
      },
      from: windowFor(plan).fromIso,
      trip: asked.includes('RETURN_TO_SHORE')
        ? 'return'
        : asked.some((capability) => PLANS_A_TRIP.has(capability))
          ? 'outbound'
          : null,
    });
  }
  return found;
}

function tellFindings(
  config: RunnableConfig,
  name: ToolName,
  { pfz = [], pfzAvailability, alerts = [], alertFeed, bulletinsRead }: AgentFindings,
): void {
  if (name === 'pfz_agent' && pfzAvailability) {
    const { state, usable } = pfzAvailability;
    tell(config, {
      kind: 'zones',
      // Part of the list unread and nothing found is not "none".
      count:
        state === 'unavailable' || (state === 'partial' && usable === 0)
          ? null
          : // As many as the answer will show, or "5 found" would turn into three.
            Math.min(usable, pfz.length),
      // Sorted by the agent: current ones first, nearest first.
      nearestKm: usable > 0 ? (pfz[0]?.distanceKm ?? null) : null,
    });
  } else if (name === 'gis_risk_agent') {
    tell(config, {
      kind: 'warnings',
      count: alerts.filter(bearsOnTrip).length,
      complete: alertFeed?.status === 'checked' && bulletinsRead === true,
    });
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
    zoneElsewhere: state.zoneElsewhere,
    zonesReachKm: Math.max(
      0,
      ...(state.conversation?.zones ?? []).map(({ point }) =>
        state.location ? haversineKm(state.location, point) : 0,
      ),
    ),
    locationNote: state.locationNote,
    nearestPort: state.nearestPort,
    departure: state.departure,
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

  if (config?.signal?.aborted) {
    return finish('skipped', 'Not run: the question was cancelled.', 0);
  }

  announce(config, PROGRESS[tool]);
  const limit = Math.min(task?.timeoutMs ?? 30_000, remaining);
  for (let attempt = 1; ; attempt += 1) {
    const attemptStarted = Date.now();
    try {
      const output = await stage(tool, () =>
        withinTime(work(), Math.max(1, limit - (attemptStarted - startedAt))),
      );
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
  async (state: GraphStateType, config: RunnableConfig): Promise<Partial<GraphStateType>> => {
    const done = await runTask(name, state, () => AGENTS[name].run(toContext(state)), config);
    if (name === 'weather_agent') sendReading(config, done.findings);
    tellFindings(config, name, {
      ...done.findings,
      ...(state.findings.bulletinsRead === undefined
        ? {}
        : { bulletinsRead: state.findings.bulletinsRead }),
    });
    return done;
  };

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
    remembered !== null || (state.client.languageChosen === true && 'menu'),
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
          zonesWithinKm: conversation.zonesWithinKm,
          answered: conversation.answered,
          aspect: conversation.aspect,
          options: conversation.options,
          atHour: conversation.atHour,
          limit: conversation.limit,
          hoursOut: conversation.hoursOut,
        }
      : null;

  // "Leave from Malpe instead." asks the last question again from there, or
  // whether they can go. The words themselves name no topic.
  const newHarbour = departureNamed(state.question);
  const question =
    newHarbour === null
      ? state.question
      : previous?.capabilities.some((entry) => PLANS_A_TRIP.has(entry))
        ? `What about ${newHarbour}?`
        : `Can I go fishing near ${newHarbour}?`;

  // Settle what earlier turns can settle before asking a model anything.
  let { plan, inherited } = applyFollowUp(
    planWithRules(question, now, timezone),
    question,
    previous,
    now,
    timezone,
  );
  // Another harbour, and still the day that was being talked about.
  if (newHarbour !== null && !inherited.includes('time')) {
    const same = `What about ${newHarbour}?`;
    const kept = applyFollowUp(planWithRules(same, now, timezone), same, previous, now, timezone);
    if (kept.inherited.includes('time')) {
      plan = { ...plan, timeframe: kept.plan.timeframe, window: kept.plan.window };
      inherited = [...inherited, 'time'];
    }
  }
  let modelCalls = 0;
  if (!inherited.includes('topic') && newHarbour === null) {
    const read: QueryPlan = await planQuery(state.question, {
      now,
      timezone,
      ...(contextSummary ? { contextSummary } : {}),
      allowModel: state.deadlineAt - Date.now() > ANSWER_RESERVE_MS + 10_000,
    });
    modelCalls = read.planner === 'model' ? 1 : 0;
    ({ plan, inherited } = applyFollowUp(read, state.question, previous, now, timezone));
  }

  if (!inherited.includes('time') && newHarbour === null) {
    const kept = atTheTimeTalkedOf(plan, previous, now);
    // Places that cannot be read may hide one, so nothing is carried over then.
    const place = kept && (await readPlaceInText(question).catch(() => undefined));
    if (kept && place === null) {
      plan = kept;
      inherited = [...inherited, 'time'];
    }
  }

  plan = withSea(plan, state.question, conversation, inherited);

  // "Can I go fishing today?" is answered with where as well, and the place named
  // is where they leave from. The way there is not worked out for it: the sea and
  // the warnings decide, they come seconds sooner without it, and the map checks
  // the way to the zone right after the answer.
  const trip =
    asksAboutFishingTrip(question) ??
    // "And tomorrow?", or the harbour they were asked for, after such a question.
    (inherited.includes('topic') ? conversation.trip : null);
  const about = plan.capabilities.filter((entry) => ABOUT_THE_BOAT.has(entry));
  // "Can I go today? Show me the closest zone and the route": still first of all
  // whether to go, with the way there worked out because it was asked for.
  const withRoute =
    about.length === 1 && about[0] === 'PLAN_FISHING_ROUTE' && !plan.destinationHint;
  if (
    trip &&
    plan.capabilities.includes('CHECK_FISHING_CONDITIONS') &&
    !plan.zoneReference &&
    (about.length === 0 || withRoute)
  ) {
    plan = {
      ...plan,
      fishingTrip: trip,
      destinationHint: null,
      destinationAssumed: true,
      agents: [
        ...new Set<AgentName>([...plan.agents, 'weather_agent', 'gis_risk_agent', 'pfz_agent']),
      ],
    };
  }

  // "Why can't I go?" is the same judgement made again from what is read now: the
  // reasons of the last answer may no longer hold.
  if (plan.capabilities.includes('EXPLAIN_DECISION')) {
    plan = { ...plan, fishingTrip: conversation.trip ?? 'go' };
  }

  // "Show me the route" or "a calmer route" after an answer: the same trip.
  const asksRoute = plan.capabilities.some(
    (entry) =>
      entry === 'PLAN_FISHING_ROUTE' ||
      entry === 'COMPARE_ROUTES' ||
      entry === 'EXPLAIN_ROUTE' ||
      entry === 'TRAVEL_TIME',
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
      // "How far is it?" is asked of the zone that is open. It once got the way to the
      // recommended one, because only that a route was open had been looked at. Another
      // or a calmer way is about the route itself.
      const open = client.selectedPfzId ?? conversation.selectedZoneId;
      const ofTheRoute = plan.capabilities.some(
        (entry) => entry === 'EXPLAIN_ROUTE' || entry === 'COMPARE_ROUTES',
      );
      const shown = !ofTheRoute && conversation.zones.some(({ id }) => id === open);
      plan = {
        ...plan,
        agents: [...new Set<AgentName>([...plan.agents, 'pfz_agent'])],
        ...(shown ? { zoneReference: { kind: 'selected' } } : {}),
      };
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
    } else if (!/\b(back|home|shore|harbou?r|port)\b/i.test(state.question)) {
      plan = toSomeZone(plan, state.question);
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

/**
 * Which sea a question is about, from its own words or the turn before:
 * "what about the other sea?" turns to the sea not talked about last, and a
 * bare "and tomorrow?" after a whole-sea answer stays with that sea. With no
 * sea talked about before, "the other sea" is asked back, never guessed.
 */
function withSea(
  plan: QueryPlan,
  question: string,
  conversation: GraphStateType['conversation'],
  inherited: readonly string[],
): QueryPlan {
  const cyclone = (next: QueryPlan): QueryPlan =>
    next.capabilities.includes('CHECK_CYCLONE')
      ? next
      : {
          ...next,
          intent: 'weather',
          capabilities: ['CHECK_CYCLONE'],
          agents: [...CAPABILITY_AGENTS.CHECK_CYCLONE],
        };
  if (asksOtherSea(question)) {
    const last = conversation.sea;
    if (!last) return cyclone({ ...plan, seaBasin: null, seaUnclear: true });
    const other =
      last === 'both' ? 'both' : last === 'bay_of_bengal' ? 'arabian_sea' : 'bay_of_bengal';
    return cyclone({ ...plan, seaBasin: other });
  }
  // After a sea answer, "how will that affect Mangaluru?" asks about that sea's
  // storms for the place named: a cyclone question, never "explain my alert".
  // The place's own wind and waves are read too: they are what is known there.
  if (conversation.sea && asksEffectOn(question) && !plan.fishingTrip) {
    return {
      ...plan,
      intent: 'weather',
      capabilities: ['CHECK_CYCLONE', 'CHECK_WEATHER'],
      agents: [...CAPABILITY_AGENTS.CHECK_CYCLONE],
      seaBasin: plan.seaBasin ?? conversation.sea,
    };
  }
  if (plan.seaBasin) return plan;
  // "And the Arabian Sea?" after a cyclone question: the sea is in the words.
  const named = seaBasinIn(question);
  if (named && plan.capabilities.includes('CHECK_CYCLONE')) return { ...plan, seaBasin: named };
  // "What is happening in the Bay of Bengal?": a sea can only be answered for
  // from its storms and IMD's outlook, so that is what is asked.
  if (named && plan.capabilities.every((capability) => SEA_ONLY_ASKS.has(capability))) {
    return {
      ...plan,
      intent: 'weather',
      capabilities: [
        'CHECK_CYCLONE',
        ...plan.capabilities.filter((c) => c !== 'GENERAL_MARINE_QUERY'),
      ],
      agents: [...CAPABILITY_AGENTS.CHECK_CYCLONE],
      seaBasin: named,
    };
  }
  if (conversation.seaWide && conversation.sea && inherited.includes('topic')) {
    return { ...plan, seaBasin: conversation.sea };
  }
  return plan;
}

/** A question naming a sea and asking only these is about the sea's weather systems. */
const SEA_ONLY_ASKS = new Set<string>(['GENERAL_MARINE_QUERY', 'CHECK_WEATHER', 'CHECK_WAVES']);

/** What a question about a whole sea may also ask, and still need no harbour. */
const SEA_WIDE_ASKS = new Set<string>([
  'CHECK_CYCLONE',
  'CHECK_OFFICIAL_WARNINGS',
  'CHECK_WEATHER',
  'CHECK_WAVES',
  'CHECK_LIGHTNING',
  'GENERAL_MARINE_QUERY',
]);
/** "My harbour", "our village", "near me": the user's own place, not the sea. */
const OWN_PLACE =
  /\b(my|our)\s+(own\s+)?(harbou?r|port|village|coast|place|boat|area|town|jetty)\b|\bnear me\b|\bwhere i am\b/;

/**
 * Whether the answer is for the sea as a whole: a sea was named or carried,
 * nothing else in the question needs a place (a trip, a route, zones, boats),
 * no harbour or coastal town is named, and the user does not mean their own
 * place. Decided before any harbour is asked for or any position is used.
 */
async function isSeaWide(state: GraphStateType): Promise<boolean> {
  const { plan, question } = state;
  // "The other sea" with none before: asked back, and no harbour asked for first.
  if (plan?.seaUnclear) return true;
  if (!plan?.seaBasin || plan.fishingTrip) return false;
  // "Which sea has a cyclone risk?": "risk" reads as conditions, but no trip is asked about.
  const roughOnly = (capability: string): boolean =>
    capability === 'CHECK_FISHING_CONDITIONS' && !talksOfFishingOrGoing(question);
  if (
    plan.capabilities.some((capability) => !SEA_WIDE_ASKS.has(capability) && !roughOnly(capability))
  ) {
    return false;
  }
  if (refersToHere(question) || OWN_PLACE.test(question.toLowerCase())) return false;
  const read = await readPlaceInText(question, plan.placeHint ?? null).catch(() => null);
  return read === null;
}

/**
 * "The safest route for a fishing boat" names no destination. A fishing boat
 * goes to a fishing zone, so the recommended one is used, and the answer says
 * that this was assumed.
 */
function toSomeZone(plan: QueryPlan, question: string): QueryPlan {
  return plan.capabilities.includes('RETURN_TO_SHORE') ||
    // "Is the route still fine?" is about a route there has to have been.
    plan.capabilities.includes('EXPLAIN_ROUTE') ||
    refersToHome(question)
    ? plan
    : {
        ...plan,
        destinationAssumed: true,
        agents: [...new Set<AgentName>([...plan.agents, 'pfz_agent'])],
      };
}

/**
 * Takes back what belongs to a trip from another place. Which zone was shown,
 * opened or routed to is remembered before the place of this question is
 * known; a zone off Mangaluru is no destination for a boat leaving Chennai,
 * however the question is worded. What was said stays in the conversation.
 */
function letGoOfOtherTrips(
  state: GraphStateType,
  found: Partial<GraphStateType>,
): Partial<GraphStateType> {
  const { client, conversation, inherited, question } = state;
  const plan = state.plan;
  const location = found.location === undefined ? state.location : found.location;
  if (!plan || !location || found.clarification) return found;

  const now = { point: location, moving: found.placeSource === 'gps' };
  const kept = forDeparture(conversation, now);
  const { route, ...withoutRoute } = client;
  const otherRoute =
    route !== undefined &&
    !sameDeparture(
      route.origin ? { point: route.origin, moving: client.locationSource === 'gps' } : null,
      now,
      [route.destination],
    );
  if (kept === conversation && !otherRoute) return found;

  const letGo: string[] = [];
  let next = plan;
  const lostZone = kept.zones.length === 0 && conversation.zones.length > 0;
  let zoneElsewhere = false;
  if (lostZone && plan.zoneReference) {
    if (inherited.includes('zone')) letGo.push('zone');
    // "Another zone" is answered by the ones off this place.
    else zoneElsewhere = plan.zoneReference.kind !== 'another';
    next = { ...next, zoneReference: null };
  }
  // It came from the route on the phone if there was one, else from memory.
  const lostRoute = route ? otherRoute : kept.route !== conversation.route;
  if (inherited.includes('destination') && lostRoute) {
    letGo.push('destination');
    next = { ...next, destinationHint: null };
  }
  const routeAsked = plan.agents.includes('route_agent');
  if (routeAsked && !next.destinationHint && (letGo.length > 0 || zoneElsewhere)) {
    next = toSomeZone(next, question);
  }
  return {
    ...found,
    plan: next,
    conversation: kept,
    ...(otherRoute ? { client: withoutRoute } : {}),
    letGo,
    zoneElsewhere,
  };
}

/** Questions about where the boat itself is, never about a place mentioned. */
const ABOUT_THE_BOAT = new Set<string>([
  'RETURN_TO_SHORE',
  'PLAN_FISHING_ROUTE',
  'COMPARE_ROUTES',
  'EXPLAIN_ROUTE',
  'TRAVEL_TIME',
]);
/** Trips that start where the question says: "from Malpe". */
const STARTS_WHERE_SAID = new Set<string>(['PLAN_FISHING_ROUTE', 'COMPARE_ROUTES', 'TRAVEL_TIME']);
/** "from Mangalore Port", as opposed to "near Mangalore". */
function saysFrom(question: string, spoken: string): boolean {
  const text = question.toLowerCase();
  const at = text.indexOf(spoken.toLowerCase());
  return at > 0 && /\bfrom\s+(the\s+|new\s+)?$/.test(text.slice(0, at));
}

/**
 * Whether the place named is the user's own, so that the position sent with the
 * question says it better: the harbour they picked, by its own name, or a place
 * they say they are at while the phone is there too. A place that is only near
 * the phone is not: "how far is the border from Dhanushkodi?", asked 11 km out,
 * was once answered from the boat, in every language that does not say "from"
 * the way English does.
 */
function isTheirOwn(
  { client, question }: GraphStateType,
  device: GeoPoint,
  named: { point: GeoPoint; label: string },
): boolean {
  const km = haversineKm(device, named.point);
  if (client.locationSource !== 'manual') return km <= SAME_PLACE_KM && saysWhereTheyAre(question);
  // "Chennai" is Chennai Port to somebody who picked it. Kasimedu, 3 km on, is not.
  const town = named.label.split(/[,(]/)[0]?.trim().toLowerCase();
  const samePick = Boolean(town && client.harbourName?.toLowerCase().includes(town));
  return km <= (samePick ? SAME_PLACE_KM : SAME_HARBOUR_KM);
}

/**
 * Whether the place named earlier is still what is being talked about. It is,
 * until another is named, the user means their own place, or they have moved or
 * picked another harbour: the screen says which place is being looked at and
 * which harbour they leave from. A boat at sea asking something new is asking
 * about itself.
 */
async function stillAbout(
  state: GraphStateType,
  remembered: NonNullable<GraphStateType['conversation']['location']>,
  device: GeoPoint,
): Promise<boolean> {
  const { client, plan, question } = state;
  const asked = plan?.capabilities ?? [];
  if (hasMoved(remembered, device, client) || refersToHere(question)) return false;
  if (asked.includes('RETURN_TO_SHORE') || asked.includes('EXPLAIN_ALERT')) return false;
  const continuing =
    refersToThere(question) || state.inherited.length > 0 || plan?.zoneReference != null;
  const atSea =
    client.mode === 'sea' ||
    (client.locationSource !== 'manual' &&
      !continuing &&
      !(await placeFacts(device).then(
        ({ onLand }) => onLand,
        () => true,
      )));
  if (asked.some((capability) => ABOUT_THE_BOAT.has(capability))) {
    // "Show me the route", after the zones off that place were listed. A route
    // already on the map starts where it starts.
    return !atSea && client.route === undefined;
  }
  return continuing || !atSea;
}

/** The question back, in fixed text, with places that really exist to choose from. */
function askAboutPlace(read: Exclude<PlaceReading, { kind: 'place' }>, locale: string): string {
  const name = quoteExternal(read.name).slice(0, 60);
  // "Kota, Rajasthan; Kota, Udupi, Karnataka": the names have commas of their own.
  const list = read.options.join(read.options.some((option) => option.includes(',')) ? '; ' : ', ');
  if (read.kind === 'inland') {
    return `${localText(locale, 'inlandPlace', { name })} ${talk(locale, 'askHarbour')}`;
  }
  if (read.kind === 'unknown' && read.options.length > 0) {
    // "Malpe or Malpi": read out as well as shown, so in the words of the language.
    const either = new Intl.ListFormat(locale, { type: 'disjunction' }).format(read.options);
    return localText(locale, 'askDidYouMean', { name, list: either });
  }
  const text = localText(
    locale,
    read.kind === 'unknown'
      ? 'askUnknownPlace'
      : read.kind === 'ambiguous'
        ? 'askWhichOne'
        : 'askWhichPlace',
    { name },
  );
  return list ? `${text} ${localText(locale, 'placeOptions', { list })}` : text;
}

/**
 * Decides where the answer is for.
 *
 *   1. A place named in the question, however near the phone is to it, unless
 *      it is where they want to go or their own (`isTheirOwn`). "Fishing near
 *      Kochi tomorrow?" asked in Mangaluru is about Kochi.
 *      One that is unknown, or too wide to answer for, is asked about.
 *   2. The position sent with the question, saying so when the fix is old.
 *
 * Between the two: a place named earlier stays the one talked about until
 * another is named or the user goes back to their own (`stillAbout`). It never
 * changes the position or the harbour the phone sent.
 *
 *   3. With no position, the place the conversation was about. A remembered
 *      GPS fix is used only while fresh: an old one is not where the boat is.
 *
 * With none of these the answer asks, rather than guessing.
 */
async function placeFor(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const { plan, client, conversation } = state;
  const device = state.location;
  const aboutTheBoat =
    plan?.capabilities.some((capability) => ABOUT_THE_BOAT.has(capability)) ?? false;

  // Tapped in the search list: that one, of all the places with the name.
  const tapped = client.placeId ? placeById(client.placeId) : null;
  if (tapped) return { location: tapped.point, assumedPlace: tapped.label, placeSource: 'named' };

  // The reply to "which harbour?" is where the first question is about.
  if (state.replyPlace) {
    const read = await readPlaceInText(state.replyPlace, state.replyPlace).catch(() => null);
    if (read?.kind === 'place') {
      return { location: read.point, assumedPlace: read.label, placeSource: 'named' };
    }
    if (read?.kind === 'inland') return harboursOf(state, read);
    return {
      location: null,
      placeSource: 'none',
      clarification: {
        missing: 'location',
        question: read ? askAboutPlace(read, state.locale) : talk(state.locale, 'stillNeedPlace'),
        ...(read && read.options.length > 0 ? { options: read.options } : {}),
      },
    };
  }

  const newHarbour = departureNamed(state.question);
  if (newHarbour !== null) {
    const changed = await leaveFromNow(state, newHarbour).catch((error: unknown) => {
      logger.debug({ err: error }, 'Could not look up the harbour to leave from');
      return null;
    });
    if (changed) return changed;
  }

  // "From Mangalore to Malpe": the trip starts where it says, not at the phone.
  const origin = plan?.originHint ?? null;
  if (origin && plan?.agents.includes('route_agent')) {
    const read = await readPlaceInText(origin, origin).catch(() => null);
    if (read?.kind === 'place') {
      return device && isTheirOwn(state, device, read)
        ? { placeSource: client.locationSource === 'manual' ? 'manual' : 'gps' }
        : { location: read.point, assumedPlace: read.label, placeSource: 'named' };
    }
    if (read?.kind === 'inland') return harboursOf(state, read);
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

  // "The nearest harbour to Kolkata": measured from the town, not from the boat.
  if (asksForHarbour(state)) {
    const named = await readPlaceInText(state.question, plan?.placeHint ?? null).catch(() => null);
    const read = named?.kind === 'region' ? readInlandTown(state.question) : named;
    if (read?.kind === 'inland') return harboursOf(state, read, true);
  }

  // "Show me a route from Kochi" starts at Kochi. Any other place in a question
  // about the boat's own way is where it is going, or on the way there.
  const plansFrom =
    plan?.capabilities.some((capability) => STARTS_WHERE_SAID.has(capability)) === true &&
    !plan.capabilities.includes('RETURN_TO_SHORE') &&
    !plan.destinationHint;
  // Their own harbour named is that harbour, whatever was talked about before.
  let namesOwn = false;
  if (!device || !aboutTheBoat || plansFrom) {
    try {
      const read = await readPlaceInText(state.question, plan?.placeHint ?? null);
      // A border is measured to, never gone to: in "how far is the border near
      // Dhanushkodi?" the place says where to measure from.
      const toALine =
        plan?.capabilities.includes('CHECK_BOUNDARY') === true &&
        !plan.agents.includes('route_agent');
      const destination = toALine ? undefined : plan?.destinationHint?.toLowerCase();
      const spoken = read && 'matchedOn' in read ? read.matchedOn : read?.name;
      const isDestination =
        destination !== undefined &&
        read !== null &&
        (destination.includes(spoken?.toLowerCase() ?? '') ||
          (read.kind === 'place' && read.label.toLowerCase().includes(destination)));
      if (read?.kind === 'inland') {
        return inlandPlace(state, read);
      }
      if (read?.kind === 'place' && !isDestination) {
        const startsThere =
          saysFrom(state.question, read.matchedOn) || saysFromNative(state.question);
        // "The way to the zones near Malpe" says where the zones are. A boat off
        // Malpe sets out from where it is; one off another coast cannot.
        const zonesThere =
          namesFishingZone(state.question) &&
          (!device || haversineKm(device, read.point) > SAME_PLACE_KM);
        namesOwn = device !== null && isTheirOwn(state, device, read);
        if (!namesOwn && (!aboutTheBoat || !device || startsThere || zonesThere)) {
          return { location: read.point, assumedPlace: read.label, placeSource: 'named' };
        }
      } else if (read && read.kind !== 'place' && !isDestination) {
        // "Any warnings in Kerala?" from a boat off Kerala is about the boat.
        const alreadyThere =
          device !== null &&
          read.kind === 'region' &&
          (await findNearestFeature(device))?.properties.state === read.state;
        namesOwn = alreadyThere;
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
    const remembered = conversation.location;
    if (
      !namesOwn &&
      remembered?.source === 'named' &&
      (await stillAbout(state, remembered, device))
    ) {
      return {
        location: remembered.point,
        assumedPlace: remembered.label,
        placeSource: 'named',
        inherited: ['place'],
      };
    }
    if (client.locationSource === 'manual') {
      return { placeSource: 'manual' };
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

/** Where they live or are, as opposed to a place they ask about. */
const AT_HOME = /\b(i am|i'm|im|i live|we are|we live|staying|living) (now )?(in|at|from|near)\b/i;
const NEAREST_HARBOUR =
  /\b(near(est|by)?|closest)\b.{0,20}\b(harbou?rs?|ports?)\b|\b(harbou?rs?|ports?)\b.{0,12}\b(near|closest|nearest)\b/i;

/**
 * "I am in Bengaluru." A harbour they picked, or named earlier, answers where
 * they leave from. Any other question about an inland town is answered with the
 * harbours closest to it, to choose from.
 */
async function inlandPlace(
  state: GraphStateType,
  read: Extract<PlaceReading, { kind: 'inland' }>,
): Promise<Partial<GraphStateType>> {
  if (AT_HOME.test(state.question)) {
    if (state.location && state.client.locationSource === 'manual') {
      return { placeSource: 'manual' };
    }
    const chosen = state.conversation.location;
    if (chosen && chosen.source !== 'gps' && chosen.label) {
      return {
        location: chosen.point,
        assumedPlace: chosen.label,
        placeSource: 'previous',
        inherited: ['place'],
      };
    }
  }
  return harboursOf(state, read);
}

const asksForHarbour = ({ plan, question }: GraphStateType): boolean =>
  plan?.capabilities.includes('RETURN_TO_SHORE') === true || NEAREST_HARBOUR.test(question);

/** The harbours closest to an inland town: one close by is taken, several are offered. */
async function harboursOf(
  state: GraphStateType,
  read: Extract<PlaceReading, { kind: 'inland' }>,
  /** They asked for the harbour itself, not about the sea there. */
  harbourAsked = asksForHarbour(state),
): Promise<Partial<GraphStateType>> {
  const near = await harboursToOffer(read.point).catch(() => []);
  const [only] = near;
  if (only && near.length === 1 && only.km <= OWN_PORT_KM && !harbourAsked) {
    return {
      location: only.point,
      assumedPlace: only.label,
      placeSource: 'nearest_port',
      nearestPort: { label: only.label, km: only.km },
      locationNote: null,
    };
  }
  const { locale } = state;
  const names = near.map(({ name }) => name);
  const list = near
    .map(({ name, km }) => (Number.isFinite(km) ? `${name} (${km.toFixed(0)} km)` : name))
    .join(', ');
  // "Leave from Digha Mohana": tapped, it becomes the harbour they start from.
  const options = harbourAsked ? names.map((name) => `Leave from ${name}`) : names;
  return {
    location: null,
    placeSource: 'none',
    locationNote: null,
    clarification: {
      missing: 'location',
      question: [
        localText(locale, 'inlandPlace', { name: quoteExternal(read.name).slice(0, 60) }),
        ...(list ? [talk(locale, 'harboursNearTown', { list })] : []),
        talk(locale, 'askHarbour'),
      ].join(' '),
      ...(options.length > 0 ? { options } : {}),
    },
  };
}

/** A harbour this near a place is the harbour of that place. */
const HARBOUR_OF_PLACE_KM = 10;

/**
 * "Leave from Malpe instead." The only sentence that changes the harbour a trip
 * starts from, and only to one of the platform's own list: a village with none is
 * answered with the nearest one, which they then have to choose.
 */
async function leaveFromNow(
  state: GraphStateType,
  name: string,
): Promise<Partial<GraphStateType> | null> {
  const read = await readPlaceInText(name, name);
  if (!read) return null;
  const ask = (question: string, options: string[]): Partial<GraphStateType> => ({
    location: null,
    placeSource: 'none',
    clarification: {
      missing: 'location',
      question,
      ...(options.length > 0 ? { options } : {}),
    },
  });
  if (read.kind === 'inland') return harboursOf(state, read, true);
  if (read.kind !== 'place') {
    const options = read.options.map((option) => `Leave from ${option}`);
    return ask(askAboutPlace(read, state.locale), options);
  }
  const near = await findFeaturesNearby({
    origin: read.point,
    radiusKm: HARBOUR_SEARCH_KM,
    limit: 10,
  });
  const there = near.filter(
    ({ properties }) => (properties.distanceKm ?? Infinity) <= HARBOUR_OF_PLACE_KM,
  );
  const harbour =
    // The one they named, or else a fishing harbour before a commercial port.
    there.find(({ properties }) => read.label.startsWith(properties.name)) ??
    there.find(({ properties }) => properties.kind !== 'major_port') ??
    there[0];
  if (!harbour) {
    const [nearest] = near;
    return nearest
      ? ask(
          talk(state.locale, 'noHarbourThere', {
            place: read.label,
            harbour: nearest.properties.name,
            d: Math.round(nearest.properties.distanceKm ?? 0),
          }),
          [`Leave from ${nearest.properties.name}`],
        )
      : null;
  }
  const [longitude, latitude] = harbour.geometry.coordinates;
  const point = { latitude, longitude };
  const { id, name: harbourName, state: coast } = harbour.properties;
  return {
    location: point,
    assumedPlace: `${harbourName}, ${coast}`,
    placeSource: 'manual',
    locationNote: null,
    departure: { id, name: harbourName, state: coast, point },
    // As if it had been picked from the list, which is what the phone does next.
    client: {
      ...state.client,
      locationSource: 'manual',
      harbourName,
      mode: 'shore',
      route: undefined,
      selectedPfzId: undefined,
    },
  };
}

/** On land and further than this from the sea, a phone is not on a boat. */
const INLAND_KM = 2;
/** The coastline is coarse: a boat up a creek may look this far inland. */
const INLAND_AT_SEA_KM = 10;
/** A port this near is the one they mean. Further off, only they can say. */
const OWN_PORT_KM = 50;
/** Close enough to be standing at the harbour: the route planner's own figure. */
const AT_HARBOUR_KM = 5;
const OWN_HARBOUR = /\b(my|our) (own |home )?(harbou?r|port)\b/i;
/** Harbours offered to choose from, and how far away they may be. */
const HARBOURS_OFFERED = 3;
const HARBOUR_SEARCH_KM = 1_500;
/** This much further than the closest one is still worth offering. */
const OTHER_HARBOURS_KM = 100;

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
  // Where a route starts is theirs to say, unless they are standing at a harbour.
  const starts = state.plan?.agents.includes('route_agent') === true && km > AT_HARBOUR_KM;
  if (km <= OWN_PORT_KM && !starts) {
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
  // "What about my harbour?" when none was picked, or "from my current location":
  // a place only asked about is neither.
  const chosen =
    OWN_HARBOUR.test(state.question) || saysMyPosition(state.question)
      ? null
      : state.conversation.location;
  if (chosen && chosen.source !== 'gps' && chosen.label) {
    return {
      location: chosen.point,
      assumedPlace: chosen.label,
      placeSource: 'previous',
      inherited: ['place'],
      locationNote: null,
    };
  }
  const options = (await harboursToOffer(point)).map(({ name }) => name);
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

/**
 * The way back to shore starts from the boat. A harbour picked from a list, a place
 * only talked about and a phone on land are none of them where the boat is, so then
 * the user is asked, and no departure harbour is suggested to them.
 */
async function boatPositionFor(
  state: GraphStateType,
  found: Partial<GraphStateType>,
): Promise<Clarification | null> {
  if (!state.plan?.capabilities.includes('RETURN_TO_SHORE') || found.clarification) return null;
  const { locale, client, saysAtSea } = state;
  const ask = (key: 'returnNoGps' | 'returnOnLand' | 'returnStill'): Clarification => ({
    missing: 'position',
    question: talk(locale, key),
    actions: ['locate', 'choosePlace'],
  });
  const point = found.location ?? state.location;
  if (!point) return ask('returnNoGps');
  // A question that names where it starts ("back to shore from Malpe") has said so.
  if (found.placeSource === 'named' && !found.inherited?.includes('place')) return null;
  if (found.placeSource !== 'gps' && found.placeSource !== 'manual') {
    return found.placeSource === 'previous' && !found.assumedPlace ? null : ask('returnNoGps');
  }
  if (found.placeSource === 'manual') return client.mode === 'sea' ? null : ask('returnNoGps');
  const { onLand, coastKm } = await placeFacts(point);
  if (!onLand || coastKm <= (client.mode === 'sea' ? INLAND_AT_SEA_KM : INLAND_KM)) return null;
  return ask(saysAtSea || client.mode === 'sea' ? 'returnStill' : 'returnOnLand');
}

/** Questions about the app and what it knows: no place is needed to answer them. */
const PLACELESS: ReadonlySet<string> = new Set(['EXPLAIN_SOURCES', 'EXPLAIN_LIMIT']);
const needsNoPlace = (plan: QueryPlan | null): boolean =>
  plan !== null &&
  plan.capabilities.length > 0 &&
  plan.capabilities.every((capability) => PLACELESS.has(capability));

interface HarbourOffered {
  name: string;
  label: string;
  point: GeoPoint;
  km: number;
}

/** Real harbours nearby, closest first, by names that are understood when sent back. */
async function harboursToOffer(point: GeoPoint): Promise<HarbourOffered[]> {
  const found = await findFeaturesNearby({
    origin: point,
    radiusKm: HARBOUR_SEARCH_KM,
    limit: HARBOURS_OFFERED * 3,
  });
  const kmOf = ({ properties }: CoastalFeature): number => properties.distanceKm ?? Infinity;
  // One on another coast is no choice beside one close by.
  const nearest = Math.min(...found.map(kmOf));
  const inReach = found.filter(
    (feature) => kmOf(feature) <= Math.max(nearest * 2, nearest + OTHER_HARBOURS_KM),
  );
  const offered: HarbourOffered[] = [];
  const add = async (feature: CoastalFeature): Promise<void> => {
    const { name, state } = feature.properties;
    if (offered.some((other) => other.name === name)) return;
    const read = await readPlaceInText(name, name).catch(() => null);
    if (read?.kind !== 'place') return;
    offered.push({ name, label: `${name}, ${state}`, point: read.point, km: kmOf(feature) });
  };
  // A fishing harbour is always among them: whether a boat may use a commercial
  // port is not known.
  const closest = [...inReach].sort((a, b) => kmOf(a) - kmOf(b));
  const forFishing = closest.find(({ properties }) => properties.kind !== 'major_port');
  if (forFishing) await add(forFishing);
  // Chennai Port and Kasimedu are 2 km apart: one choice, and the fishing harbour is it.
  const samePlace = (a: CoastalFeature, b: CoastalFeature): boolean => {
    const [aLon = 0, aLat = 0] = a.geometry?.coordinates ?? [];
    const [bLon = 0, bLat = 0] = b.geometry?.coordinates ?? [];
    return (
      haversineKm({ latitude: aLat, longitude: aLon }, { latitude: bLat, longitude: bLon }) <=
      SAME_PLACE_KM
    );
  };
  for (const feature of closest) {
    if (offered.length === HARBOURS_OFFERED) break;
    const commercial = feature.properties.kind === 'major_port';
    const beside = closest.some(
      (other) => other.properties.kind !== 'major_port' && samePlace(feature, other),
    );
    if (commercial && beside) continue;
    await add(feature);
  }
  return offered.sort((a, b) => a.km - b.km);
}

async function resolveLocationNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const found = await placeFor(state);
  if (needsNoPlace(state.plan)) {
    // Worth having for "what if the wind gets stronger?", never worth asking for.
    return found.clarification ? { placeSource: 'none' } : found;
  }
  try {
    const clarification = await boatPositionFor(state, found);
    if (clarification) {
      return { ...found, location: null, placeSource: 'none', locationNote: null, clarification };
    }
  } catch (error) {
    logger.warn({ err: error }, 'Could not tell whether the phone is on land');
  }
  try {
    const port = await nearestPortFor(state, found);
    return port ? { ...found, ...port } : found;
  } catch (error) {
    logger.warn({ err: error }, 'Could not tell whether the user is inland');
    return found;
  }
}

/** Where a whole sea is, for a plan's record only: nothing is read for these points. */
const SEA_CENTRES = {
  bay_of_bengal: { latitude: 15, longitude: 88 },
  arabian_sea: { latitude: 15, longitude: 65 },
  both: { latitude: 15, longitude: 78 },
} as const;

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
  if (plan.seaUnclear) {
    return {
      clarification: {
        missing: 'sea',
        question: talk(state.locale, 'askWhichSea'),
        options: ['Arabian Sea', 'Bay of Bengal'],
      },
    };
  }
  if (state.seaWide && plan.seaBasin) {
    // "Any low pressure in the Arabian Sea?" is about a sea, not a harbour: only
    // the storm reports and IMD's outlook are read, and no forecast for a point.
    const seaWide = {
      ...plan,
      capabilities: ['CHECK_CYCLONE' as const],
      agents: ['weather_agent' as const],
      fishingTrip: undefined,
    };
    return {
      plan: seaWide,
      tasks: buildExecutionPlan({
        plan: seaWide,
        // Only for the plan's own record; the agent reads no point for it.
        location: SEA_CENTRES[plan.seaBasin],
        window: windowFor(seaWide),
        locale: state.locale,
        zoneId: null,
      }),
    };
  }
  if (!state.location) {
    if (needsNoPlace(plan)) return { tasks: [] };
    return {
      clarification: { missing: 'location', question: localText(state.locale, 'askLocation') },
    };
  }
  // "How long will it take?" with nowhere named and nothing shown: to where?
  if (
    plan.capabilities.includes('TRAVEL_TIME') &&
    plan.destinationAssumed &&
    !namesFishingZone(state.question)
  ) {
    return { clarification: { missing: 'zone', question: talk(state.locale, 'askTravelTo') } };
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
      const [compared, shared] = await Promise.all([
        attachZoneConditions(zones, window),
        attachZoneActivity(zones, window, state.viewerId),
      ]);
      const activity = new Map(shared.map((zone) => [zone.id, zone.activity]));
      return {
        findings: {
          pfz: compared.advisories.map((zone) => {
            const near = activity.get(zone.id);
            return near ? { ...zone, activity: near } : zone;
          }),
        },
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
 * advisory date, boundary checks, the conditions at each one and, between zones
 * alike in all of that, the boats shared near them.
 */
async function correlateNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const zones = state.findings.pfz ?? [];
  if (zones.length === 0) {
    return {};
  }
  const plan = state.plan ?? planWithRules(state.question);
  // "Not more than 30 km": the farther ones are left out, unless that leaves none, which
  // is then said (`noneWithin`).
  const keeps = keepsZoneNumbers(plan, state.conversation);
  const limit = plan.withinKm ?? (keeps ? state.conversation.zonesWithinKm : null);
  const within = limit ? zones.filter(({ distanceKm }) => (distanceKm ?? Infinity) <= limit) : [];
  const numbered = numberZones(
    comparablePfz(within).length > 0 ? within : zones,
    state.location,
    plan.prefer,
    keeps ? state.conversation.zones : [],
  );
  return { findings: { pfz: numbered.zones, zoneRanking: numbered.facts } };
}

/** The days the answer is for, so that a closure is judged by its own season. */
function daysAsked(state: GraphStateType): { first: string; last: string } {
  const window = windowFor(state.plan ?? planWithRules(state.question));
  return { first: istDay(window.fromIso), last: istDay(window.toIso) };
}

async function validateSafetyNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const startedAt = Date.now();
  const { route } = state.findings;
  let routeCrossings: string[] | null = null;
  if (route) {
    try {
      routeCrossings = await withinTime(
        restrictedAreasCrossed(route.path, { prohibitedOnly: true, days: daysAsked(state) }),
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

  const trip = tripFrom(state.plan ?? planWithRules(state.question), state.findings, {
    shownZoneId: state.shownZone
      ? (matchShownZone(state.shownZone, state.findings.pfz ?? [])?.id ?? null)
      : null,
    routeWithheld: safety.routeWithheld,
  });
  // A boat at sea is not told to ask its harbour first.
  if (trip && state.client.mode !== 'sea' && calmButForBulletin(state.findings)) {
    trip.calmAskHarbour = true;
  }

  return {
    safety,
    // `undefined` overwrites the key: a withheld route must not reach the
    // writer, the map or the report.
    findings: {
      trip,
      ...(safety.routeWithheld
        ? { route: undefined, alternativeRoute: undefined, routeAssessment: undefined }
        : {}),
    } as AgentFindings,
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
    repaired: composed.repaired ?? [],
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
    .addNode('plan_query', (state: GraphStateType) => stage('intent', () => planNode(state)))
    .addNode('resolve_location', locateNode)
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
