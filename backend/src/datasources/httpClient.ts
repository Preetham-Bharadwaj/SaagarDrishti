import type { SourceRef } from '@saagardrishti/shared';

import { cacheGet, cacheGetStale, cacheSet } from './cache';
import { buildSourceRef, SOURCE_DEFINITIONS, type SourceId } from './sourceRegistry';
import { env } from '../config/env';
import { query } from '../db/pool';
import { logger } from '../utils/logger';

/**
 * Result of asking an external provider for data.
 *
 * Providers used here (IMD, INCOIS, NDMA) are public services that go down.
 * Callers therefore never get an exception for an unreachable provider — they
 * get `ok: false` with a source reference explaining why, or `ok: true` with a
 * `cached` source when a stale snapshot could be served instead. The one thing
 * that never happens is a made-up value.
 */
export type FetchOutcome<T> =
  { ok: true; value: T; source: SourceRef } | { ok: false; source: SourceRef; error: string };

export interface FetchJsonOptions<T> {
  sourceId: SourceId;
  url: string;
  /** Omit to bypass caching entirely. */
  cacheKey?: string;
  ttlSeconds?: number;
  /** Accept a `text/*` body instead of JSON (CAP feeds are XML). */
  as?: 'json' | 'text';
  /** Validates and narrows the raw payload. Throw to reject a malformed body. */
  parse: (raw: unknown) => T;
  headers?: Record<string, string>;
  /** Serve an expired snapshot when the provider fails. Default true. */
  allowStale?: boolean;
  /** For a source that is slow, or that must not hold the whole answer up. */
  timeoutMs?: number;
  retries?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function recordHealth(sourceId: SourceId, ok: boolean, error?: string): Promise<void> {
  const definition = SOURCE_DEFINITIONS[sourceId];
  try {
    await query(
      `INSERT INTO source_health (source_id, name, url, last_success_at, last_error_at, last_error,
                                  success_count, failure_count)
       VALUES ($1, $2, $3,
               CASE WHEN $4 THEN now() ELSE NULL END,
               CASE WHEN $4 THEN NULL ELSE now() END,
               CASE WHEN $4 THEN NULL ELSE $5 END,
               CASE WHEN $4 THEN 1 ELSE 0 END,
               CASE WHEN $4 THEN 0 ELSE 1 END)
       ON CONFLICT (source_id) DO UPDATE
         SET last_success_at = CASE WHEN $4 THEN now() ELSE source_health.last_success_at END,
             last_error_at   = CASE WHEN $4 THEN source_health.last_error_at ELSE now() END,
             last_error      = CASE WHEN $4 THEN source_health.last_error ELSE $5 END,
             success_count   = source_health.success_count + CASE WHEN $4 THEN 1 ELSE 0 END,
             failure_count   = source_health.failure_count + CASE WHEN $4 THEN 0 ELSE 1 END`,
      [sourceId, definition.name, definition.url, ok, error?.slice(0, 500) ?? null],
    );
  } catch (dbError) {
    logger.debug({ err: dbError, sourceId }, 'Could not record source health');
  }
}

/**
 * Turns a failure into words a user can act on.
 *
 * 401/403 is called out specifically: IMD's public API began requiring
 * registration after this adapter was written against its published
 * reference, and "HTTP 401 Unauthorized" on a dashboard tells nobody what to
 * do about it.
 */
function explainFailure(sourceId: SourceId, message: string): string {
  if (/HTTP 401|HTTP 403/.test(message)) {
    return sourceId.startsWith('imd-')
      ? 'IMD now requires an API key for this endpoint. Register at https://api.imd.gov.in and set the credential, or leave it — the platform works without IMD, using Open-Meteo and NDMA SACHET.'
      : `This provider requires authentication (${message}).`;
  }
  if (/HTTP 429/.test(message)) {
    return `Rate limited by the provider (${message}). It should recover on its own.`;
  }
  if (/timed out|ETIMEDOUT|aborted/i.test(message)) {
    return `The provider did not respond in time (${message}).`;
  }
  return `Could not reach the provider: ${message}`;
}

/** True for conditions where another attempt could plausibly succeed. */
function isRetryable(status: number | null): boolean {
  if (status === null) {
    return true; // network error or timeout
  }
  // 401/403 will not change on a retry; retrying only wastes the user's time.
  return status === 408 || status === 429 || status >= 500;
}

async function attempt(
  url: string,
  headers: Record<string, string> | undefined,
  as: 'json' | 'text',
  timeoutMs: number,
): Promise<{ body: unknown; status: number }> {
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'SaagarDrishti/1.0 (marine advisory platform)',
      Accept: as === 'json' ? 'application/json' : 'application/xml, text/xml, text/plain, */*',
      ...headers,
    },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const error = new Error(`HTTP ${response.status} ${response.statusText}`);
    Object.assign(error, { status: response.status });
    throw error;
  }

  // 204 No Content is a real answer (GDACS: "no events"), not a broken body.
  // Parsers receive null and decide; every parser but GDACS's rejects it.
  if (response.status === 204) {
    return { body: as === 'text' ? '' : null, status: response.status };
  }

  const text = await response.text();
  if (as === 'text') {
    return { body: text, status: response.status };
  }

  try {
    return { body: JSON.parse(text) as unknown, status: response.status };
  } catch {
    throw new Error('Provider returned a body that is not valid JSON');
  }
}

export async function fetchJson<T>(options: FetchJsonOptions<T>): Promise<FetchOutcome<T>> {
  const {
    sourceId,
    url,
    cacheKey,
    ttlSeconds = env.fetching.cacheTtlSeconds,
    as = 'json',
    parse,
    headers,
    allowStale = true,
    timeoutMs = env.fetching.timeoutMs,
    retries = env.fetching.retries,
  } = options;

  if (cacheKey) {
    const hit = await cacheGet<T>(cacheKey);
    if (hit) {
      return {
        ok: true,
        value: hit.value,
        source: buildSourceRef({ id: sourceId, status: 'live', retrievedAt: hit.fetchedAt }),
      };
    }
  }

  let lastError = 'Unknown error';

  for (let attemptNumber = 0; attemptNumber <= retries; attemptNumber += 1) {
    try {
      const { body } = await attempt(url, headers, as, timeoutMs);
      const value = parse(body);

      if (cacheKey) {
        await cacheSet(cacheKey, sourceId, value, ttlSeconds);
      }
      void recordHealth(sourceId, true);

      return {
        ok: true,
        value,
        source: buildSourceRef({ id: sourceId, status: 'live', retrievedAt: new Date() }),
      };
    } catch (error) {
      const status =
        typeof error === 'object' && error !== null && 'status' in error
          ? ((error as { status?: number }).status ?? null)
          : null;
      lastError = error instanceof Error ? error.message : String(error);

      const canRetry = attemptNumber < retries && isRetryable(status);
      logger.debug(
        { sourceId, url, attempt: attemptNumber + 1, err: lastError, willRetry: canRetry },
        'External fetch attempt failed',
      );

      if (!canRetry) {
        break;
      }
      // Exponential backoff with a small jitter so retries do not synchronise.
      await sleep(250 * 2 ** attemptNumber + Math.floor(Math.random() * 150));
    }
  }

  void recordHealth(sourceId, false, lastError);

  if (cacheKey && allowStale) {
    const stale = await cacheGetStale<T>(cacheKey);
    if (stale) {
      const ageMinutes = Math.round((Date.now() - stale.fetchedAt.getTime()) / 60_000);
      return {
        ok: true,
        value: stale.value,
        source: buildSourceRef({
          id: sourceId,
          status: 'cached',
          retrievedAt: stale.fetchedAt,
          note: `${explainFailure(sourceId, lastError)} Showing the last successful fetch from ${ageMinutes} minute(s) ago.`,
        }),
      };
    }
  }

  return {
    ok: false,
    error: lastError,
    source: buildSourceRef({
      id: sourceId,
      status: 'unavailable',
      retrievedAt: null,
      note: explainFailure(sourceId, lastError),
    }),
  };
}

/** Builds a query string, dropping undefined values. */
export function buildUrl(
  base: string,
  params: Record<string, string | number | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      search.set(key, String(value));
    }
  }
  const queryString = search.toString();
  return queryString.length > 0 ? `${base}?${queryString}` : base;
}
