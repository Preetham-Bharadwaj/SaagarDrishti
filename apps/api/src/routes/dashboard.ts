import { Router } from 'express';
import { z } from 'zod';

import { query } from '../db/pool';
import { buildDashboard } from '../services/dashboardService';
import { asyncRoute } from '../utils/asyncRoute';
import { parseOrThrow } from '../utils/validate';

export const dashboardRouter: Router = Router();

dashboardRouter.get(
  '/',
  asyncRoute(async (_req, res) => {
    res.json(await buildDashboard());
  }),
);

dashboardRouter.get(
  '/sources',
  asyncRoute(async (_req, res) => {
    const summary = await buildDashboard();
    res.json({ sources: summary.sources, generatedAt: summary.generatedAt });
  }),
);

const HistoryQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

/** Recent conversations with their agent activity, for the history view. */
dashboardRouter.get(
  '/history',
  asyncRoute(async (req, res) => {
    const { limit } = parseOrThrow(HistoryQuery, req.query);

    const { rows } = await query<{
      id: string;
      title: string;
      locale: string;
      updated_at: Date;
      message_count: string;
      agent_runs: string;
      failures: string;
    }>(
      `SELECT s.id,
              s.title,
              s.locale,
              s.updated_at,
              (SELECT count(*) FROM chat_messages m WHERE m.session_id = s.id)::text AS message_count,
              (SELECT count(*) FROM agent_runs r WHERE r.session_id = s.id)::text AS agent_runs,
              (SELECT count(*) FROM agent_runs r
                WHERE r.session_id = s.id AND r.status IN ('failed', 'degraded'))::text AS failures
         FROM chat_sessions s
        WHERE EXISTS (SELECT 1 FROM chat_messages m WHERE m.session_id = s.id)
          AND s.user_id IS NOT DISTINCT FROM $2::uuid
        ORDER BY s.updated_at DESC
        LIMIT $1`,
      [limit, req.user?.id ?? null],
    );

    res.json({
      sessions: rows.map((row) => ({
        id: row.id,
        title: row.title,
        locale: row.locale,
        updatedAt: row.updated_at.toISOString(),
        messageCount: Number(row.message_count),
        agentRuns: Number(row.agent_runs),
        failures: Number(row.failures),
      })),
    });
  }),
);
