import type { AgentName, DashboardSummary, SourceHealth } from '@saagardrishti/shared';

import { countAlertsBySeverity } from './alertService';
import { whyUnread } from '../datasources';
import { query } from '../db/pool';

/**
 * Dashboard figures. Every number is computed from what actually happened —
 * stored sessions, recorded agent runs and real source outcomes — so the panel
 * is an operational view rather than a decorative one.
 */
export async function buildDashboard(): Promise<DashboardSummary> {
  const [counts, agents, sources, alertCounts, features] = await Promise.all([
    query<{
      sessions_total: string;
      sessions_24h: string;
      messages_total: string;
      messages_24h: string;
    }>(
      `SELECT
         (SELECT count(*) FROM chat_sessions)::text AS sessions_total,
         (SELECT count(*) FROM chat_sessions WHERE created_at > now() - interval '24 hours')::text AS sessions_24h,
         (SELECT count(*) FROM chat_messages)::text AS messages_total,
         (SELECT count(*) FROM chat_messages WHERE created_at > now() - interval '24 hours')::text AS messages_24h`,
    ),
    query<{ agent: AgentName; runs: string; failures: string; p50: string | null }>(
      `SELECT agent,
              count(*)::text AS runs,
              count(*) FILTER (WHERE status IN ('failed', 'degraded'))::text AS failures,
              percentile_disc(0.5) WITHIN GROUP (ORDER BY duration_ms)::text AS p50
         FROM agent_runs
        WHERE created_at > now() - interval '7 days'
        GROUP BY agent
        ORDER BY count(*) DESC`,
    ),
    query<{
      source_id: string;
      name: string;
      last_success_at: Date | null;
      last_error_at: Date | null;
      last_error: string | null;
      success_count: string;
      failure_count: string;
    }>(
      `SELECT source_id, name, last_success_at, last_error_at, last_error,
              success_count::text, failure_count::text
         FROM source_health
        ORDER BY name`,
    ),
    countAlertsBySeverity(),
    query<{ count: string }>('SELECT count(*)::text AS count FROM coastal_features'),
  ]);

  const row = counts.rows[0];

  const sourceHealth: SourceHealth[] = sources.rows.map((source) => {
    const successes = Number(source.success_count);
    const failures = Number(source.failure_count);
    const total = successes + failures;

    // A source is "live" only if its last outcome was a success.
    const lastSuccess = source.last_success_at?.getTime() ?? 0;
    const lastError = source.last_error_at?.getTime() ?? 0;
    const status: SourceHealth['status'] =
      total === 0
        ? 'unavailable'
        : lastSuccess >= lastError
          ? 'live'
          : successes > 0
            ? 'cached'
            : 'unavailable';

    return {
      id: source.source_id,
      name: source.name,
      status,
      lastSuccessAt: source.last_success_at?.toISOString() ?? null,
      lastErrorAt: source.last_error_at?.toISOString() ?? null,
      // In words for anyone: the dashboard is public, and the rest is in the log.
      lastError: source.last_error && whyUnread(source.last_error).note,
      successRate: total === 0 ? null : Math.round((successes / total) * 100) / 100,
    };
  });

  const activeAlerts = Object.values(alertCounts).reduce((sum, value) => sum + value, 0);

  return {
    generatedAt: new Date().toISOString(),
    sessions: {
      total: Number(row?.sessions_total ?? 0),
      last24h: Number(row?.sessions_24h ?? 0),
    },
    messages: {
      total: Number(row?.messages_total ?? 0),
      last24h: Number(row?.messages_24h ?? 0),
    },
    alerts: { active: activeAlerts, bySeverity: alertCounts },
    agentUsage: agents.rows.map((agent) => ({
      agent: agent.agent,
      runs: Number(agent.runs),
      failures: Number(agent.failures),
      p50DurationMs: Number(agent.p50 ?? 0),
    })),
    sources: sourceHealth,
    coastalFeatures: Number(features.rows[0]?.count ?? 0),
  };
}
