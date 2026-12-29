import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { COAST, filler, serveFeed, type TestEntry } from './helpers/sachet';

vi.mock('../src/db/pool', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/db/pool')>()),
  query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
}));

const { clearMemoryCache } = await import('../src/datasources/cache');
const { env } = await import('../src/config/env');
const { fetchSachetAlerts, parseCapPolygon, throughWebsite } =
  await import('../src/datasources/sachet');

const read = async () => {
  const outcome = await fetchSachetAlerts();
  if (!outcome.ok) throw new Error(outcome.error);
  return outcome.value;
};
const severe = (id: string, more: Partial<TestEntry> = {}): TestEntry => ({
  id,
  severity: 'Severe',
  headline: 'High waves, do not venture into the sea',
  ...more,
});

beforeEach(() => clearMemoryCache());
afterEach(() => vi.unstubAllGlobals());

describe('a link in the list', () => {
  const listed = (link: string): string =>
    `<item><title>High waves</title><link>${link}</link><pubDate>2026-12-29T05:00:00Z</pubDate></item>`;

  it('is followed only to a government server, and the warning is kept without it', async () => {
    const inside = 'http://169.254.169.254/latest/FetchXMLFile?identifier=x';
    serveFeed([], listed(inside));
    const { entries, unresolved } = await read();
    const asked = vi.mocked(globalThis.fetch).mock.calls.map(([url]) => String(url));
    expect(asked.some((url) => url.includes('169.254'))).toBe(false);
    expect(unresolved).toBe(1);
    expect(entries[0]?.alert).toMatchObject({ headline: 'High waves', severity: 'unknown' });
  });

  it('is a web address or nothing, never a page or script written into the link', async () => {
    serveFeed([], listed('data:text/html,FetchXMLFile'));
    const { entries } = await read();
    expect(entries[0]?.alert).toMatchObject({ headline: 'High waves', sourceUrl: null });
  });
});

describe('reading the whole warning feed', () => {
  it.each([13, 60, 100])('finds a severe warning at position %i', async (position) => {
    serveFeed([...filler(position - 1), severe('late'), ...filler(100 - position, 'g')]);
    const feed = await read();
    expect(feed.retrieved).toBe(100);
    expect(feed.entries.find(({ alert }) => alert.id === 'late')?.alert.severity).toBe('severe');
    expect(feed).toMatchObject({ rejected: 0, unresolved: 0, problems: [] });
  });

  it('opens only a few documents at a time', async () => {
    serveFeed(filler(30));
    const inner = globalThis.fetch;
    let open = 0;
    let most = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((resolve) => setTimeout(resolve, 2));
      open -= 1;
      return inner(url);
    });
    await read();
    expect(most).toBeLessThanOrEqual(5);
  });

  it('keeps one copy of a repeated warning', async () => {
    serveFeed([severe('same'), severe('same'), severe('other')]);
    const feed = await read();
    expect(feed.entries).toHaveLength(2);
    expect(feed.duplicates).toBe(1);
  });

  it('reads an amended warning again although its link is the same', async () => {
    serveFeed([severe('w', { severity: 'Minor', published: -2 })]);
    await read();
    const { clearMemoryCache: forget } = await import('../src/datasources/cache');
    const first = globalThis.fetch;
    serveFeed([severe('w', { severity: 'Extreme', published: -1 })]);
    expect(globalThis.fetch).not.toBe(first);
    // Only the list itself is due again; the old document is still cached.
    vi.useFakeTimers({ now: Date.now() + 700_000, toFake: ['Date'] });
    expect((await read()).entries[0]?.alert.severity).toBe('extreme');
    vi.useRealTimers();
    forget();
  });
});

describe('entries that cannot be read', () => {
  it('keeps the others, and a severe one after the bad ones', async () => {
    serveFeed([
      { id: 'bad1', raw: '<cap:alert><cap:info>' },
      { id: 'bad2', headline: null, raw: '<html>maintenance</html>' },
      severe('good'),
    ]);
    const feed = await read();
    expect(feed.entries.find(({ alert }) => alert.id === 'good')?.alert.severity).toBe('severe');
    // One kept by its headline, one with nothing left to show.
    expect(feed).toMatchObject({ retrieved: 3, unresolved: 1, rejected: 1 });
    // They did arrive: that is not the same trouble as a server that is down.
    expect(feed.problems).toEqual([
      { entry: 1, reason: 'details_malformed' },
      { entry: 2, reason: 'details_malformed' },
    ]);
  });

  it('counts list entries without a headline or link', async () => {
    serveFeed([severe('good')], '<item><description>x</description></item>');
    expect(await read()).toMatchObject({ retrieved: 2, rejected: 1 });
  });

  it('says nothing from the feed in its diagnostics', async () => {
    serveFeed([{ id: 'bad', headline: 'SECRET TEXT', raw: 500 }, severe('good')]);
    expect(JSON.stringify((await read()).problems)).toBe(
      '[{"entry":1,"reason":"details_unreachable"}]',
    );
  });

  it('is a failure, not an empty list, when nothing can be read', async () => {
    serveFeed([], '<item></item><item></item>');
    expect((await fetchSachetAlerts()).ok).toBe(false);
  });

  it('does not shrink an area by dropping a bad corner', () => {
    expect(parseCapPolygon('13,80 13.5,x 13.5,80.5 13,80.5')).toBeNull();
    expect(parseCapPolygon('13,80 14,81 13,80')).toBeNull();
  });
});

describe('what a message means', () => {
  it('ignores exercises and tests', async () => {
    serveFeed([severe('drill', { status: 'Exercise' }), severe('real')]);
    expect((await read()).entries.map(({ alert }) => alert.id)).toEqual(['real']);
  });

  it('lets only the issuer replace its own warning', async () => {
    serveFeed([
      severe('v2', { msgType: 'Update', references: 'TEST-INCOIS,v1,2026-01-01T00:00:00Z' }),
      severe('state', {
        sender: 'TEST-SDMA',
        msgType: 'Update',
        references: 'TEST-INCOIS,v9,2026-01-01T00:00:00Z',
      }),
      severe('gone', { msgType: 'Cancel', references: 'TEST-INCOIS,v0,2026-01-01T00:00:00Z' }),
    ]);
    const feed = await read();
    expect(feed.superseded.map((old) => old.externalId)).toEqual(['v1', 'v0']);
    expect(feed.entries.map(({ alert }) => alert.id)).toEqual(['v2', 'state']);
  });

  it('keeps every polygon, and none when one is broken', async () => {
    const far = '8,77 8.5,77 8.5,77.5 8,77';
    serveFeed([
      severe('two', { polygons: [COAST, far] }),
      severe('broken', { polygons: [COAST, '1,2 3'] }),
    ]);
    const [two, broken] = (await read()).entries;
    expect(two?.alert.polygons).toHaveLength(2);
    expect(broken?.alert.polygon).toBeNull();
  });
});

describe('when NDMA’s server does not answer this one', () => {
  const site = env.auth.appUrl;
  const later = (ms: number) => vi.useFakeTimers({ now: Date.now() + ms, toFake: ['Date'] });
  /** Every request, with NDMA's own server silent and the website as told. */
  const silent = (website: 'reads' | 'silent'): string[] => {
    const inner = globalThis.fetch;
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      if (website === 'silent' || !url.startsWith('https://site.example/relay/ndma/')) {
        throw Object.assign(new TypeError('fetch failed'), {
          cause: { code: 'UND_ERR_CONNECT_TIMEOUT' },
        });
      }
      const own = 'https://sachet.ndma.gov.in/cap_public_website/';
      const reply = await inner(url.replace('https://site.example/relay/ndma/', own));
      return new Response((await reply.text()).replaceAll('https://sachet.test.gov.in/', own));
    });
    return asked;
  };
  afterEach(() => {
    env.auth.appUrl = site;
    vi.useRealTimers();
  });

  it('reads every warning through the website, asking NDMA itself only once', async () => {
    env.auth.appUrl = 'https://site.example';
    serveFeed([severe('a'), ...filler(20)]);
    const asked = silent('reads');
    const feed = await read();
    expect(feed).toMatchObject({ retrieved: 21, unresolved: 0, rejected: 0 });
    expect(asked.filter((url) => url.includes('//sachet.ndma.gov.in'))).toHaveLength(1);
  });

  it('does not ask for the documents of an old list one by one', async () => {
    env.auth.appUrl = 'https://site.example';
    serveFeed([severe('a'), ...filler(20)]);
    await read();
    later(700_000);
    const asked = silent('silent');
    const outcome = await fetchSachetAlerts();
    expect(outcome.source.status).toBe('cached');
    expect(asked.length).toBeLessThanOrEqual(5);
    expect(asked.some((url) => url.includes('FetchXMLFile'))).toBe(false);
    // What was read before still stands, with its severity.
    expect(
      outcome.ok && outcome.value.entries.find((e) => e.alert.id === 'a')?.alert.severity,
    ).toBe('severe');
  });

  it('is still unread, never empty, when neither way answers', async () => {
    env.auth.appUrl = 'https://site.example';
    serveFeed([severe('a')]);
    silent('silent');
    expect(await fetchSachetAlerts()).toMatchObject({
      ok: false,
      source: { status: 'unavailable', reason: 'unreachable' },
    });
  });

  it('sends only NDMA’s own documents that way, and only to a public website', () => {
    const list = 'https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml';
    expect(throughWebsite(list, 'https://site.example')).toBe(
      'https://site.example/relay/ndma/rss/rss_india.xml',
    );
    expect(throughWebsite(list, 'http://localhost:3000')).toBeNull();
    expect(
      throughWebsite('https://example.org/cap_public_website/x', 'https://a.example'),
    ).toBeNull();
  });
});
