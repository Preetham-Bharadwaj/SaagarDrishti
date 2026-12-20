import { query } from '../db/pool';
import { logger } from '../utils/logger';
import { packJson, unpackJson } from '../utils/packed';

/**
 * Two-tier cache.
 *
 * Tier 1 is an in-process map: free, and absorbs the repeated lookups a single
 * multi-agent run produces. Tier 2 is the `external_cache` table, which
 * survives restarts and is shared across instances, so a cold deploy does not
 * hammer IMD or INCOIS.
 *
 * `getStale` is what makes the platform resilient: when a provider is down the
 * agents ask for the expired entry rather than inventing a value, and the
 * answer is labelled `cached` with its true age.
 */

interface MemoryEntry {
  payload: unknown;
  fetchedAt: number;
  expiresAt: number;
}

const memory = new Map<string, MemoryEntry>();

/**
 * How long a question waits for the stored copy. A hosted database is a round
 * trip away, and a large entry has taken over half a minute on a slow line:
 * longer than asking the provider itself. A copy that arrives later is still
 * kept in memory for the next question.
 */
const STORED_WAIT_MS = 1_500;
/** The expired copy is the last resort, so it is worth waiting a little longer for. */
const STALE_WAIT_MS = 5_000;

/**
 * A stored copy larger than this is left where it is while somebody waits: on a
 * slow line it also holds up every other read. Everything written now is packed
 * and far smaller; this is for rows from before.
 */
const READABLE_BYTES = 12_000;

const failures = new Map<string, { until: number; error: string }>();

/**
 * A provider that has just failed is not waited for again by the next question,
 * or by the next agent of the same one. It is reported as failed all the same.
 */
export function rememberFailure(key: string, error: string, forMs: number): void {
  if (failures.size >= MAX_MEMORY_ENTRIES * 4) failures.clear();
  failures.set(key, { until: Date.now() + forMs, error });
}

export function recentFailure(key: string): string | null {
  const failure = failures.get(key);
  if (failure && failure.until <= Date.now()) failures.delete(key);
  return failure && failure.until > Date.now() ? failure.error : null;
}

async function inTime<T>(work: Promise<T | null>, limitMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), limitMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Bounded so a long-running process cannot grow without limit. */
const MAX_MEMORY_ENTRIES = 500;

export interface CacheHit<T> {
  value: T;
  fetchedAt: Date;
  stale: boolean;
  /** Which tier it came from, for the timings. */
  tier?: 'memory' | 'stored';
}

function pruneMemory(): void {
  if (memory.size <= MAX_MEMORY_ENTRIES) {
    return;
  }
  const entries = [...memory.entries()].sort((a, b) => a[1].fetchedAt - b[1].fetchedAt);
  for (const [key] of entries.slice(0, memory.size - MAX_MEMORY_ENTRIES)) {
    memory.delete(key);
  }
}

export async function cacheGet<T>(key: string): Promise<CacheHit<T> | null> {
  const now = Date.now();
  const local = memory.get(key);
  if (local && local.expiresAt > now) {
    return {
      value: local.payload as T,
      fetchedAt: new Date(local.fetchedAt),
      stale: false,
      tier: 'memory',
    };
  }
  return inTime(readStored<T>(key), STORED_WAIT_MS);
}

async function readStored<T>(key: string): Promise<CacheHit<T> | null> {
  const now = Date.now();
  try {
    const { rows } = await query<{ payload: T; fetched_at: Date; expires_at: Date }>(
      `SELECT payload, fetched_at, expires_at FROM external_cache
        WHERE cache_key = $1 AND pg_column_size(payload) <= ${READABLE_BYTES}`,
      [key],
    );
    const row = rows[0];
    if (!row) {
      return null;
    }
    const payload = unpackJson<T>(row.payload);
    const stale = row.expires_at.getTime() <= now;
    // It may arrive after the provider has answered: the newer one stays.
    if (!stale && (memory.get(key)?.fetchedAt ?? 0) < row.fetched_at.getTime()) {
      memory.set(key, {
        payload,
        fetchedAt: row.fetched_at.getTime(),
        expiresAt: row.expires_at.getTime(),
      });
      pruneMemory();
    }
    return stale
      ? null
      : { value: payload, fetchedAt: row.fetched_at, stale: false, tier: 'stored' };
  } catch (error) {
    // A cache miss must never break a request.
    logger.debug({ err: error, key }, 'Cache read failed');
    return null;
  }
}

/**
 * Many entries at once: one round trip to the database instead of one for each
 * forecast cell along a route. Keys with nothing current are left out.
 */
export async function cacheGetMany<T>(keys: readonly string[]): Promise<Map<string, CacheHit<T>>> {
  const now = Date.now();
  const found = new Map<string, CacheHit<T>>();
  const unknown: string[] = [];
  for (const key of keys) {
    const local = memory.get(key);
    if (local && local.expiresAt > now) {
      found.set(key, {
        value: local.payload as T,
        fetchedAt: new Date(local.fetchedAt),
        stale: false,
        tier: 'memory',
      });
    } else unknown.push(key);
  }
  if (unknown.length === 0) return found;
  const stored = query<{ cache_key: string; payload: T; fetched_at: Date; expires_at: Date }>(
    `SELECT cache_key, payload, fetched_at, expires_at FROM external_cache
      WHERE cache_key = ANY($1::text[]) AND expires_at > now()
        AND pg_column_size(payload) <= ${READABLE_BYTES}`,
    [unknown],
  )
    .then(({ rows: packed }) => {
      const rows = packed.map((row) => ({ ...row, payload: unpackJson<T>(row.payload) }));
      for (const row of rows) {
        if ((memory.get(row.cache_key)?.fetchedAt ?? 0) >= row.fetched_at.getTime()) continue;
        memory.set(row.cache_key, {
          payload: row.payload,
          fetchedAt: row.fetched_at.getTime(),
          expiresAt: row.expires_at.getTime(),
        });
      }
      pruneMemory();
      return rows;
    })
    .catch((error: unknown) => {
      logger.debug({ err: error }, 'Cache read failed');
      return null;
    });
  for (const row of (await inTime(stored, STORED_WAIT_MS)) ?? []) {
    found.set(row.cache_key, {
      value: row.payload,
      fetchedAt: row.fetched_at,
      stale: false,
      tier: 'stored',
    });
  }
  return found;
}

/** Stored copies are written one after the other, so that a burst of them never
 *  takes the connections an answer is waiting for. */
let writing: Promise<unknown> = Promise.resolve();

/** Returns an entry even when expired, so a dead provider still yields an answer. */
export async function cacheGetStale<T>(key: string): Promise<CacheHit<T> | null> {
  const local = memory.get(key);
  if (local) {
    return {
      value: local.payload as T,
      fetchedAt: new Date(local.fetchedAt),
      stale: local.expiresAt <= Date.now(),
    };
  }
  return inTime(readExpired<T>(key), STALE_WAIT_MS);
}

async function readExpired<T>(key: string): Promise<CacheHit<T> | null> {
  try {
    const { rows } = await query<{ payload: T; fetched_at: Date; expires_at: Date }>(
      'SELECT payload, fetched_at, expires_at FROM external_cache WHERE cache_key = $1',
      [key],
    );
    const row = rows[0];
    return row
      ? {
          value: unpackJson<T>(row.payload),
          fetchedAt: row.fetched_at,
          stale: row.expires_at.getTime() <= Date.now(),
        }
      : null;
  } catch (error) {
    logger.debug({ err: error, key }, 'Stale cache read failed');
    return null;
  }
}

/**
 * Keeps a value. It is in memory at once; the promise is the stored copy,
 * which an answer has no reason to wait for. `persist: false` is for a value
 * that is already stored elsewhere.
 */
export async function cacheSet(
  key: string,
  sourceId: string,
  payload: unknown,
  ttlSeconds: number,
  { persist = true }: { persist?: boolean } = {},
): Promise<void> {
  const now = Date.now();
  failures.delete(key);
  memory.set(key, { payload, fetchedAt: now, expiresAt: now + ttlSeconds * 1000 });
  pruneMemory();
  if (!persist) return;

  const write = writing.then(() =>
    query(
      `INSERT INTO external_cache (cache_key, source_id, payload, fetched_at, expires_at)
       VALUES ($1, $2, $3::jsonb, now(), now() + make_interval(secs => $4))
       ON CONFLICT (cache_key) DO UPDATE
         SET payload = EXCLUDED.payload,
             source_id = EXCLUDED.source_id,
             fetched_at = EXCLUDED.fetched_at,
             expires_at = EXCLUDED.expires_at`,
      [key, sourceId, packJson(payload), ttlSeconds],
    ),
  );
  // Memory tier still holds the value; persistence is best-effort.
  writing = write.catch((error: unknown) =>
    logger.debug({ err: error, key }, 'Cache write failed'),
  );
  await writing;
}

/** Removes expired rows. Called by the alert poller so the table cannot grow unbounded. */
export async function cachePrune(): Promise<number> {
  try {
    const result = await query(
      "DELETE FROM external_cache WHERE expires_at < now() - interval '7 days'",
    );
    return result.rowCount ?? 0;
  } catch (error) {
    logger.debug({ err: error }, 'Cache prune failed');
    return 0;
  }
}

/** Test seam. */
export function clearMemoryCache(): void {
  memory.clear();
  failures.clear();
}
