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
  /**
   * What the newest thing read from it is, apart from when it was read: a file
   * fetched a minute ago may have been issued in 2018. Set where it is known.
   */
  freshness?: SourceFreshness;
}

/**
 * How a source's newest information stands. "Read" is not "current": these keep
 * apart a current report, an old or expired one we did not use, a read that
 * found no event, and a source we could not read at all.
 */
export type SourceStanding =
  /** In force or current, and used. */
  | 'current'
  /** A refresh failed; an earlier copy still within its own validity is used. */
  | 'kept'
  /** Read, but its validity is over: not used. */
  | 'expired'
  /** The newest file is too old to be a current report: not used. */
  | 'not_current'
  /** Read in full: it lists no event for this region now. */
  | 'no_event'
  /** The agency has no bulletin out (it issues one only while a storm lasts). */
  | 'no_bulletin'
  /** What it holds is for another region. */
  | 'outside_coverage'
  /** Could not be reached. */
  | 'unavailable'
  /** Needs an account or key we do not have. */
  | 'credentials'
  /** Read, but could not be understood (a missing date, a broken table): not used. */
  | 'malformed'
  /** Only some of its parts could be read. */
  | 'partial';

export interface SourceFreshness {
  standing: SourceStanding;
  /** When the provider issued what we hold. */
  publishedAt?: string | null;
  /** The time the report is for (a storm position, say). */
  observedAt?: string | null;
  validFrom?: string | null;
  validUntil?: string | null;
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
