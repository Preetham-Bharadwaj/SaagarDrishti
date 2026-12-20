import type { EvidenceProvenance } from './planning';

/**
 * Provenance. Every number SaagarDrishti shows a fisherman must be traceable to
 * a named source with a timestamp, and must say plainly when it is stale or
 * missing. Nothing in this platform invents marine data.
 */

export type SourceStatus = 'live' | 'cached' | 'unavailable';

/**
 * Why a source was not read, as a code the app can word in every language.
 * Details such as a status line or a missing setting stay in the server's log.
 */
export type SourceReason = 'access' | 'busy' | 'slow' | 'unreachable';

export interface SourceRef {
  /** Stable machine id, e.g. `open-meteo-marine`. */
  id: string;
  name: string;
  /** Human-visitable page for the provider, not the raw query URL. */
  url: string;
  status: SourceStatus;
  /** ISO timestamp the data was fetched from the provider; null when unavailable. */
  retrievedAt: string | null;
  /** How old the data is, in seconds. Null when unavailable. */
  ageSeconds: number | null;
  /** Why a source is cached or unavailable — shown to the user verbatim. */
  note?: string;
  reason?: SourceReason;
}

/** A single fact the answer rests on, tied back to the source that produced it. */
export interface Evidence {
  id: string;
  label: string;
  value: string;
  sourceId: string;
  /** Which agent contributed it. */
  agent?: AgentName;
  /** When and where the fact holds. Absent on answers stored before it existed. */
  provenance?: EvidenceProvenance;
}

export type AgentName =
  | 'pfz_agent'
  | 'weather_agent'
  | 'ocean_data_agent'
  | 'gis_risk_agent'
  | 'route_agent'
  | 'community_agent'
  | 'response_agent';

export type AgentStatus = 'ok' | 'degraded' | 'skipped' | 'failed';

export interface AgentTrace {
  agent: AgentName;
  status: AgentStatus;
  durationMs: number;
  /** One line describing what the agent did or why it could not. */
  summary: string;
}

export const AGENT_LABELS: Readonly<Record<AgentName, string>> = {
  pfz_agent: 'PFZ Agent',
  weather_agent: 'Weather Agent',
  ocean_data_agent: 'Ocean Data Agent',
  gis_risk_agent: 'GIS & Risk Agent',
  route_agent: 'Route Agent',
  community_agent: 'Community Agent',
  response_agent: 'Response Agent',
};
