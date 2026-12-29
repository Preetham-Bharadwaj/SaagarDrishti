import {
  mentionsIn,
  readWarning,
  type AlertKind,
  type AlertSeverity,
  type GeoPoint,
  type MarineAlert,
  type Position,
} from '@saagardrishti/shared';
import { XMLParser } from 'fast-xml-parser';

import { fetchJson, isUnreadableError, type FetchOutcome } from './httpClient';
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

/**
 * CAP documents opened at the same time. Every entry is read, however long the
 * feed: a severe warning at position 13 is as real as one at position 1. Only
 * the pace is limited, to stay a polite client.
 */
const CAP_CONCURRENCY = 5;

/**
 * The same document through our own website (frontend/src/app/relay/ndma), which
 * is on another network. NDMA's server does not answer every hosting company:
 * from Render, connections to it time out. Null when the website has no public
 * address, as in development, or when the document is not NDMA's.
 */
export function throughWebsite(url: string, site = env.auth.appUrl): string | null {
  const { origin, pathname, search } = new URL(url);
  const folder = '/cap_public_website/';
  return site.startsWith('https://') &&
    origin === 'https://sachet.ndma.gov.in' &&
    pathname.startsWith(folder)
    ? `${site}/relay/ndma/${pathname.slice(folder.length)}${search}`
    : null;
}

/** One bad entry, described without repeating what the feed sent. */
export interface FeedProblem {
  /** Position in the feed, counted from 1. Null when it cannot be told. */
  entry: number | null;
  reason:
    | 'entry_unreadable'
    | 'details_unreachable'
    | 'details_malformed'
    | 'bad_polygon'
    | 'bad_expiry'
    | 'not_storable';
}

/** A warning replaced or withdrawn by its own issuer. */
export interface Superseded {
  externalId: string;
  issuedBy: string;
  by: string;
}

export interface SachetEntry {
  alert: MarineAlert;
  /** False when only the headline is known, so it must not replace full details. */
  resolved: boolean;
}

export interface SachetFeed {
  entries: SachetEntry[];
  superseded: Superseded[];
  /** Entries in the feed, usable or not. */
  retrieved: number;
  rejected: number;
  unresolved: number;
  duplicates: number;
  problems: FeedProblem[];
  /** Publication time of the oldest entry: how far back this read reaches. */
  oldest: string | null;
}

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
  const points: Position[] = [];
  for (const pair of value.trim().split(/\s+/)) {
    const [latText, lonText] = pair.split(',');
    const latitude = Number(latText || NaN);
    const longitude = Number(lonText || NaN);
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    ) {
      // Leaving out one corner would quietly shrink the warned area, so a
      // shape with a bad point is no shape: the warning is then kept without
      // one, and counts for the whole coast it names.
      return null;
    }
    points.push([longitude, latitude]);
  }
  // Fewer than three different points enclose nothing.
  return new Set(points.map(String)).size >= 3 ? points : null;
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
  /** Null when the entry has no headline but does link to its details. */
  title: string | null;
  description: string | null;
  link: string | null;
  pubDate: string | null;
}

/** What the feed listed, with the entries that could not be read counted. */
interface RssFeed {
  items: RssItem[];
  unreadable: number;
}

/** A web address, or nothing: a link can also be a script, and this one is shown. */
const webLink = (link: string | null): string | null =>
  link && /^https?:\/\//i.test(link) ? link : null;

function parseXmlRssItems(xml: string): RssFeed {
  const document = parser.parse(xml) as Record<string, unknown>;
  const rss = document.rss as { channel?: { item?: unknown } } | undefined;
  const items = asArray(
    rss?.channel?.item as Record<string, unknown> | Record<string, unknown>[] | undefined,
  );

  const read = items.flatMap<RssItem>((item) => {
    const title = textOf(item?.title);
    const link = webLink(textOf(item?.link));
    if (!title && !link) {
      return [];
    }
    return [{ title, description: textOf(item.description), link, pubDate: textOf(item.pubDate) }];
  });
  return { items: read, unreadable: items.length - read.length };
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
function parseHtmlFeedItems(html: string): RssFeed {
  const pattern =
    /<dd>\s*<a href="([^"]+)">([^<]*)<\/a>\s*<\/dd>\s*<dt>\s*<br>\s*<span class="comments">([^<]*)<\/span>\s*<\/dt>/g;
  const items: RssItem[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    items.push({
      title: match[2]?.trim() || null,
      description: null,
      link: webLink(match[1]?.trim().replace(/&amp;/g, '&') ?? null),
      pubDate: match[3]?.trim() ?? null,
    });
  }
  // A block the pattern does not fit is an entry we failed to read, not one
  // that is not there.
  const listed = html.match(/FetchXMLFile\?identifier=/gi)?.length ?? 0;
  return { items, unreadable: Math.max(0, listed - items.length) };
}

/** Tries the real RSS/XML shape first; falls back to the HTML feed view. */
function parseRssItems(xml: string): RssFeed {
  try {
    const feed = parseXmlRssItems(xml);
    if (feed.items.length > 0) {
      return feed;
    }
  } catch (error) {
    logger.debug(
      { err: error },
      'SACHET feed did not parse as RSS/XML; reading it as the HTML feed view',
    );
  }
  return parseHtmlFeedItems(xml);
}

type Node = Record<string, unknown>;

const nodes = (value: unknown): Node[] =>
  asArray(value as Node | Node[] | undefined).filter(
    (node): node is Node => typeof node === 'object' && node !== null,
  );

const SEVERITY_RANK: Record<AlertSeverity, number> = {
  extreme: 4,
  severe: 3,
  moderate: 2,
  minor: 1,
  unknown: 0,
};

export interface CapDocument {
  alert: MarineAlert;
  /** CAP `status`: only an `Actual` message is a warning. */
  actual: boolean;
  /** The issuer withdrew what this message refers to. */
  cancels: boolean;
  /** Earlier messages this one refers to. */
  references: Array<{ sender: string; identifier: string }>;
  problems: Array<'bad_polygon' | 'bad_expiry'>;
  /** Where the outline is kept, when the document only links to it. */
  outlineUrl: string | null;
}

/** Reads one CAP 1.2 document, with everything the store needs to judge it. */
export function readCapDocument(
  xml: string,
  fallback: { id: string; headline: string; link: string | null },
): CapDocument | null {
  const document = parser.parse(xml) as Node;
  const alert = nodes(document.alert)[0];
  if (!alert) {
    return null;
  }

  // Further blocks carry the same warning in another language, or another
  // area. The words come from the English one; area, severity and validity
  // come from all of them, so nothing that is warned about is left out.
  const infos = nodes(alert.info);
  const info = infos.find((entry) => /^en/i.test(textOf(entry.language) ?? 'en')) ?? infos[0];
  if (!info) {
    return null;
  }

  const problems = new Set<'bad_polygon' | 'bad_expiry'>();
  const polygons = new Map<string, Position[]>();
  for (const area of infos.flatMap((entry) => nodes(entry.area))) {
    for (const candidate of asArray(area.polygon as string | string[] | undefined)) {
      if (candidate === '') {
        continue;
      }
      const polygon = parseCapPolygon(candidate);
      if (polygon) {
        polygons.set(JSON.stringify(polygon), polygon);
      } else {
        problems.add('bad_polygon');
      }
    }
  }
  // Part of the area is unknown, so none of it may be used to rule a boat out.
  const shapes = problems.has('bad_polygon') ? [] : [...polygons.values()];

  const expiries = infos.map((entry) => {
    const text = textOf(entry.expires);
    const iso = toIso(text);
    if (text && !iso) {
      problems.add('bad_expiry');
    }
    return iso;
  });
  // The latest end; open-ended if any part gives none.
  const expiresAt = expiries.includes(null) ? null : (expiries.sort().at(-1) ?? null);

  const severity = infos
    .map((entry) => normaliseSeverity(textOf(entry.severity)))
    .reduce((worst, next) => (SEVERITY_RANK[next] > SEVERITY_RANK[worst] ? next : worst));

  const headline = textOf(info.headline) ?? textOf(info.event) ?? fallback.headline;
  const description = textOf(info.description);
  const event = textOf(info.event);
  const instruction = textOf(info.instruction);
  const classifierInput = `${headline} ${description ?? ''} ${event ?? ''}`;
  // The English block may leave out what the one in the local language says.
  const mentions = mentionsIn(
    infos
      .flatMap((entry) => [entry.headline, entry.description, entry.instruction].map(textOf))
      .filter(Boolean)
      .join('. '),
  );
  const first = shapes[0] ?? null;

  return {
    alert: {
      id: textOf(alert.identifier) ?? fallback.id,
      kind: classifyAlertKind(classifierInput),
      severity,
      headline,
      description,
      areas: nodes(info.area)
        .map((area) => textOf(area.areaDesc))
        .filter((value): value is string => value !== null),
      issuedBy: textOf(alert.sender) ?? textOf(info.senderName) ?? 'NDMA SACHET',
      issuedAt: toIso(textOf(alert.sent)),
      effectiveFrom: toIso(textOf(info.effective)),
      expiresAt,
      polygon: first,
      ...(shapes.length > 1 ? { polygons: shapes } : {}),
      centroid: first ? centroidOf(shapes.flat()) : null,
      sourceId: 'ndma-sachet',
      sourceUrl: fallback.link,
      event,
      instruction,
      certainty: textOf(info.certainty),
      mentions,
    },
    outlineUrl:
      infos
        .flatMap((entry) => nodes(entry.parameter))
        .filter((entry) => /^polygon url$/i.test(textOf(entry.valueName) ?? ''))
        .map((entry) => textOf(entry.value))
        .find((value) => value !== null) ?? null,
    actual: (textOf(alert.status) ?? 'Actual').toLowerCase() === 'actual',
    cancels: textOf(alert.msgType)?.toLowerCase() === 'cancel',
    references: (textOf(alert.references) ?? '').split(/\s+/).flatMap((reference) => {
      const [sender, identifier] = reference.split(',');
      return sender && identifier ? [{ sender, identifier }] : [];
    }),
    problems: [...problems],
  };
}

/** Just the warning itself, from one CAP 1.2 document. */
export function parseCapDocument(
  xml: string,
  fallback: { id: string; headline: string; link: string | null },
): MarineAlert | null {
  return readCapDocument(xml, fallback)?.alert ?? null;
}

type CapRead = { document: CapDocument } | { problem: 'details_unreachable' | 'details_malformed' };

async function fetchCapDetail(
  item: RssItem,
  link: string,
  id: string,
  heldOnly: boolean,
): Promise<CapRead> {
  const outcome = await fetchJson<string>({
    sourceId: 'ndma-sachet',
    url: link,
    otherWay: throughWebsite(link),
    heldOnly,
    // An amended warning keeps its link and gets a new date. Without the date
    // in the key, the version from six hours ago would be served as current.
    cacheKey: `sachet:cap:${link}:${item.pubDate ?? ''}`,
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
    return {
      problem: isUnreadableError(outcome.error) ? 'details_malformed' : 'details_unreachable',
    };
  }

  try {
    const document = readCapDocument(outcome.value, {
      id,
      headline: item.title ?? 'Official warning',
      link,
    });
    return document
      ? { document: { ...document, alert: await withOutline(document, heldOnly) } }
      : { problem: 'details_malformed' };
  } catch (error) {
    logger.debug({ err: error, url: link }, 'Could not parse CAP document');
    return { problem: 'details_malformed' };
  }
}

/**
 * The outline of a land hazard, from the file the document links to. A
 * forest-fire warning for "Gujarat" is drawn as a few patches of forest, and
 * only the outline says where. Not fetched for weather or the sea: those are
 * drawn over districts on land, and a boat outside the drawing is still warned.
 * Without it the warning stands for the whole area it names, as before.
 */
async function withOutline(
  { alert, outlineUrl }: CapDocument,
  heldOnly: boolean,
): Promise<MarineAlert> {
  if (!outlineUrl || alert.polygon) return alert;
  const { relevance } = readWarning({ ...alert, effectiveFrom: null, expiresAt: null });
  if (relevance === 'marine' || relevance === 'coastal') return alert;
  try {
    // Only ever from the feed's own server.
    if (new URL(outlineUrl).host !== new URL(env.sources.sachetFeedUrl).host) return alert;
  } catch {
    return alert;
  }
  const outcome = await fetchJson<Position[][] | null>({
    sourceId: 'ndma-sachet',
    url: outlineUrl,
    otherWay: throughWebsite(outlineUrl),
    heldOnly,
    cacheKey: `sachet:outline:${outlineUrl}`,
    ttlSeconds: 86_400,
    as: 'text',
    parse: (raw) => {
      const root = nodes((parser.parse(String(raw)) as Node).alert)[0];
      const shapes = asArray(root?.polygon as string | string[] | undefined).map(parseCapPolygon);
      // One part unreadable: none of it may be used to rule a place out.
      return shapes.length > 0 && shapes.every((shape) => shape !== null)
        ? (shapes as Position[][])
        : null;
    },
  });
  const shapes = outcome.ok ? outcome.value : null;
  const first = shapes?.[0];
  if (!shapes || !first) return alert;
  return {
    ...alert,
    polygon: first,
    ...(shapes.length > 1 ? { polygons: shapes } : {}),
    centroid: centroidOf(shapes.flat()),
  };
}

/** Runs `work` over every item, a few at a time, keeping the order. */
async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await work(items[index] as T, index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * Details are fetched from the feed's own server or another government one. The
 * list is outside text, and this server can reach addresses a stranger cannot.
 */
function isCapLink(link: string): boolean {
  // NDMA's real detail links are `FetchXMLFile?identifier=…`, with no `.xml`
  // extension; some other CAP publishers use a literal `.xml` link.
  if (!/\.xml(\?|$)/i.test(link) && !/FetchXMLFile/i.test(link)) return false;
  const host = URL.canParse(link) ? new URL(link).host : '';
  return host === new URL(env.sources.sachetFeedUrl).host || /\.(gov|nic)\.in$/.test(host);
}

/**
 * Pulls the national alert feed and reads every entry in it.
 *
 * Each entry stands on its own: one that cannot be read never costs the
 * others, and is counted, so the caller can say the check was incomplete. An
 * entry whose details cannot be read keeps its headline and an explicit
 * unknown severity. Whether a warning concerns the user is decided later, on
 * all of them.
 */
export async function fetchSachetAlerts(): Promise<FetchOutcome<SachetFeed>> {
  const feed = await fetchJson<RssFeed>({
    sourceId: 'ndma-sachet',
    url: env.sources.sachetFeedUrl,
    otherWay: throughWebsite(env.sources.sachetFeedUrl),
    cacheKey: 'sachet:feed:v2',
    ttlSeconds: 600,
    as: 'text',
    parse: (raw) => {
      if (typeof raw !== 'string') {
        throw new Error('SACHET feed did not return text');
      }
      const parsed = parseRssItems(raw);
      if (parsed.items.length === 0) {
        throw new Error('SACHET feed contained no readable items');
      }
      return parsed;
    },
  });

  if (!feed.ok) {
    return feed;
  }

  // The list itself is an old copy, so its server is out of reach. Asking it for a
  // hundred documents, one timeout each, took a quarter of an hour every time.
  const heldOnly = feed.source.status === 'cached';
  const { items, unreadable } = feed.value;
  const problems: FeedProblem[] = Array.from({ length: unreadable }, () => ({
    entry: null,
    reason: 'entry_unreadable',
  }));

  // The same entry listed twice is read once.
  const seen = new Set<string>();
  const unique = items.filter((item) => {
    const key = `${item.link ?? item.title}|${item.pubDate ?? ''}`;
    return seen.has(key) ? false : seen.add(key) && true;
  });

  const entries = new Map<string, SachetEntry>();
  const superseded: Superseded[] = [];
  let duplicates = items.length - unique.length;
  let rejected = unreadable;
  let unresolved = 0;

  const reads = await mapLimited(unique, CAP_CONCURRENCY, async (item, index) => ({
    item,
    index,
    read:
      item.link && isCapLink(item.link)
        ? await fetchCapDetail(item, item.link, item.link, heldOnly)
        : ({ problem: 'details_unreachable' } as const),
  }));

  const keep = (entry: SachetEntry): void => {
    if (entries.has(entry.alert.id)) {
      duplicates += 1;
      // Newest first in the feed: the one already held is the later version.
      return;
    }
    entries.set(entry.alert.id, entry);
  };

  for (const { item, index, read } of reads) {
    if ('document' in read) {
      const { document } = read;
      for (const reason of document.problems) {
        problems.push({ entry: index + 1, reason });
      }
      if (!document.actual) {
        continue; // An exercise, test or draft is not a warning.
      }
      for (const reference of document.references) {
        // Only the issuer can replace or withdraw its own warning. A state
        // agency re-issues IMD's for its own districts and refers to it, and
        // the rest of IMD's area is still under warning.
        if (reference.sender === document.alert.issuedBy) {
          superseded.push({
            externalId: reference.identifier,
            issuedBy: reference.sender,
            by: document.alert.id,
          });
        }
      }
      if (!document.cancels) {
        keep({ alert: document.alert, resolved: true });
      }
      continue;
    }

    problems.push({ entry: index + 1, reason: read.problem });
    if (!item.title) {
      rejected += 1; // No details and no headline: nothing to show anyone.
      continue;
    }
    unresolved += 1;
    keep({
      resolved: false,
      alert: {
        id: item.link ?? `sachet:${item.title}|${item.pubDate ?? ''}`,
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
      },
    });
  }

  const dates = items.map((item) => toIso(item.pubDate)).filter((iso) => iso !== null);
  return {
    ok: true,
    source: feed.source,
    value: {
      entries: [...entries.values()],
      superseded,
      retrieved: items.length + unreadable,
      rejected,
      unresolved,
      duplicates,
      problems,
      oldest: dates.sort()[0] ?? null,
    },
  };
}
