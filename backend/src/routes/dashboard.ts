import { Router } from 'express';
import { z } from 'zod';

import { query } from '../db/pool';
import { requesterOf } from '../middleware/requester';
import { buildDashboard } from '../services/dashboardService';
import { buildProviders } from '../services/providerService';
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

const ProvidersQuery = z
  .object({
    lat: z.coerce.number().min(-90).max(90).optional(),
    lon: z.coerce.number().min(-180).max(180).optional(),
    /** How far ahead the question is, in hours. */
    hoursAhead: z.coerce.number().min(0).max(240).default(0),
  })
  .refine(({ lat, lon }) => (lat === undefined) === (lon === undefined), {
    message: 'Send both lat and lon, or neither.',
  });

/** What each provider answers for, and who can answer for what here and then. */
dashboardRouter.get(
  '/providers',
  asyncRoute(async (req, res) => {
    const { lat, lon, hoursAhead } = parseOrThrow(ProvidersQuery, req.query);
    res.json(
      await buildProviders(
        lat === undefined || lon === undefined ? null : { latitude: lat, longitude: lon },
        hoursAhead,
      ),
    );
  }),
);

const HistoryQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

/** The caller's own recent conversations with their agent activity, for the history view. */
dashboardRouter.get(
  '/history',
  asyncRoute(async (req, res) => {
    const { limit } = parseOrThrow(HistoryQuery, req.query);
    const requester = await requesterOf(req);
    res.setHeader('Cache-Control', 'no-store');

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
          AND CASE WHEN $2::uuid IS NOT NULL THEN s.user_id = $2::uuid
                   ELSE s.user_id IS NULL AND s.visitor_hash = $3::bytea END
        ORDER BY s.updated_at DESC
        LIMIT $1`,
      [limit, requester.userId, requester.visitorHash],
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
