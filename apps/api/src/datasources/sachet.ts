import type {
  AlertKind,
  AlertSeverity,
  GeoPoint,
  MarineAlert,
  Position,
} from '@saagardrishti/shared';
import { XMLParser } from 'fast-xml-parser';

import { fetchJson, type FetchOutcome } from './httpClient';
import { env } from '../config/env';
import { logger } from '../utils/logger';

/**
 * NDMA SACHET publishes India's official disaster alerts as an RSS feed of
 * CAP 1.2 messages (https://sachet.ndma.gov.in/). The feed carries headlines;
 * each item links to the full CAP XML with severity, timing and an affected
 * polygon.
 *
 * Severity is taken from CAP when available and left `unknown` otherwise.
 * Guessing a severity from a headline would risk understating a real warning,
 * so this adapter never does it.
 */

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
  // CAP namespaces vary between issuing agencies; strip them so lookups are stable.
  removeNSPrefix: true,
});

/** How many CAP documents to open per refresh. Bounded to stay a polite client. */
const CAP_DETAIL_LIMIT = 12;

const KIND_KEYWORDS: ReadonlyArray<readonly [AlertKind, readonly string[]]> = [
  // 'cyclon' covers both "cyclone" and IMD's usual "Cyclonic Storm".
  ['cyclone', ['cyclon', 'depression', 'hurricane', 'storm surge']],
  ['tsunami', ['tsunami']],
  ['high_wave', ['high wave', 'swell', 'kallakkadal', 'sea erosion', 'rough sea']],
  ['thunderstorm', ['thunderstorm', 'lightning', 'squall']],
  ['wind', ['wind', 'gale']],
  ['rain', ['rain', 'rainfall', 'flood']],
];

export function classifyAlertKind(text: string): AlertKind {
  const haystack = text.toLowerCase();
  for (const [kind, keywords] of KIND_KEYWORDS) {
    if (keywords.some((keyword) => haystack.includes(keyword))) {
      return kind;
    }
  }
  return 'other';
}

export function normaliseSeverity(value: unknown): AlertSeverity {
  if (typeof value !== 'string') {
    return 'unknown';
  }
  switch (value.trim().toLowerCase()) {
    case 'extreme':
      return 'extreme';
    case 'severe':
      return 'severe';
    case 'moderate':
      return 'moderate';
    case 'minor':
      return 'minor';
    default:
      return 'unknown';
  }
}

/** CAP writes polygons as space-separated `lat,lon` pairs, closed. */
export function parseCapPolygon(value: unknown): Position[] | null {
  if (typeof value !== 'string') {
    return null;
  }
  const points = value
    .trim()
    .split(/\s+/)
    .flatMap<Position>((pair) => {
      const [latText, lonText] = pair.split(',');
      const latitude = Number(latText);
      const longitude = Number(lonText);
      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 ||
        Math.abs(longitude) > 180
      ) {
        return [];
      }
      return [[longitude, latitude] as Position];
    });

  return points.length >= 3 ? points : null;
}

export function centroidOf(polygon: Position[]): GeoPoint | null {
  if (polygon.length === 0) {
    return null;
  }
  let sumLon = 0;
  let sumLat = 0;
  for (const [lon, lat] of polygon) {
    sumLon += lon;
    sumLat += lat;
  }
  return { longitude: sumLon / polygon.length, latitude: sumLat / polygon.length };
}

function toIso(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function textOf(value: unknown): string | null {
  if (typeof value === 'string') {
    return value.trim() || null;
  }
  if (typeof value === 'number') {
    return String(value);
  }
  if (typeof value === 'object' && value !== null && '#text' in value) {
    return textOf((value as { '#text': unknown })['#text']);
  }
  return null;
}

interface RssItem {
  title: string;
  description: string | null;
  link: string | null;
  pubDate: string | null;
}

function parseXmlRssItems(xml: string): RssItem[] {
  const document = parser.parse(xml) as Record<string, unknown>;
  const rss = document.rss as { channel?: { item?: unknown } } | undefined;
  const items = asArray(
    rss?.channel?.item as Record<string, unknown> | Record<string, unknown>[] | undefined,
  );

  return items.flatMap((item) => {
    const title = textOf(item.title);
    if (!title) {
      return [];
    }
    return [
      {
        title,
        description: textOf(item.description),
        link: textOf(item.link),
        pubDate: textOf(item.pubDate),
      },
    ];
  });
}

/**
 * NDMA's `rss_india.xml` endpoint has started serving an HTML "friendly feed"
 * page instead of raw RSS for this adapter's requests — a change on NDMA's
 * side, not a header or auth issue (verified: happens regardless of Accept/
 * User-Agent). That HTML's unclosed tags (`<link>`, `<meta>`, `<br>`) defeat a
 * strict XML parser with "Maximum nested tags exceeded".
 *
 * The real alert list is still in there, as a repeating
 * `<dd><a href="…FetchXMLFile?identifier=…">HEADLINE</a></dd>
 *  <dt><br><span class="comments">PUBDATE</span></dt>` block per alert, so this
 * reads the same headline/link/date triples straight out of that markup with a
 * regex instead of a DOM parse. Every value is the literal text NDMA served —
 * nothing here is invented; this is extraction, not a fallback value.
 */
function parseHtmlFeedItems(html: string): RssItem[] {
  const pattern =
    /<dd>\s*<a href="([^"]+)">([^<]*)<\/a>\s*<\/dd>\s*<dt>\s*<br>\s*<span class="comments">([^<]*)<\/span>\s*<\/dt>/g;
  const items: RssItem[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    const title = match[2]?.trim();
    if (!title) {
      continue;
    }
    items.push({
      title,
      description: null,
      link: match[1]?.trim() ?? null,
      pubDate: match[3]?.trim() ?? null,
    });
  }
  return items;
}

/** Tries the real RSS/XML shape first; falls back to the HTML feed view. */
function parseRssItems(xml: string): RssItem[] {
  try {
    const items = parseXmlRssItems(xml);
    if (items.length > 0) {
      return items;
    }
  } catch (error) {
    logger.debug(
      { err: error },
      'SACHET feed did not parse as RSS/XML; reading it as the HTML feed view',
    );
  }
  return parseHtmlFeedItems(xml);
}

/** Extracts the fields SaagarDrishti needs from one CAP 1.2 document. */
export function parseCapDocument(
  xml: string,
  fallback: { id: string; headline: string; link: string | null },
): MarineAlert | null {
  const document = parser.parse(xml) as Record<string, unknown>;
  const alert = document.alert as Record<string, unknown> | undefined;
  if (!alert) {
    return null;
  }

  const info = asArray(
    alert.info as Record<string, unknown> | Record<string, unknown>[] | undefined,
  )[0];
  if (!info) {
    return null;
  }

  const areas = asArray(
    info.area as Record<string, unknown> | Record<string, unknown>[] | undefined,
  );
  const areaDescriptions = areas
    .map((area) => textOf(area.areaDesc))
    .filter((value): value is string => value !== null);

  let polygon: Position[] | null = null;
  for (const area of areas) {
    for (const candidate of asArray(area.polygon as string | string[] | undefined)) {
      polygon = parseCapPolygon(candidate);
      if (polygon) {
        break;
      }
    }
    if (polygon) {
      break;
    }
  }

  const headline = textOf(info.headline) ?? textOf(info.event) ?? fallback.headline;
  const description = textOf(info.description);
  const classifierInput = `${headline} ${description ?? ''} ${textOf(info.event) ?? ''}`;

  return {
    id: textOf(alert.identifier) ?? fallback.id,
    kind: classifyAlertKind(classifierInput),
    severity: normaliseSeverity(textOf(info.severity)),
    headline,
    description,
    areas: areaDescriptions,
    issuedBy: textOf(alert.sender) ?? textOf(info.senderName) ?? 'NDMA SACHET',
    issuedAt: toIso(textOf(alert.sent)),
    effectiveFrom: toIso(textOf(info.effective)),
    expiresAt: toIso(textOf(info.expires)),
    polygon,
    centroid: polygon ? centroidOf(polygon) : null,
    sourceId: 'ndma-sachet',
    sourceUrl: fallback.link,
  };
}

async function fetchCapDetail(
  url: string,
  fallback: RssItem,
  index: number,
): Promise<MarineAlert | null> {
  const outcome = await fetchJson<string>({
    sourceId: 'ndma-sachet',
    url,
    cacheKey: `sachet:cap:${url}`,
    ttlSeconds: 21_600,
    as: 'text',
    parse: (raw) => {
      // Real documents are namespaced (`<cap:alert …>`), so match the local
      // name rather than requiring a bare `<alert`.
      if (typeof raw !== 'string' || !/<(?:\w+:)?alert[\s>]/i.test(raw)) {
        throw new Error('Not a CAP document');
      }
      return raw;
    },
  });

  if (!outcome.ok) {
    return null;
  }

  try {
    return parseCapDocument(outcome.value, {
      id: `sachet-rss-${index}`,
      headline: fallback.title,
      link: fallback.link,
    });
  } catch (error) {
    logger.debug({ err: error, url }, 'Could not parse CAP document');
    return null;
  }
}

/**
 * Pulls the national alert feed and resolves the most recent entries to full
 * CAP documents. Entries that cannot be resolved are still returned, carrying
 * the headline from the feed and `severity: 'unknown'`.
 */
export async function fetchSachetAlerts(): Promise<FetchOutcome<MarineAlert[]>> {
  const feed = await fetchJson<RssItem[]>({
    sourceId: 'ndma-sachet',
    url: env.sources.sachetFeedUrl,
    cacheKey: 'sachet:feed',
    ttlSeconds: 600,
    as: 'text',
    parse: (raw) => {
      if (typeof raw !== 'string') {
        throw new Error('SACHET feed did not return text');
      }
      const items = parseRssItems(raw);
      if (items.length === 0) {
        throw new Error('SACHET feed contained no items');
      }
      return items;
    },
  });

  if (!feed.ok) {
    return feed;
  }

  const detailed = await Promise.all(
    feed.value.slice(0, CAP_DETAIL_LIMIT).map(async (item, index) => {
      // NDMA's real detail links are `FetchXMLFile?identifier=…` — no `.xml`
      // extension — so match that endpoint in addition to a literal `.xml`
      // link, which some other CAP publishers use.
      if (item.link && (/\.xml(\?|$)/i.test(item.link) || /FetchXMLFile/i.test(item.link))) {
        const resolved = await fetchCapDetail(item.link, item, index);
        if (resolved) {
          return resolved;
        }
      }
      // Unresolved entries keep the feed headline and an explicit unknown severity.
      const alert: MarineAlert = {
        id: item.link ?? `sachet-rss-${index}`,
        kind: classifyAlertKind(`${item.title} ${item.description ?? ''}`),
        severity: 'unknown',
        headline: item.title,
        description: item.description,
        areas: [],
        issuedBy: 'NDMA SACHET',
        issuedAt: toIso(item.pubDate),
        effectiveFrom: null,
        expiresAt: null,
        polygon: null,
        centroid: null,
        sourceId: 'ndma-sachet',
        sourceUrl: item.link,
      };
      return alert;
    }),
  );

  return { ok: true, value: detailed, source: feed.source };
}
