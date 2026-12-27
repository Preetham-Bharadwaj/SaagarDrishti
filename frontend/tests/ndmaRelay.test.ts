// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GET } from '@/app/relay/ndma/[...path]/route';

const ask = (path: string) => {
  const url = new URL(`https://site.example/relay/ndma/${path}`);
  const parts = url.pathname.replace('/relay/ndma/', '').split('/');
  return GET(new Request(url), { params: Promise.resolve({ path: parts }) });
};
const reply = (body: string, status = 200) => vi.fn(async () => new Response(body, { status }));

describe('passing on NDMA’s warnings', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    'rss/rss_india.xml',
    'FetchXMLFile?identifier=1798344498849009',
    'FetchPolygonXMLFile?identifier=1798344498849009',
  ])('passes %s on unchanged, as text', async (path) => {
    const fetch = reply('<script>x</script>');
    vi.stubGlobal('fetch', fetch);
    const answer = await ask(path);
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe('<script>x</script>');
    expect(answer.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
    expect(fetch).toHaveBeenCalledWith(
      `https://sachet.ndma.gov.in/cap_public_website/${path}`,
      expect.objectContaining({ redirect: 'error' }),
    );
  });

  it.each([
    'login',
    'rss/other.xml',
    'FetchXMLFile',
    'FetchXMLFile?identifier=../../admin',
    'FetchXMLFile?identifier=1%26x=2',
    'https://example.org/',
  ])('asks nobody for %s', async (path) => {
    const fetch = reply('no');
    vi.stubGlobal('fetch', fetch);
    expect((await ask(path)).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says so, and keeps nothing, when NDMA fails', async () => {
    vi.stubGlobal('fetch', reply('busy', 503));
    expect((await ask('rss/rss_india.xml')).status).toBe(502);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    const answer = await ask('rss/rss_india.xml');
    expect(answer.status).toBe(502);
    expect(answer.headers.get('cache-control')).toBe('no-store');
  });
});
