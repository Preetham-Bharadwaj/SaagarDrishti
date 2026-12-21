import type { QueryResultRow } from 'pg';

import { query } from './pool';
import { sandbox } from './sandbox';
import { noteTiming } from '../utils/turnTiming';

/**
 * Reads of the reference geography: harbours, the coastline and the maritime
 * zones. They change only when somebody runs a seed or imports a zone file, yet
 * one question asks about the same points many times over, and each asking is a
 * round trip to a hosted database.
 *
 * The same statement with the same values is therefore answered from memory
 * for a while. The spatial work itself stays in PostGIS. Never for alerts,
 * community data, sessions or anything else that changes by itself.
 */
const KEPT_MS = process.env.NODE_ENV === 'test' ? 0 : 10 * 60_000;
/** "Nothing there" may only mean that the data is still being loaded. */
const EMPTY_KEPT_MS = Math.min(KEPT_MS, 30_000);
/** How much longer the rows serve while they are read again. */
const SERVED_OLD_MS = 60 * 60_000;
const RETRY_MS = 60_000;
const KEPT = 500;

interface Entry {
  /** Set once read. Past it the rows still serve, while newer ones are read. */
  until: number;
  rows: Promise<QueryResultRow[]>;
}
const held = new Map<string, Entry>();

export function forgetReference(): void {
  held.clear();
}

export async function referenceQuery<T extends QueryResultRow>(
  text: string,
  params: ReadonlyArray<unknown> = [],
  keptMs = KEPT_MS,
): Promise<{ rows: T[] }> {
  // Invented areas are never kept, and the kept ones are not the invented ones.
  if (sandbox()) return query<T>(text, params);
  const key = `${text}\n${JSON.stringify(params)}`;
  const known = held.get(key);
  if (known && known.until > Date.now()) {
    const startedAt = Date.now();
    const rows = await known.rows;
    noteTiming('sql', 'reference', 'memory', startedAt);
    return { rows: rows as T[] };
  }
  if (known && keptMs > 0 && known.until + SERVED_OLD_MS > Date.now()) {
    // Nobody waits for a coastline that has not moved: read it again beside.
    known.until = Date.now() + RETRY_MS;
    void read<T>(key, text, params, keptMs).catch(() => undefined);
    return { rows: (await known.rows) as T[] };
  }
  return read<T>(key, text, params, keptMs);
}

async function read<T extends QueryResultRow>(
  key: string,
  text: string,
  params: ReadonlyArray<unknown>,
  keptMs: number,
): Promise<{ rows: T[] }> {
  const before = held.get(key);
  const rows = query<T>(text, params).then((result) => result.rows);
  // Shared while it is being read, whatever comes of it.
  const entry: Entry = { until: Number.POSITIVE_INFINITY, rows };
  if (!before) {
    held.set(key, entry);
    const oldest = held.keys().next().value;
    if (held.size > KEPT && oldest !== undefined) held.delete(oldest);
  }
  try {
    const found = await rows;
    entry.until = Date.now() + (found.length > 0 ? keptMs : Math.min(keptMs, EMPTY_KEPT_MS));
    held.delete(key);
    held.set(key, entry);
    return { rows: found };
  } catch (error) {
    // A failure is never remembered.
    if (held.get(key) === entry) held.delete(key);
    throw error;
  }
}
