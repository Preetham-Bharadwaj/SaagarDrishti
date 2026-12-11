import type { AlertSeverity } from './alerts';
import type { AgentName } from './sources';

export interface SourceHealth {
  id: string;
  name: string;
  status: 'live' | 'cached' | 'unavailable';
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  /** Rolling success rate over recent calls, 0-1. Null before any call. */
  successRate: number | null;
}

export interface DashboardSummary {
  generatedAt: string;
  sessions: { total: number; last24h: number };
  messages: { total: number; last24h: number };
  alerts: { active: number; bySeverity: Record<AlertSeverity, number> };
  agentUsage: Array<{ agent: AgentName; runs: number; failures: number; p50DurationMs: number }>;
  sources: SourceHealth[];
  coastalFeatures: number;
}
