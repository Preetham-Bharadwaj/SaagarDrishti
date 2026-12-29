import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/db/pool', () => ({ query: vi.fn().mockResolvedValue({ rows: [] }) }));

import {
  fetchCoastalBulletins,
  fetchCyclonesWithFallback,
  fetchGdacsCyclones,
  fetchPfzAdvisories,
  fetchPortWarnings,
  fetchSeaAreaBulletins,
} from '../src/datasources';
import { cacheGetMany, cacheSet, clearMemoryCache } from '../src/datasources/cache';
import { fetchJson } from '../src/datasources/httpClient';
import { env } from '../src/config/env';
import { query } from '../src/db/pool';
import { referenceQuery } from '../src/db/referenceQuery';
import { onAllowance } from '../src/utils/forecastAllowance';
import { logger } from '../src/utils/logger';
import { packJson, unpackJson } from '../src/utils/packed';

/** What the orchestrator gives one agent (see `orchestrator/graph.ts`). */
const AGENT_LIMIT_MS = 30_000;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a warning feed that never answers', () => {
  it('gives up in time for the forecast read beside it, and says it was not read', async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new Error('timed out')), ms);
      return controller.signal;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, { signal }: RequestInit) =>
          new Promise((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(signal.reason as Error));
          }),
      ),
    );
    const done = vi.fn();
    const both = Promise.all([
      fetchSeaAreaBulletins(),
      fetchCyclonesWithFallback({ latitude: 13, longitude: 80 }),
    ]).then((result) => {
      done();
      return result;
    });
    await vi.advanceTimersByTimeAsync(AGENT_LIMIT_MS - 1_000);
    expect(done).toHaveBeenCalled();
    const [bulletin, cyclones] = await both;
    expect(bulletin.ok).toBe(false);
    expect(cyclones.used.ok).toBe(false);
  });
});

/** Nothing of ours to fix may reach a fisherman. */
const FOR_DEVELOPERS =
  /api|key|credential|regist|http|config|setting|env|[A-Z]{2,}_[A-Z]|localhost|timeout|ECONN/i;

describe('a source this server has no account for', () => {
  it('is not asked at all, and says only that it was not read', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    vi.spyOn(env.sources, 'imdApiKey', 'get').mockReturnValue(null);
    vi.spyOn(env.sources, 'imdApiBase', 'get').mockReturnValue('https://api.imd.gov.in/public');
    const startedAt = Date.now();
    const read = await Promise.all([
      fetchSeaAreaBulletins(),
      fetchCoastalBulletins(),
      fetchPortWarnings(),
    ]);
    expect(Date.now() - startedAt).toBeLessThan(500);
    expect(fetched).not.toHaveBeenCalled();
    for (const { ok, source } of read) {
      // Never an empty list that would read as "no warnings".
      expect(ok).toBe(false);
      expect(source).toMatchObject({ status: 'unavailable', reason: 'access' });
      expect(source.note).not.toMatch(FOR_DEVELOPERS);
    }
  });

  it.each([
    ['HTTP 503 Service Unavailable', 'unreachable'],
    ['HTTP 429 Too Many Requests', 'busy'],
    ['The operation was aborted due to timeout', 'slow'],
    ['connect ECONNREFUSED 10.0.0.5:443', 'unreachable'],
  ])('words "%s" for a fisherman', async (message, reason) => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(message)));
    const { source } = await fetchJson({
      sourceId: 'open-meteo-marine',
      url: 'https://example.test/secret',
      parse: (raw) => raw,
      retries: 0,
    });
    expect(source.reason).toBe(reason);
    expect(source.note).not.toMatch(FOR_DEVELOPERS);
    expect(JSON.stringify(source)).not.toContain('secret');
  });
});

describe('a source that refuses, or cannot be reached', () => {
  /** What Open-Meteo sends with HTTP 429, for the limit of a day. */
  const DAILY = {
    error: true,
    reason: 'Daily API request limit exceeded. Please try again tomorrow.',
  };
  const read = (retries = 2) =>
    fetchJson({
      sourceId: 'open-meteo-forecast',
      url: 'https://example.test/secret',
      parse: (raw) => raw,
      retries,
    });
  const logged = () => vi.mocked(logger.warn).mock.calls.map(([fields]) => fields);

  it('writes down which limit was hit, and does not ask again at once', async () => {
    vi.spyOn(logger, 'warn');
    const fetched = vi.fn(
      async () =>
        new Response(JSON.stringify(DAILY), { status: 429, statusText: 'Too Many Requests' }),
    );
    vi.stubGlobal('fetch', fetched);
    const { ok, source } = await read();
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(logged()).toEqual([
      expect.objectContaining({
        sourceId: 'open-meteo-forecast',
        reason: 'HTTP 429 Too Many Requests',
        said: JSON.stringify(DAILY),
      }),
    ]);
    // That is for the server's log. The reader is told that it is busy, and no more.
    expect(ok).toBe(false);
    expect(source).toMatchObject({ status: 'unavailable', reason: 'busy' });
    expect(source.note).not.toMatch(FOR_DEVELOPERS);
    expect(JSON.stringify(source)).not.toMatch(/limit|tomorrow/i);
  });

  it('asks again after a 429 that names no long wait, and not before the time it gives', async () => {
    const refuse = (headers: Record<string, string>) => {
      const fetched = vi.fn(async () => new Response('slow down', { status: 429, headers }));
      vi.stubGlobal('fetch', fetched);
      return fetched;
    };
    const soon = refuse({});
    await read(1);
    expect(soon).toHaveBeenCalledTimes(2);

    vi.spyOn(logger, 'warn');
    const later = refuse({ 'retry-after': '60' });
    await read(1);
    expect(later).toHaveBeenCalledTimes(1);
    expect(logged()).toEqual([expect.objectContaining({ said: 'slow down', retryAfter: '60' })]);
  });

  it.each([
    [Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }), 'ECONNRESET'],
    [new Error('other side closed'), 'other side closed'],
  ])('writes down why nothing came back (%s)', async (cause, named) => {
    vi.spyOn(logger, 'warn');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed', { cause })));
    const { source } = await read(0);
    expect(logged()).toEqual([expect.objectContaining({ reason: 'fetch failed', cause: named })]);
    expect(source).toMatchObject({ status: 'unavailable', reason: 'unreachable' });
    expect(JSON.stringify(source)).not.toContain(named);
  });

  it('keeps a whole error page out of the log', async () => {
    vi.spyOn(logger, 'warn');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(`<html>\n\n${'x'.repeat(50_000)}</html>`, { status: 502 })),
    );
    await read(0);
    const [{ said }] = logged() as unknown as [{ said: string }];
    expect(said).toMatch(/^<html> x+$/);
    expect(said.length).toBeLessThanOrEqual(300);
  });
});

describe('what one question costs', () => {
  it('shares one request between agents that ask at the same time', async () => {
    clearMemoryCache();
    const fetched = vi.fn(async () => new Response('{"a":1}'));
    vi.stubGlobal('fetch', fetched);
    const once = () =>
      fetchJson({
        sourceId: 'open-meteo-marine',
        url: 'https://example.test/',
        cacheKey: 'same-place-same-hours',
        parse: (raw) => raw,
      });
    const read = await Promise.all([once(), once(), once()]);
    expect(read.every(({ ok }) => ok)).toBe(true);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('looks up the forecasts along a route in one query', async () => {
    clearMemoryCache();
    await cacheSet('held', 'open-meteo-marine', { waves: 1 }, 60, { persist: false });
    vi.mocked(query).mockClear();
    const found = await cacheGetMany(['held', 'b', 'c', 'd']);
    expect([...found.keys()]).toEqual(['held']);
    expect(query).toHaveBeenCalledTimes(1);
    expect(vi.mocked(query).mock.calls[0]?.[1]).toEqual([['b', 'c', 'd']]);
  });

  it('reads the same coastline once, and never remembers a failure', async () => {
    vi.mocked(query).mockClear().mockRejectedValueOnce(new Error('down'));
    await expect(referenceQuery('SELECT land', [1], 60_000)).rejects.toThrow('down');
    vi.mocked(query).mockResolvedValueOnce({ rows: [{ land: true }] } as never);
    expect((await referenceQuery('SELECT land', [1], 60_000)).rows).toEqual([{ land: true }]);
    expect((await referenceQuery('SELECT land', [1], 60_000)).rows).toEqual([{ land: true }]);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('does not wait out a slow INCOIS when a recent list is stored, and labels it', async () => {
    clearMemoryCache();
    vi.useFakeTimers();
    vi.spyOn(env.sources, 'incoisPfzWfsUrl', 'get').mockReturnValue('https://incois.test/ows');
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => undefined)),
    );
    const stored = new Date(Date.now() - 2 * 3_600_000);
    vi.mocked(query).mockImplementation(
      async (text: string) =>
        (text.includes('pfz_snapshots')
          ? {
              rows: [{ payload: { type: 'FeatureCollection', features: [] }, fetched_at: stored }],
            }
          : { rows: [] }) as never,
    );
    const asked = fetchPfzAdvisories(null);
    await vi.advanceTimersByTimeAsync(6_000);
    const { source, stored: fromStore } = await asked;
    expect(fromStore).toBe(true);
    expect(source).toMatchObject({ status: 'cached', reason: 'slow' });
    expect(source.retrievedAt).toBe(stored.toISOString());
  });
});

describe('a slow line to the database', () => {
  it('packs what it stores, and reads both that and older rows', () => {
    const value = {
      hours: Array.from({ length: 200 }, (_, n) => ({ n, waveHeightM: 1.2, ಅಲೆ: 'ü' })),
    };
    const packed = packJson(value);
    expect(packed.length).toBeLessThan(JSON.stringify(value).length / 4);
    expect(unpackJson(JSON.parse(packed))).toEqual(value);
    expect(unpackJson(value)).toBe(value);
    expect(packJson({ a: 1 })).toBe('{"a":1}');
  });

  it('reads a reference table again beside the question, not in front of it', async () => {
    const statement = 'SELECT name FROM coastal_features -- refreshed';
    vi.mocked(query).mockResolvedValueOnce({ rows: [{ name: 'old' }] } as never);
    const names = async () => (await referenceQuery<{ name: string }>(statement, [], 5)).rows;
    expect(await names()).toEqual([{ name: 'old' }]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    let arrive: (value: never) => void = () => undefined;
    vi.mocked(query).mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)) as never);
    // The new reading is on its way, and nobody waits for it.
    expect(await names()).toEqual([{ name: 'old' }]);
    arrive({ rows: [{ name: 'new' }] } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await names()).toEqual([{ name: 'new' }]);
  });

  it('looks for a kept copy of a locked source once, not with every question', async () => {
    clearMemoryCache();
    const locked = () =>
      fetchJson({
        sourceId: 'imd-cyclone',
        url: 'https://example.test/',
        cacheKey: 'locked-and-empty',
        parse: (raw) => raw,
        locked: true,
      });
    await locked();
    vi.mocked(query).mockClear();
    const again = await locked();
    expect(query).not.toHaveBeenCalled();
    expect(again).toMatchObject({ ok: false, source: { status: 'unavailable', reason: 'access' } });
  });
});

describe('the backup storm feed', () => {
  const hanging = () => {
    let answer: (value: Response) => void = () => undefined;
    const fetched = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.stubGlobal('fetch', fetched);
    return { fetched, answer: (body: string) => answer(new Response(body)) };
  };

  it('is waited for four seconds, is then unread, and serves the next question', async () => {
    vi.useFakeTimers();
    clearMemoryCache();
    const feed = hanging();
    const first = fetchGdacsCyclones(null);
    await vi.advanceTimersByTimeAsync(4_100);
    // Unread is never an empty list: that would say there is no storm.
    expect(await first).toMatchObject({ ok: false, source: { status: 'unavailable' } });
    feed.answer('{"features":[]}');
    await vi.advanceTimersByTimeAsync(10);
    expect(await fetchGdacsCyclones(null)).toMatchObject({ ok: true, value: [] });
    expect(feed.fetched).toHaveBeenCalledTimes(1);
  });

  it('is read again in the background while its copy is still good', async () => {
    clearMemoryCache();
    const fetched = vi.fn(async () => new Response('{"features":[]}'));
    vi.stubGlobal('fetch', fetched);
    await fetchGdacsCyclones(null);
    await fetchGdacsCyclones(null);
    expect(fetched).toHaveBeenCalledTimes(1);
    await fetchGdacsCyclones(null, { background: true });
    expect(fetched).toHaveBeenCalledTimes(2);
  });
});

describe('the day of free forecasts', () => {
  const ask = (key: string, places: number) => () =>
    fetchJson({
      sourceId: 'open-meteo-marine',
      url: 'https://example.invalid/marine',
      cacheKey: `share:${key}`,
      places,
      parse: () => 1,
      persist: false,
    });
  const as = (name: string) => [{ key: name, places: 50 }];

  it('is not used up by one visitor, whose next forecasts are unread and not made up', async () => {
    const asked = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', asked);
    expect((await onAllowance(as('greedy'), ask('a', 49))).ok).toBe(true);
    const refused = await onAllowance(as('greedy'), ask('b', 2));
    expect(refused).toMatchObject({ ok: false, source: { status: 'unavailable', reason: 'busy' } });
    expect(asked).toHaveBeenCalledTimes(1);
    // What is held costs nothing, and the same place is there for everybody else.
    expect((await onAllowance(as('greedy'), ask('a', 49))).ok).toBe(true);
    expect((await onAllowance(as('a boat'), ask('b', 2))).ok).toBe(true);
    // The server's own reading ahead belongs to nobody.
    expect((await ask('c', 5_000)()).ok).toBe(true);
  });
});
