import type { CycloneTrack, GeoPoint } from '@saagardrishti/shared';

import { fetchJson, type FetchOutcome } from './httpClient';
import { fetchCycloneTracks, withDistances } from './imd';
import { roundTo } from '../utils/geo';

/**
 * GDACS (UN/EU Global Disaster Alert and Coordination System) tropical-cyclone
 * events: a public, key-free feed that aggregates JTWC and RSMC advisories.
 *
 * Used only as a fallback when the IMD cyclone feed is unavailable (IMD's API
 * needs credentials issued by IMD). It is labelled as GDACS everywhere, never as
 * IMD: IMD remains the authority a fisherman is required to follow.
 */
const GDACS_EVENTS_URL = 'https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH';

/**
 * Systems that matter to the Indian coast: the North Indian Ocean (Arabian Sea,
 * Bay of Bengal) and its approaches. A storm off Madagascar is not news here.
 */
const REGION = { minLon: 30, maxLon: 100, minLat: -10, maxLat: 32 } as const;

interface GdacsFeature {
  geometry?: { type?: string; coordinates?: unknown } | null;
  properties?: Record<string, unknown> | null;
}

function isCurrent(value: unknown): boolean {
  return value === true || (typeof value === 'string' && value.toLowerCase() === 'true');
}

function windKmh(properties: Record<string, unknown>): number | null {
  const severity = properties.severitydata as Record<string, unknown> | undefined;
  const value = Number(severity?.severity);
  const unit = String(severity?.severityunit ?? '').toLowerCase();
  return Number.isFinite(value) && value > 0 && unit.includes('km') ? roundTo(value, 0) : null;
}

/** Parses a GDACS event list into tracks. Exported for tests. */
export function parseGdacsCyclones(raw: unknown): CycloneTrack[] {
  if (raw === null) {
    // HTTP 204: GDACS has no cyclone event in the requested window.
    return [];
  }
  if (typeof raw !== 'object') {
    throw new Error('Unexpected GDACS response');
  }
  const features = (raw as { features?: unknown }).features;
  if (!Array.isArray(features)) {
    // GDACS answers an empty search with no feature list at all.
    return [];
  }

  return (features as GdacsFeature[]).flatMap((feature) => {
    const properties = feature.properties ?? {};
    if (properties.eventtype !== 'TC' || !isCurrent(properties.iscurrent)) {
      return [];
    }
    const coordinates = feature.geometry?.coordinates;
    if (feature.geometry?.type !== 'Point' || !Array.isArray(coordinates)) {
      return [];
    }
    const [longitude, latitude] = coordinates.map(Number);
    if (
      longitude === undefined ||
      latitude === undefined ||
      !Number.isFinite(longitude) ||
      !Number.isFinite(latitude) ||
      longitude < REGION.minLon ||
      longitude > REGION.maxLon ||
      latitude < REGION.minLat ||
      latitude > REGION.maxLat
    ) {
      return [];
    }

    const position = { latitude, longitude };
    const name =
      (typeof properties.eventname === 'string' && properties.eventname) ||
      (typeof properties.name === 'string' && properties.name) ||
      'Unnamed system';
    const severity = properties.severitydata as Record<string, unknown> | undefined;
    const category =
      typeof severity?.severitytext === 'string' && severity.severitytext.length > 0
        ? severity.severitytext
        : `GDACS ${String(properties.alertlevel ?? 'unknown')} alert`;
    const observedAt =
      typeof properties.todate === 'string' && properties.todate.length > 0
        ? // GDACS times are UTC without a zone suffix.
          new Date(`${properties.todate.replace(/Z$/, '')}Z`).toISOString()
        : null;

    return [
      {
        name,
        // GDACS's event list carries the latest position only; no forecast track.
        observed: [{ name, observedAt, position, category, meanWindKmh: windKmh(properties) }],
        forecast: [],
        nearestDistanceKm: null,
        sourceId: 'gdacs-cyclone',
      },
    ];
  });
}

export async function fetchGdacsCyclones(
  near: GeoPoint | null,
  { background = false }: { background?: boolean } = {},
): Promise<FetchOutcome<CycloneTrack[]>> {
  const now = new Date();
  const from = new Date(now.getTime() - 14 * 86_400_000);
  const day = (date: Date) => date.toISOString().slice(0, 10);

  // Cached without distances (shared by every caller); see fetchCycloneTracks.
  const outcome = await fetchJson<CycloneTrack[]>({
    sourceId: 'gdacs-cyclone',
    url: `${GDACS_EVENTS_URL}?eventlist=TC&fromDate=${day(from)}&toDate=${day(now)}`,
    cacheKey: 'gdacs:tc',
    ttlSeconds: 1800,
    parse: parseGdacsCyclones,
    timeoutMs: 12_000,
    retries: 1,
    // The poller keeps this read, so a question seldom asks for itself. GDACS at
    // its slowest once held a whole answer back for twelve seconds.
    ...(background ? { insist: true, refresh: true } : { patienceMs: 4_000 }),
  });
  return outcome.ok ? { ...outcome, value: withDistances(outcome.value, near) } : outcome;
}

/** IMD normally answers, or refuses, well within this. */
const HEAD_START_MS = 1_200;

/**
 * IMD's cyclone track when it answers; GDACS when IMD is unconfigured or down.
 * IMD stays first because it is the authority; the fallback is named as such.
 */
export async function fetchCyclonesWithFallback(
  near: GeoPoint | null,
): Promise<{ primary: FetchOutcome<CycloneTrack[]>; used: FetchOutcome<CycloneTrack[]> }> {
  const asked = fetchCycloneTracks(near);
  // A slow IMD must not cost its whole wait and then GDACS's as well: the
  // fallback sets off after a moment, and is used only if IMD fails.
  const soon = new Promise<null>((resolve) => setTimeout(() => resolve(null), HEAD_START_MS));
  const early = await Promise.race([asked, soon]);
  const fallback = early?.ok ? null : fetchGdacsCyclones(near);
  const primary = early ?? (await asked);
  if (primary.ok) {
    return { primary, used: primary };
  }
  return { primary, used: await (fallback ?? fetchGdacsCyclones(near)) };
}
