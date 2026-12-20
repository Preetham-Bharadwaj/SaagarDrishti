import type { CycloneTrack, GeoPoint } from '@saagardrishti/shared';

import { fetchJson, type FetchOutcome } from './httpClient';
import { withDistances } from './imd';
import { env } from '../config/env';

/**
 * NASA EONET open severe-storm events (API v3, no key).
 *
 * Supplementary only, and the least of the cyclone reports: NASA says its events
 * are for visualisation and general information, and its North Indian Ocean
 * storms are taken from JTWC (the source link is JTWC's own file), so it never
 * confirms a JTWC report. The same search returns storms anywhere in the world;
 * only those in reach of the Indian coast are kept. An empty list is never "no
 * cyclone".
 */

const HOUR = 3_600_000;
/** Our own limit: a storm whose newest position is over a day old is not current. */
export const EONET_CURRENT_HOURS = 24;

/** As for GDACS: the North Indian Ocean and its approaches. */
const REGION = { minLon: 30, maxLon: 100, minLat: -10, maxLat: 32 } as const;

interface EonetGeometry {
  date?: unknown;
  type?: unknown;
  coordinates?: unknown;
  magnitudeValue?: unknown;
  magnitudeUnit?: unknown;
}

interface EonetEvent {
  id?: unknown;
  title?: unknown;
  closed?: unknown;
  sources?: Array<{ id?: unknown; url?: unknown }>;
  geometry?: EonetGeometry[];
}

/** Parses the event list into tracks, filtered to the region. Exported for tests. */
export function parseEonetStorms(raw: unknown, now = new Date()): CycloneTrack[] {
  const events = (raw as { events?: unknown } | null)?.events;
  if (!Array.isArray(events)) {
    throw new Error('Unexpected EONET response');
  }
  return (events as EonetEvent[]).flatMap((event) => {
    if (event.closed !== null && event.closed !== undefined) return [];
    const fixes = (event.geometry ?? []).flatMap((entry) => {
      const [longitude, latitude] = Array.isArray(entry.coordinates)
        ? entry.coordinates.map(Number)
        : [];
      const at = typeof entry.date === 'string' ? Date.parse(entry.date) : NaN;
      if (
        entry.type !== 'Point' ||
        longitude === undefined ||
        latitude === undefined ||
        !Number.isFinite(longitude) ||
        !Number.isFinite(latitude) ||
        Number.isNaN(at)
      ) {
        return [];
      }
      return [{ at, position: { latitude, longitude }, entry }];
    });
    const latest = fixes.reduce<(typeof fixes)[number] | null>(
      (best, fix) => (best === null || fix.at > best.at ? fix : best),
      null,
    );
    if (
      !latest ||
      now.getTime() - latest.at > EONET_CURRENT_HOURS * HOUR ||
      latest.position.longitude < REGION.minLon ||
      latest.position.longitude > REGION.maxLon ||
      latest.position.latitude < REGION.minLat ||
      latest.position.latitude > REGION.maxLat
    ) {
      return [];
    }
    const fromJtwc = (event.sources ?? []).some((source) => source.id === 'JTWC');
    const title = typeof event.title === 'string' ? event.title : 'Unnamed system';
    const name = title.replace(/^(tropical (cyclone|storm|depression)|cyclone)\s+/i, '') || title;
    const observed = fixes
      .sort((a, b) => a.at - b.at)
      .slice(-12)
      .map(({ at, position, entry }) => {
        const value = Number(entry.magnitudeValue);
        const knots = String(entry.magnitudeUnit ?? '').toLowerCase() === 'kts';
        return {
          name,
          observedAt: new Date(at).toISOString(),
          position,
          category: 'Storm event (NASA EONET)',
          meanWindKmh: null,
          // As JTWC gave it, when it came from JTWC; otherwise its averaging is unknown.
          wind:
            knots && Number.isFinite(value) && value > 0
              ? { value, unit: 'kt' as const, averagingMinutes: fromJtwc ? 1 : null }
              : null,
        };
      });
    return [
      {
        name,
        observed,
        forecast: [],
        nearestDistanceKm: null,
        sourceId: 'nasa-eonet',
        stormId: null,
        issuedAt: observed.at(-1)?.observedAt ?? null,
        issuedBy: fromJtwc ? 'Joint Typhoon Warning Center' : 'NASA EONET',
      },
    ];
  });
}

export async function fetchEonetStorms(
  near: GeoPoint | null,
  { background = false }: { background?: boolean } = {},
): Promise<FetchOutcome<CycloneTrack[]>> {
  const outcome = await fetchJson<CycloneTrack[]>({
    sourceId: 'nasa-eonet',
    url: env.sources.eonetStormsUrl,
    // Cached without distances or the time filter: both are applied per request.
    cacheKey: 'eonet:storms',
    ttlSeconds: 3600,
    timeoutMs: 8_000,
    retries: 1,
    parse: (raw) => parseEonetStorms(raw, new Date(0)),
    ...(background ? { insist: true } : { patienceMs: 1_200 }),
  });
  if (!outcome.ok) return outcome;
  const now = Date.now();
  const current = outcome.value.filter(
    (track) => now - Date.parse(track.issuedAt ?? '') < EONET_CURRENT_HOURS * HOUR,
  );
  return { ...outcome, value: withDistances(current, near) };
}
