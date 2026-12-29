import type { SourceReason, SourceRef } from '@saagardrishti/shared';

import { cacheGet, cacheGetStale, cacheSet, recentFailure, rememberFailure } from './cache';
import { buildSourceRef, SOURCE_DEFINITIONS, type SourceId } from './sourceRegistry';
import { env } from '../config/env';
import { query } from '../db/pool';
import { takeForecasts } from '../utils/forecastAllowance';
import { logger } from '../utils/logger';
import { noteTiming } from '../utils/turnTiming';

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
  /** Keeps a copy at least until the reply's own `Expires`, for a source whose terms ask it. */
  untilExpires?: boolean;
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
  /**
   * How long the caller waits. After that the copy kept from before is used,
   * labelled as old, or the source counts as unread; the request itself goes on,
   * so that the next question finds what it brought.
   */
  patienceMs?: number;
  /** For a background refresh: asks even while the kept copy is still good. */
  refresh?: boolean;
  /** False when the caller stores the value itself. Default true. */
  persist?: boolean;
  /**
   * True when this source needs an account that this server has not been given.
   * It is then not asked at all: it would only refuse, and cost the answer a
   * wait. A copy kept from before is still used, and labelled as old.
   */
  locked?: boolean;
  /** For a background refresh: asks even a provider that has just failed. */
  insist?: boolean;
  /**
   * The same document by another way, asked when the source's own server does not
   * answer at all. A source that answers, even with a refusal, is not asked there.
   */
  otherWay?: string | null;
  /** For a source with a daily allowance: how many places this asks it about. */
  places?: number;
  /** Uses only a copy already held: the source has just been found out of reach. */
  heldOnly?: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * How each source has been doing, for the dashboard. Counted here and written
 * every few seconds: a question reads a dozen forecasts, and none of them
 * should take a database connection from the answer to say that it went well.
 */
const HEALTH_FLUSH_MS = 5_000;
const tally = new Map<SourceId, { ok: number; failed: number; error: string | null }>();
let flushing: NodeJS.Timeout | null = null;

function recordHealth(sourceId: SourceId, ok: boolean, error?: string): void {
  const counted = tally.get(sourceId) ?? { ok: 0, failed: 0, error: null };
  if (ok) counted.ok += 1;
  else {
    counted.failed += 1;
    counted.error = error?.slice(0, 500) ?? null;
  }
  tally.set(sourceId, counted);
  if (flushing === null) {
    flushing = setTimeout(() => {
      flushing = null;
      void writeHealth();
    }, HEALTH_FLUSH_MS);
    flushing.unref();
  }
}

async function writeHealth(): Promise<void> {
  const counts = [...tally];
  tally.clear();
  for (const [sourceId, { ok, failed, error }] of counts) {
    const { name, url } = SOURCE_DEFINITIONS[sourceId];
    try {
      await query(
        `INSERT INTO source_health (source_id, name, url, last_success_at, last_error_at, last_error,
                                    success_count, failure_count)
         VALUES ($1, $2, $3,
                 CASE WHEN $4::int > 0 THEN now() END,
                 CASE WHEN $5::int > 0 THEN now() END, $6, $4::int, $5::int)
         ON CONFLICT (source_id) DO UPDATE
           SET last_success_at = COALESCE(EXCLUDED.last_success_at, source_health.last_success_at),
               last_error_at   = COALESCE(EXCLUDED.last_error_at, source_health.last_error_at),
               last_error      = COALESCE(EXCLUDED.last_error, source_health.last_error),
               success_count   = source_health.success_count + EXCLUDED.success_count,
               failure_count   = source_health.failure_count + EXCLUDED.failure_count`,
        [sourceId, name, url, ok, failed, error],
      );
    } catch (dbError) {
      logger.debug({ err: dbError, sourceId }, 'Could not record source health');
    }
  }
}

/**
 * Why a source was not read, as a fixed code and a plain sentence. Both reach
 * the reader, so neither holds an address, a status line, a setting or anything
 * else that is ours to fix: those are in the server's log.
 */
export function whyUnread(message: string): { reason: SourceReason; note: string } {
  if (message === LOCKED || /HTTP 401|HTTP 403/.test(message)) {
    return { reason: 'access', note: 'We cannot read this source at the moment.' };
  }
  if (/HTTP 429/.test(message)) {
    return { reason: 'busy', note: 'This source is busy. Try again in a few minutes.' };
  }
  if (/timed out|timeout|ETIMEDOUT|aborted/i.test(message)) {
    return { reason: 'slow', note: 'This source did not answer in time.' };
  }
  return { reason: 'unreachable', note: 'This source could not be reached.' };
}

/** What a failed request leaves behind besides its message. For the server's log alone. */
interface Failure {
  status: number | null;
  /** Why nothing came back (ECONNRESET, a certificate): "fetch failed" does not say. */
  cause?: string;
  /** The service's own words. With a 429 they name the limit that was hit. */
  said?: string;
  /** What it answered to "when may I ask again?". */
  retryAfter?: string;
}
/** Enough of a reply to read the reason in it, and not a whole error page. */
const SAID_MAX = 300;

function failureOf(error: unknown): Failure {
  if (!(error instanceof Error)) return { status: null };
  const { status, said, retryAfter } = error as Error & Partial<Failure>;
  const { code, message } = (error.cause ?? {}) as { code?: unknown; message?: unknown };
  const cause = code || message;
  return {
    status: status ?? null,
    ...(cause ? { cause: String(cause).slice(0, SAID_MAX) } : {}),
    ...(said ? { said } : {}),
    ...(retryAfter ? { retryAfter } : {}),
  };
}

/** A limit counted by the minute or longer: it is still there half a second later. */
const LONG_LIMIT = /minute|hour|\bda(?:y|ily)\b|tomorrow/i;

/** True for conditions where another attempt could plausibly succeed. */
function isRetryable({ status, said = '', retryAfter }: Failure): boolean {
  if (status === null) {
    return true; // network error or timeout
  }
  if (status === 429) return !LONG_LIMIT.test(said) && !(Number(retryAfter) > 1);
  // 401/403 will not change on a retry; retrying only wastes the user's time.
  return status === 408 || status >= 500;
}

async function attempt(
  url: string,
  headers: Record<string, string> | undefined,
  as: 'json' | 'text',
  timeoutMs: number,
): Promise<{ body: unknown; expires: string | null }> {
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'SaagarDrishti/1.0 (marine advisory platform)',
      Accept: as === 'json' ? 'application/json' : 'application/xml, text/xml, text/plain, */*',
      ...headers,
    },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const said = await response.text().catch(() => '');
    throw Object.assign(new Error(`HTTP ${response.status} ${response.statusText}`), {
      status: response.status,
      said: said.replace(/\s+/g, ' ').trim().slice(0, SAID_MAX),
      retryAfter: response.headers.get('retry-after') ?? undefined,
    });
  }

  const expires = response.headers.get('expires');

  // 204 No Content is a real answer (GDACS: "no events"), not a broken body.
  // Parsers receive null and decide; every parser but GDACS's rejects it.
  if (response.status === 204) {
    return { body: as === 'text' ? '' : null, expires };
  }

  const text = await response.text();
  if (as === 'text') {
    return { body: text, expires };
  }

  try {
    return { body: JSON.parse(text) as unknown, expires };
  } catch {
    throw new Error('Provider returned a body that is not valid JSON');
  }
}

/** How long a failure is believed (`rememberFailure`). A missing key does not heal itself. */
const REFUSED_MS = 10 * 60_000;
const FAILED_MS = 45_000;
/** How long a server that did not answer is left alone, when there is another way. */
const DIRECT_MS = 10 * 60_000;
const LOCKED = 'no credentials are configured';
/** Worded as the refusal it stands in for: nobody's request goes out. */
const ALLOWANCE_USED = "HTTP 429 this visitor's share of the day is used";
/** A source that cannot be asked: its account is not set up. */
export const isLockedError = (message: string): boolean => message === LOCKED;

/** The source answered, but not with something its parser could read. */
const UNREADABLE = 'Unreadable data: ';
export const isUnreadableError = (message: string): boolean => message.startsWith(UNREADABLE);
/** Said once per source, not once per question. */
const lockedSaid = new Set<SourceId>();
/** Requests on their way, so that agents asking the same thing share one. */
const inFlight = new Map<string, Promise<FetchOutcome<unknown>>>();

export async function fetchJson<T>(options: FetchJsonOptions<T>): Promise<FetchOutcome<T>> {
  const { sourceId, cacheKey, patienceMs } = options;
  const asked = fetchShared(options);
  if (patienceMs === undefined) return asked;
  const startedAt = Date.now();
  let timer: NodeJS.Timeout | undefined;
  const first = await Promise.race([
    asked,
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), patienceMs);
    }),
  ]);
  clearTimeout(timer);
  if (first) return first;
  noteTiming('provider', sourceId, 'failed', startedAt);
  return keptOrUnread(sourceId, cacheKey, 'timed out');
}

/** The copy kept from before, labelled as old; or the source, as unread. */
async function keptOrUnread<T>(
  sourceId: SourceId,
  cacheKey: string | undefined,
  error: string,
): Promise<FetchOutcome<T>> {
  const why = whyUnread(error);
  const stale = cacheKey ? await cacheGetStale<T>(cacheKey) : null;
  return stale
    ? {
        ok: true,
        value: stale.value,
        source: buildSourceRef({
          id: sourceId,
          status: 'cached',
          retrievedAt: stale.fetchedAt,
          reason: why.reason,
          note: `${why.note} This is the copy we read before.`,
        }),
      }
    : unread(sourceId, error);
}

function unread(
  sourceId: SourceId,
  error: string,
): { ok: false; error: string; source: ReturnType<typeof buildSourceRef> } {
  return {
    ok: false,
    error,
    source: buildSourceRef({
      id: sourceId,
      status: 'unavailable',
      retrievedAt: null,
      ...whyUnread(error),
    }),
  };
}

function fetchShared<T>(options: FetchJsonOptions<T>): Promise<FetchOutcome<T>> {
  const { cacheKey } = options;
  if (!cacheKey) return fetchOnce(options);
  const key = options.insist ? `${cacheKey}:insist` : cacheKey;
  const running = inFlight.get(key) as Promise<FetchOutcome<T>> | undefined;
  if (running) {
    const startedAt = Date.now();
    return running.finally(() => noteTiming('provider', options.sourceId, 'shared', startedAt));
  }
  const work = fetchOnce(options).finally(() => inFlight.delete(key));
  inFlight.set(key, work);
  return work;
}

async function fetchOnce<T>(options: FetchJsonOptions<T>): Promise<FetchOutcome<T>> {
  const {
    sourceId,
    url,
    cacheKey,
    ttlSeconds = env.fetching.cacheTtlSeconds,
    untilExpires = false,
    as = 'json',
    parse,
    headers,
    allowStale = true,
    timeoutMs = env.fetching.timeoutMs,
    retries = env.fetching.retries,
    persist = true,
    insist = false,
    refresh = false,
    locked = false,
    otherWay = null,
    heldOnly = false,
    places = 0,
  } = options;
  const startedAt = Date.now();

  // Looked up once already: nothing is stored, and nothing can be fetched.
  const nothingHeld = `${cacheKey}:nothing-held`;
  if (locked && cacheKey && recentFailure(nothingHeld)) {
    noteTiming('provider', sourceId, 'skipped', startedAt);
    return unread(sourceId, LOCKED);
  }

  if (cacheKey && !refresh) {
    const hit = await cacheGet<T>(cacheKey);
    if (hit) {
      noteTiming('provider', sourceId, hit.tier ?? 'stored', startedAt);
      return {
        ok: true,
        value: hit.value,
        source: buildSourceRef({ id: sourceId, status: 'live', retrievedAt: hit.fetchedAt }),
      };
    }
  }

  if (locked && !lockedSaid.has(sourceId)) {
    lockedSaid.add(sourceId);
    logger.warn({ sourceId }, 'Not asking this source: its credentials are not configured');
    recordHealth(sourceId, false, LOCKED);
  }
  const failure = locked
    ? LOCKED
    : heldOnly
      ? 'not asked: the source is out of reach'
      : ((cacheKey && !insist ? recentFailure(cacheKey) : null) ??
        (places > 0 && !takeForecasts(places) ? ALLOWANCE_USED : null));
  const skip = failure !== null;
  let lastError = failure ?? 'Unknown error';
  let lastFailure: Failure = { status: null };
  const noAnswer = `${new URL(url).host}:no-answer`;
  let address = otherWay && recentFailure(noAnswer) ? otherWay : url;

  for (let attemptNumber = 0; !skip && attemptNumber <= retries; attemptNumber += 1) {
    try {
      const { body, expires } = await attempt(address, headers, as, timeoutMs);
      let value: T;
      try {
        value = parse(body);
      } catch (parseError) {
        // Marked, and not retried: the same text would be read the same way.
        throw Object.assign(
          new Error(
            UNREADABLE + (parseError instanceof Error ? parseError.message : String(parseError)),
          ),
          { status: 422 },
        );
      }

      if (cacheKey) {
        // Not waited for: it is in memory already, and the stored copy is for later.
        const stated = untilExpires ? (Date.parse(expires ?? '') - Date.now()) / 1000 : 0;
        const keepFor = Math.ceil(Math.max(ttlSeconds, stated || 0));
        void cacheSet(cacheKey, sourceId, value, keepFor, { persist });
      }
      recordHealth(sourceId, true);
      noteTiming('provider', sourceId, 'network', startedAt);

      return {
        ok: true,
        value,
        source: buildSourceRef({ id: sourceId, status: 'live', retrievedAt: new Date() }),
      };
    } catch (error) {
      lastFailure = failureOf(error);
      const { status } = lastFailure;
      lastError = error instanceof Error ? error.message : String(error);

      if (otherWay && address === url && status === null) {
        // Not a word from the server: the other way is asked at once, with its
        // own attempts, and first for the next documents.
        logger.info(
          { sourceId, reason: lastError, cause: lastFailure.cause },
          'A source did not answer; asking for it by the other way',
        );
        rememberFailure(noAnswer, lastError, DIRECT_MS);
        address = otherWay;
        attemptNumber = -1;
        continue;
      }

      const canRetry = attemptNumber < retries && isRetryable(lastFailure);
      logger.debug(
        { sourceId, url: address, attempt: attemptNumber + 1, err: lastError, willRetry: canRetry },
        'External fetch attempt failed',
      );

      if (!canRetry) {
        if (cacheKey) {
          // A limit of the minute or longer: asking again soon only adds to it.
          const limited = status === 429 && !isRetryable(lastFailure);
          const refused = status === 401 || status === 403 || limited;
          rememberFailure(cacheKey, lastError, refused ? REFUSED_MS : FAILED_MS);
        }
        break;
      }
      // Exponential backoff with a small jitter so retries do not synchronise.
      await sleep(250 * 2 ** attemptNumber + Math.floor(Math.random() * 150));
    }
  }

  noteTiming('provider', sourceId, skip ? 'skipped' : 'failed', startedAt);
  if (!skip) {
    recordHealth(sourceId, false, lastError);
    const { cause, said, retryAfter } = lastFailure;
    logger.warn(
      { sourceId, reason: lastError, cause, said, retryAfter, ...(address !== url && { address }) },
      'A source could not be read',
    );
  }

  if (!cacheKey || !allowStale) return unread(sourceId, lastError);
  const kept = await keptOrUnread<T>(sourceId, cacheKey, lastError);
  if (!kept.ok && locked) rememberFailure(nothingHeld, LOCKED, REFUSED_MS);
  return kept;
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
