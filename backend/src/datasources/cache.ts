import { query } from '../db/pool';
import { logger } from '../utils/logger';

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

/** Bounded so a long-running process cannot grow without limit. */
const MAX_MEMORY_ENTRIES = 500;

export interface CacheHit<T> {
  value: T;
  fetchedAt: Date;
  stale: boolean;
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
    return { value: local.payload as T, fetchedAt: new Date(local.fetchedAt), stale: false };
  }

  try {
    const { rows } = await query<{ payload: T; fetched_at: Date; expires_at: Date }>(
      'SELECT payload, fetched_at, expires_at FROM external_cache WHERE cache_key = $1',
      [key],
    );
    const row = rows[0];
    if (!row) {
      return null;
    }
    const stale = row.expires_at.getTime() <= now;
    if (!stale) {
      memory.set(key, {
        payload: row.payload,
        fetchedAt: row.fetched_at.getTime(),
        expiresAt: row.expires_at.getTime(),
      });
      pruneMemory();
    }
    return stale ? null : { value: row.payload, fetchedAt: row.fetched_at, stale: false };
  } catch (error) {
    // A cache miss must never break a request.
    logger.debug({ err: error, key }, 'Cache read failed');
    return null;
  }
}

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

  try {
    const { rows } = await query<{ payload: T; fetched_at: Date; expires_at: Date }>(
      'SELECT payload, fetched_at, expires_at FROM external_cache WHERE cache_key = $1',
      [key],
    );
    const row = rows[0];
    return row
      ? {
          value: row.payload,
          fetchedAt: row.fetched_at,
          stale: row.expires_at.getTime() <= Date.now(),
        }
      : null;
  } catch (error) {
    logger.debug({ err: error, key }, 'Stale cache read failed');
    return null;
  }
}

export async function cacheSet(
  key: string,
  sourceId: string,
  payload: unknown,
  ttlSeconds: number,
): Promise<void> {
  const now = Date.now();
  memory.set(key, { payload, fetchedAt: now, expiresAt: now + ttlSeconds * 1000 });
  pruneMemory();

  try {
    await query(
      `INSERT INTO external_cache (cache_key, source_id, payload, fetched_at, expires_at)
       VALUES ($1, $2, $3::jsonb, now(), now() + make_interval(secs => $4))
       ON CONFLICT (cache_key) DO UPDATE
         SET payload = EXCLUDED.payload,
             source_id = EXCLUDED.source_id,
             fetched_at = EXCLUDED.fetched_at,
             expires_at = EXCLUDED.expires_at`,
      [key, sourceId, JSON.stringify(payload), ttlSeconds],
    );
  } catch (error) {
    // Memory tier still holds the value; persistence is best-effort.
    logger.debug({ err: error, key }, 'Cache write failed');
  }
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
}
