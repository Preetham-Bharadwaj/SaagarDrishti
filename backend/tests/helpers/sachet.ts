import { vi } from 'vitest';

/** A stand-in for NDMA's feed. Every warning in it is invented for a test. */

const iso = (hours: number): string => new Date(Date.now() + hours * 3_600_000).toISOString();

export interface TestEntry {
  id: string;
  headline?: string | null;
  severity?: string;
  sender?: string;
  msgType?: string;
  status?: string;
  references?: string;
  area?: string;
  polygons?: string[];
  /** Hours from now; null leaves it out. */
  expires?: number | string | null;
  published?: number;
  /** Replaces the CAP document: raw text, or an HTTP status. */
  raw?: string | number;
}

const BASE = 'https://sachet.test.gov.in/FetchXMLFile?identifier=';
/** Off Mangaluru, around 12.9 N 74.6 E. */
export const COAST = '12.5,74.2 13.3,74.2 13.3,75.0 12.5,75.0 12.5,74.2';

function cap(entry: TestEntry): string {
  const expires =
    entry.expires === null
      ? ''
      : `<cap:expires>${typeof entry.expires === 'string' ? entry.expires : iso(entry.expires ?? 12)}</cap:expires>`;
  return `<cap:alert xmlns:cap="urn:oasis:names:tc:emergency:cap:1.2">
    <cap:identifier>${entry.id}</cap:identifier>
    <cap:sender>${entry.sender ?? 'TEST-INCOIS'}</cap:sender>
    <cap:sent>${iso(entry.published ?? -1)}</cap:sent>
    <cap:status>${entry.status ?? 'Actual'}</cap:status>
    <cap:msgType>${entry.msgType ?? 'Alert'}</cap:msgType>
    <cap:references>${entry.references ?? ''}</cap:references>
    <cap:info><cap:language>en-IN</cap:language><cap:event>High waves</cap:event>
      <cap:severity>${entry.severity ?? 'Minor'}</cap:severity>
      <cap:effective>${iso(-1)}</cap:effective>${expires}
      <cap:headline>${entry.headline ?? `Notice ${entry.id}`}</cap:headline>
      <cap:area><cap:areaDesc>${entry.area ?? 'Karnataka coast'}</cap:areaDesc>
        ${(entry.polygons ?? [COAST]).map((p) => `<cap:polygon>${p}</cap:polygon>`).join('')}
      </cap:area>
    </cap:info></cap:alert>`;
}

/** `null` makes the feed itself unreachable. */
export function serveFeed(entries: TestEntry[] | null, extraItems = ''): void {
  const byId = new Map((entries ?? []).map((entry) => [entry.id, entry]));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (entries === null) return new Response('down', { status: 503 });
      const id = url.split('identifier=')[1];
      if (id === undefined) {
        const items = entries.map(
          (entry) =>
            `<item>${entry.headline === null ? '' : `<title>${entry.headline ?? `Notice ${entry.id}`}</title>`}<link>${BASE}${entry.id}</link><pubDate>${iso(entry.published ?? -1)}</pubDate></item>`,
        );
        return new Response(`<rss><channel>${items.join('')}${extraItems}</channel></rss>`);
      }
      const entry = byId.get(id);
      if (!entry) return new Response('', { status: 404 });
      if (typeof entry.raw === 'number') return new Response('', { status: entry.raw });
      return new Response(entry.raw ?? cap(entry));
    }),
  );
}

export const filler = (count: number, prefix = 'f'): TestEntry[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${prefix}${i}`, area: 'Delhi', polygons: [] }));
