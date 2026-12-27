/**
 * Passes on NDMA's public warnings to our own backend, whose network NDMA's
 * server does not answer (backend/src/datasources/sachet.ts). Only the three
 * kinds of document the backend reads, only from NDMA, and unchanged: whether a
 * warning is valid is still judged there.
 */
export const dynamic = 'force-dynamic';
/** Mumbai: near NDMA's own server. */
export const preferredRegion = 'bom1';
export const maxDuration = 25;

const NDMA = 'https://sachet.ndma.gov.in/cap_public_website/';
const LIST = 'rss/rss_india.xml';
const DOCUMENTS = new Set(['FetchXMLFile', 'FetchPolygonXMLFile']);
const TIMEOUT_MS = 20_000;

const plain = (body: string, status: number, cache = 'no-store'): Response =>
  new Response(body, {
    status,
    // Text, never a page: what NDMA sends must not run as part of this site.
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': cache,
    },
  });

export async function GET(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const path = (await params).path.join('/');
  const id = new URL(request.url).searchParams.get('identifier') ?? '';
  let address: string;
  if (path === LIST) address = NDMA + LIST;
  else if (DOCUMENTS.has(path) && /^[\w.:-]{1,120}$/.test(id)) {
    address = `${NDMA}${path}?identifier=${encodeURIComponent(id)}`;
  } else return plain('Not found', 404);

  try {
    const reply = await fetch(address, {
      headers: { 'User-Agent': 'SaagarDrishti/1.0 (marine advisory platform)' },
      cache: 'no-store',
      // Never on to another server.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!reply.ok) return plain('NDMA refused', 502);
    // A minute at most: an old list must not pass for a new one.
    return plain(await reply.text(), 200, 'public, max-age=0, s-maxage=60');
  } catch {
    return plain('NDMA did not answer', 502);
  }
}
