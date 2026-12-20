import { AsyncLocalStorage } from 'node:async_hooks';

import { env } from '../config/env';

/**
 * Where the time of one question went: what was asked of the database, of each
 * provider and of a model, and whether it came from a cache. Labels are fixed
 * names (a table, a source id). Never a question, a position, a URL or a key.
 * Development only: nothing is measured when NODE_ENV is production.
 */
export type TimedKind = 'sql' | 'provider' | 'model';
export type TimedOutcome =
  'network' | 'memory' | 'stored' | 'shared' | 'stale' | 'skipped' | 'failed' | 'ok';

interface Entry {
  kind: TimedKind;
  label: string;
  outcome: TimedOutcome;
  ms: number;
  /** What the database sent back, as JSON: near enough to find a heavy one. */
  bytes: number;
}

interface Turn {
  startedAt: number;
  entries: Entry[];
  stages: Record<string, { at: number; ms: number; n: number }>;
}

export const MEASURING = !env.isProduction;

const store = new AsyncLocalStorage<Turn>();

export function withTiming<T>(work: () => Promise<T>): Promise<T> {
  return MEASURING ? store.run({ startedAt: Date.now(), entries: [], stages: {} }, work) : work();
}

/** Names one step of a turn: when it first began, and how long it took in all. */
export async function stage<T>(label: string, work: () => Promise<T> | T): Promise<T> {
  const turn = store.getStore();
  if (!turn) return work();
  const startedAt = Date.now();
  const seen = (turn.stages[label] ??= { at: startedAt - turn.startedAt, ms: 0, n: 0 });
  try {
    return await work();
  } finally {
    seen.n += 1;
    seen.ms += Date.now() - startedAt;
  }
}

export function noteTiming(
  kind: TimedKind,
  label: string,
  outcome: TimedOutcome,
  startedAt: number,
  bytes = 0,
): void {
  store.getStore()?.entries.push({ kind, label, outcome, ms: Date.now() - startedAt, bytes });
}

export interface TimingSummary {
  sqlQueries: number;
  sqlMs: number;
  sqlKb: number;
  cacheHits: number;
  networkCalls: number;
  modelCalls: number;
  /** "open-meteo-marine network": how often, all together and the slowest. */
  by: Record<string, { n: number; ms: number; max: number; kb?: number }>;
  /** Start and length of each step, in ms from the question. */
  stages: Turn['stages'];
}

/** Times add up over parallel work, so the sums are larger than the wait. */
export function timingSummary(): TimingSummary {
  const entries = store.getStore()?.entries ?? [];
  const by: TimingSummary['by'] = {};
  for (const { kind, label, outcome, ms, bytes } of entries) {
    const key =
      kind === 'sql'
        ? `sql ${label}${outcome === 'memory' ? ' memory' : ''}`
        : `${label} ${outcome}`;
    const seen = (by[key] ??= { n: 0, ms: 0, max: 0 });
    seen.n += 1;
    seen.ms += ms;
    seen.max = Math.max(seen.max, ms);
    if (bytes > 0) seen.kb = Math.round((seen.kb ?? 0) * 10 + bytes / 100) / 10;
  }
  const sql = entries.filter(({ kind, outcome }) => kind === 'sql' && outcome !== 'memory');
  const provider = entries.filter(({ kind }) => kind === 'provider');
  return {
    sqlQueries: sql.length,
    sqlMs: sql.reduce((sum, { ms }) => sum + ms, 0),
    sqlKb: Math.round(sql.reduce((sum, { bytes }) => sum + bytes, 0) / 1000),
    cacheHits: provider.filter(({ outcome }) =>
      ['memory', 'stored', 'shared', 'stale'].includes(outcome),
    ).length,
    networkCalls: provider.filter(({ outcome }) => outcome === 'network' || outcome === 'failed')
      .length,
    modelCalls: entries.filter(({ kind }) => kind === 'model').length,
    by,
    stages: store.getStore()?.stages ?? {},
  };
}
