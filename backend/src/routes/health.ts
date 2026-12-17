import type { HealthResponse } from '@saagardrishti/shared';
import { Router } from 'express';

import { checkDatabaseHealth } from '../db/pool';
import { env } from '../config/env';
import { configuredLlms, isLlmEnabled, primaryLlm } from '../llm/client';
import { asyncRoute } from '../utils/asyncRoute';

const SERVICE_VERSION = '0.1.0';

export const healthRouter: Router = Router();

/**
 * Liveness + dependency report. Always answers 200 so the UI can render the
 * detail even while the database is down.
 */
healthRouter.get(
  '/health',
  asyncRoute(async (_req, res) => {
    const dependencies = await checkDatabaseHealth();
    const body: HealthResponse & {
      language: {
        enabled: boolean;
        provider: string | null;
        model: string | null;
        chain: Array<{ provider: string; model: string }>;
        note: string;
      };
      alertPollIntervalSeconds: number;
    } = {
      status: dependencies.database === 'up' && dependencies.postgis === 'up' ? 'ok' : 'degraded',
      service: 'saagardrishti-api',
      version: SERVICE_VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      dependencies,
      language: {
        enabled: isLlmEnabled(),
        provider: primaryLlm()?.provider ?? null,
        model: primaryLlm()?.model ?? null,
        chain: configuredLlms(),
        note: isLlmEnabled()
          ? "Replies are composed deterministically and rendered in the user's language by the model; if the first provider fails the next one is tried."
          : 'No GEMINI_API_KEY or GROQ_API_KEY set: replies are composed deterministically in English.',
      },
      alertPollIntervalSeconds: env.alerts.pollIntervalSeconds,
    };
    res.json(body);
  }),
);

/** Readiness probe for orchestrators: 503 until the database is usable. */
healthRouter.get(
  '/health/ready',
  asyncRoute(async (_req, res) => {
    const dependencies = await checkDatabaseHealth();
    const ready = dependencies.database === 'up' && dependencies.postgis === 'up';
    res.status(ready ? 200 : 503).json({ ready, dependencies });
  }),
);
