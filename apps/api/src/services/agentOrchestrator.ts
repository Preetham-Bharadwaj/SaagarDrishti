import type {
  AssistantMetadata,
  ConversationTurn,
  GeoPoint,
  MapLayerPayload,
} from '@saagardrishti/shared';

import { mergeSourceRefs } from '../datasources';
import { llmModelName } from '../llm/gemini';
import { getGraph } from '../orchestrator/graph';
import { collectEvidence } from '../agents/responseAgent';
import { listZoneGeometries } from './zoneService';
import { logger } from '../utils/logger';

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
}

export interface OrchestratorResult {
  content: string;
  metadata: AssistantMetadata;
}

export interface Orchestrator {
  handle(input: OrchestratorInput): Promise<OrchestratorResult>;
}

/** Assembles the map payload from whatever the agents actually found. */
async function buildLayers(
  findings: Awaited<ReturnType<typeof getGraph>> extends never ? never : Record<string, unknown>,
  location: GeoPoint | null,
): Promise<MapLayerPayload> {
  const typed = findings as {
    pfz?: MapLayerPayload['pfz'];
    alerts?: MapLayerPayload['alerts'];
    cyclones?: MapLayerPayload['cyclones'];
    route?: MapLayerPayload['route'];
    geofence?: { checks: Array<{ zone: { id: string; name: string; kind: string } }> };
  };

  let zones: MapLayerPayload['zones'] = [];
  const zoneIds = new Set((typed.geofence?.checks ?? []).map((check) => check.zone.id));

  if (zoneIds.size > 0) {
    try {
      const geometries = await listZoneGeometries();
      zones = geometries
        .filter((geometry) => zoneIds.has(geometry.id))
        .map((geometry) => ({
          id: geometry.id,
          name: geometry.name,
          kind: geometry.kind,
          rings: geometry.rings,
        }));
    } catch (error) {
      logger.debug({ err: error }, 'Could not attach zone outlines to the answer');
    }
  }

  return {
    focus: location,
    pfz: typed.pfz ?? [],
    alerts: typed.alerts ?? [],
    cyclones: typed.cyclones ?? [],
    route: typed.route ?? null,
    zones,
  };
}

export const graphOrchestrator: Orchestrator = {
  async handle(input: OrchestratorInput): Promise<OrchestratorResult> {
    const graph = getGraph();

    const result = await graph.invoke({
      question: input.content,
      location: input.location,
      sessionLocale: input.locale,
      locale: input.locale,
      history: input.history ?? [],
    });

    const findings = result.findings ?? {};
    const trace = result.trace ?? [];
    // Prefer the graph's own `location`: when the browser gave no position,
    // `resolveLocationNode` may have resolved one from a place named in the
    // question, and the map must centre on THAT, not stay with a null input.
    const effectiveLocation = result.location ?? input.location;
    const layers = await buildLayers(findings as Record<string, unknown>, effectiveLocation);

    const partial = trace.some((entry) => entry.status === 'degraded' || entry.status === 'failed');

    const metadata: AssistantMetadata = {
      phase: 5,
      locale: result.locale ?? input.locale,
      detectedLanguage: result.detectedLanguage ?? null,
      plannedAgents: result.plan?.agents ?? [],
      trace,
      evidence: collectEvidence(findings, result.evidence ?? []),
      sources: mergeSourceRefs(result.sources ?? []),
      risk: findings.risk ?? null,
      assumedLocation: result.assumedPlace ?? null,
      layers,
      llm: {
        provider: result.usedModel ? 'gemini' : 'rule-based',
        model: result.usedModel ? llmModelName() : null,
        ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
      },
      partial,
    };

    return {
      content:
        result.answer && result.answer.trim().length > 0
          ? result.answer
          : 'No marine data could be retrieved for that question right now. Please try again shortly, or check the official IMD bulletin.',
      metadata,
    };
  },
};
