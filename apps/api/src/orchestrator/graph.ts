import type { AgentName, AgentTrace } from '@saagardrishti/shared';
import { END, START, StateGraph } from '@langchain/langgraph';

import { GraphState, type GraphStateType } from './state';
import { gisRiskAgent } from '../agents/gisRiskAgent';
import { oceanDataAgent } from '../agents/oceanDataAgent';
import { pfzAgent } from '../agents/pfzAgent';
import { composeAnswer } from '../agents/responseAgent';
import { routeAgent } from '../agents/routeAgent';
import type { Agent, AgentContext } from '../agents/types';
import { weatherAgent } from '../agents/weatherAgent';
import { detectLanguage } from '../llm/language';
import {
  detectTimeframe,
  lastUserTurn,
  looksLikeFollowUp,
  planQuery,
  planWithRules,
} from '../llm/planner';
import { resolvePlaceInText } from '../services/geoService';
import { logger } from '../utils/logger';

/**
 * The multi-agent graph.
 *
 *   detect_language → plan_query → resolve_location → ┌ weather_agent ┐
 *                            ├ pfz_agent     ├→ gather → gis_risk → route → respond
 *                            └ ocean_agent   ┘
 *
 * The three data agents fan out in parallel because they call independent
 * upstream providers; the slowest one sets the latency rather than the sum.
 * `gis_risk` and `route` are sequential because each consumes what the stage
 * before it produced — risk scores the retrieved conditions, and the route is
 * graded against both the conditions and the restricted areas.
 */

/** Declared as a literal tuple so the graph's node names stay strongly typed. */
const DATA_AGENT_NAMES = ['weather_agent', 'pfz_agent', 'ocean_data_agent'] as const;
type DataAgentName = (typeof DATA_AGENT_NAMES)[number];

const DATA_AGENTS: Readonly<Record<DataAgentName, Agent>> = {
  weather_agent: weatherAgent,
  pfz_agent: pfzAgent,
  ocean_data_agent: oceanDataAgent,
};

function toContext(state: GraphStateType): AgentContext {
  return {
    question: state.question,
    location: state.location,
    locale: state.locale,
    plan: state.plan ?? planWithRules(state.question),
    history: state.history,
    findings: state.findings,
    assumedPlace: state.assumedPlace,
  };
}

/** Runs an agent, timing it and converting any throw into a failed trace. */
async function runAgent(agent: Agent, state: GraphStateType): Promise<Partial<GraphStateType>> {
  const startedAt = Date.now();
  try {
    const output = await agent.run(toContext(state));
    const trace: AgentTrace = {
      agent: agent.name,
      status: output.status,
      durationMs: Date.now() - startedAt,
      summary: output.summary,
    };
    return {
      findings: output.findings,
      evidence: output.evidence,
      sources: output.sources,
      trace: [trace],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error({ err: error, agent: agent.name }, 'Agent threw');
    return {
      trace: [
        {
          agent: agent.name,
          status: 'failed',
          durationMs: Date.now() - startedAt,
          summary: `The agent failed: ${message}`,
        },
      ],
    };
  }
}

async function detectLanguageNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const detection = await detectLanguage(state.question, state.sessionLocale);
  return {
    detectedLanguage: detection.method === 'default' ? null : detection.locale,
    locale: detection.locale,
  };
}

async function planNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const plan = await planQuery(state.question, state.history);

  // Multi-turn: "and tomorrow?" names no timeframe of its own. Inherit the
  // previous turn's, but only for a question that actually reads as a
  // follow-up — a genuinely new "is it safe right now?" must still mean now.
  if (plan.timeframe === 'now' && looksLikeFollowUp(state.question)) {
    const previous = lastUserTurn(state.history);
    if (previous) {
      const inherited = detectTimeframe(previous);
      if (inherited !== 'now') {
        return { plan: { ...plan, timeframe: inherited } };
      }
    }
  }

  return { plan };
}

/**
 * Falls back to a place named in the question when the browser gave no
 * position. Desktops have no GPS and users often deny the prompt, so "is it
 * safe near Chennai?" would otherwise skip every agent that needs a point.
 *
 * Only runs when there is no device position; a real position always wins.
 * Multi-turn: a short follow-up ("and tomorrow?") that names no place of its
 * own re-uses the previous turn's own text to resolve the same place again —
 * never a place the user never actually named in either turn.
 */
async function resolveLocationNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  if (state.location) {
    return {};
  }

  try {
    const resolved =
      (await resolvePlaceInText(state.question)) ??
      (looksLikeFollowUp(state.question)
        ? await (async () => {
            const previous = lastUserTurn(state.history);
            return previous ? resolvePlaceInText(previous) : null;
          })()
        : null);
    if (!resolved) {
      return {};
    }
    const [longitude, latitude] = resolved.feature.geometry.coordinates;
    return {
      location: { latitude, longitude },
      assumedPlace: `${resolved.feature.properties.name}, ${resolved.feature.properties.state}`,
    };
  } catch (error) {
    logger.debug({ err: error }, 'Could not resolve a place from the question');
    return {};
  }
}

/** Join point: carries state forward so the dependent stages have everything. */
function gatherNode(): Partial<GraphStateType> {
  return {};
}

async function respondNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const startedAt = Date.now();
  const context = toContext(state);
  const composed = await composeAnswer(context, state.findings);

  const trace: AgentTrace = {
    agent: 'response_agent',
    status: composed.fallbackReason ? 'degraded' : 'ok',
    durationMs: Date.now() - startedAt,
    summary: composed.usedModel
      ? `Rendered the answer with the language model in ${state.locale}.`
      : composed.fallbackReason
        ? `Used the deterministic writer; the model was unavailable (${composed.fallbackReason}).`
        : 'Used the deterministic writer; no language model is configured.',
  };

  return {
    answer: composed.text,
    usedModel: composed.usedModel,
    fallbackReason: composed.fallbackReason ?? null,
    trace: [trace],
  };
}

function selectDataAgents(state: GraphStateType): DataAgentName[] {
  const planned = state.plan?.agents ?? [];
  const selected = DATA_AGENT_NAMES.filter((name) => planned.includes(name satisfies AgentName));
  // The graph must always advance, so weather is the floor.
  return selected.length > 0 ? [...selected] : ['weather_agent'];
}

function afterGather(state: GraphStateType): Array<'gis_risk_agent' | 'route_or_respond'> {
  return state.plan?.agents.includes('gis_risk_agent') ? ['gis_risk_agent'] : ['route_or_respond'];
}

function afterRisk(state: GraphStateType): Array<'route_agent' | 'respond'> {
  return state.plan?.agents.includes('route_agent') ? ['route_agent'] : ['respond'];
}

export function buildGraph() {
  const graph = new StateGraph(GraphState)
    .addNode('detect_language', detectLanguageNode)
    // Named `plan_query`, not `plan`: LangGraph forbids a node name that
    // collides with a state channel, and `plan` is a channel.
    .addNode('plan_query', planNode)
    .addNode('resolve_location', resolveLocationNode)
    .addNode('weather_agent', (state: GraphStateType) => runAgent(DATA_AGENTS.weather_agent, state))
    .addNode('pfz_agent', (state: GraphStateType) => runAgent(DATA_AGENTS.pfz_agent, state))
    .addNode('ocean_data_agent', (state: GraphStateType) =>
      runAgent(DATA_AGENTS.ocean_data_agent, state),
    )
    .addNode('gather', gatherNode)
    .addNode('gis_risk_agent', (state: GraphStateType) => runAgent(gisRiskAgent, state))
    // A pass-through so "skip risk" and "skip route" share one join.
    .addNode('route_or_respond', gatherNode)
    .addNode('route_agent', (state: GraphStateType) => runAgent(routeAgent, state))
    .addNode('respond', respondNode);

  graph.addEdge(START, 'detect_language');
  graph.addEdge('detect_language', 'plan_query');
  graph.addEdge('plan_query', 'resolve_location');

  graph.addConditionalEdges('resolve_location', selectDataAgents, [...DATA_AGENT_NAMES]);
  for (const name of DATA_AGENT_NAMES) {
    graph.addEdge(name, 'gather');
  }

  graph.addConditionalEdges('gather', afterGather, ['gis_risk_agent', 'route_or_respond']);
  graph.addConditionalEdges('gis_risk_agent', afterRisk, ['route_agent', 'respond']);
  graph.addConditionalEdges(
    'route_or_respond',
    (state: GraphStateType) =>
      state.plan?.agents.includes('route_agent') ? ['route_agent'] : ['respond'],
    ['route_agent', 'respond'],
  );
  graph.addEdge('route_agent', 'respond');
  graph.addEdge('respond', END);

  return graph.compile();
}

/** Compiled once: building the graph on every request is pure overhead. */
let compiled: ReturnType<typeof buildGraph> | null = null;

export function getGraph(): ReturnType<typeof buildGraph> {
  compiled ??= buildGraph();
  return compiled;
}
