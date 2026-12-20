import type { CycloneFix, CycloneTrack, GeoPoint, MarineBulletin } from '@saagardrishti/shared';

import { fetchJson, type FetchOutcome } from './httpClient';
import { env } from '../config/env';
import { haversineKm, roundTo } from '../utils/geo';

/**
 * Two tries here and two at GDACS must fit in the 30 s an agent is given:
 * when they did not, a slow IMD cost the wave and wind forecast read beside it.
 * A feed that misses this is reported as not read, never as "no warnings".
 */
const FEED_LIMITS = { timeoutMs: 7_000, retries: 1 } as const;

/**
 * Adapter for the India Meteorological Department public API
 * (https://api.imd.gov.in/public/api_reference.html).
 *
 * Field names in these responses contain spaces and dots and vary in case
 * between endpoints, so every read goes through tolerant helpers. A single
 * malformed record is skipped rather than failing the whole fetch — a
 * government feed having one odd row must not cost a fisherman their forecast.
 */

type Row = Record<string, unknown>;

/**
 * IMD's API wants an `x-api-key` and an `Authorization: Bearer <JWT>` header.
 * Without both it refuses every request, so it is not asked: its five endpoints
 * used to be waited for by every question only to be told so. Pointed at
 * another address (`IMD_API_BASE`), it is asked as it stands.
 */
function imdAccess(): { headers: Record<string, string>; locked: boolean } {
  const { imdApiKey: key, imdAuthToken: token, imdApiBase } = env.sources;
  return key && token
    ? { headers: { 'x-api-key': key, Authorization: `Bearer ${token}` }, locked: false }
    : { headers: {}, locked: /(^|\.)imd\.gov\.in$/.test(new URL(imdApiBase).hostname) };
}

function asString(row: Row, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
  }
  return null;
}

function asNumber(row: Row, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string') {
      // Values like "50-60" (a range) resolve to their midpoint.
      const range = /^\s*(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\s*$/.exec(value);
      if (range?.[1] !== undefined && range[2] !== undefined) {
        return (Number(range[1]) + Number(range[2])) / 2;
      }
      const parsed = Number.parseFloat(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return null;
}

/** IMD writes cyclone fix times as `DD.MM.YY/HHMM`. */
export function parseImdDateTime(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const match = /^(\d{2})\.(\d{2})\.(\d{2})\/(\d{2})(\d{2})$/.exec(value.trim());
  if (match) {
    const [, dd, mm, yy, hh, min] = match;
    const year = 2000 + Number(yy);
    const iso = `${year}-${mm}-${dd}T${hh}:${min}:00Z`;
    const parsed = Date.parse(iso);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  const direct = Date.parse(value);
  return Number.isNaN(direct) ? null : new Date(direct).toISOString();
}

function toArray(raw: unknown): Row[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is Row => typeof item === 'object' && item !== null);
  }
  return [];
}

function parseFixes(raw: unknown): CycloneFix[] {
  return toArray(raw).flatMap((row) => {
    const latitude = asNumber(row, 'lat', 'Lat', 'LAT', 'latitude');
    const longitude = asNumber(row, 'lon', 'Lon', 'LON', 'longitude');
    if (
      latitude === null ||
      longitude === null ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    ) {
      return [];
    }
    return [
      {
        name: asString(row, 'CYCLONE_NAME', 'Cyclone_Name', 'name') ?? 'Unnamed system',
        observedAt: parseImdDateTime(asString(row, 'Date/Time', 'DateTime', 'date_time')),
        position: { latitude, longitude },
        category: asString(row, 'Category', 'category') ?? 'Unknown',
        meanWindKmh: asNumber(row, 'Mean MSW (kmph)', 'MSW range (kmph)', 'Mean MSW'),
      },
    ];
  });
}

/**
 * Current cyclone track. Returns an empty array when no system is active,
 * which is the normal state for most of the year.
 */
export async function fetchCycloneTracks(
  near: GeoPoint | null,
): Promise<FetchOutcome<CycloneTrack[]>> {
  // The parsed value is cached and shared by every caller, so it must not hold
  // one caller's distance; distances are added per request afterwards.
  const outcome = await fetchJson<CycloneTrack[]>({
    sourceId: 'imd-cyclone',
    url: `${env.sources.imdApiBase}/cyclonetrack`,
    cacheKey: 'imd:cyclonetrack',
    ttlSeconds: 1800,
    ...imdAccess(),
    ...FEED_LIMITS,
    parse: (raw) => {
      if (typeof raw !== 'object' || raw === null) {
        throw new Error('Unexpected IMD cyclone response');
      }
      const { data, status } = raw as { data?: unknown; status?: unknown };
      if (data === undefined || data === null) {
        // "None" only from an answer that says it is one, never from an error body.
        if (status === true) return [];
        throw new Error('Unexpected IMD cyclone response');
      }

      const container = typeof data === 'object' ? (data as Row) : {};
      const observed = parseFixes(container.observed);
      const forecast = parseFixes(container.forecast);

      const listed = toArray(container.observed).length + toArray(container.forecast).length;
      const all = [...observed, ...forecast];
      if (all.length === 0) {
        if (listed > 0) throw new Error('No position in the IMD cyclone track could be read');
        return [];
      }

      // Group by storm name: IMD can report more than one system at a time.
      const byName = new Map<string, { observed: CycloneFix[]; forecast: CycloneFix[] }>();
      for (const fix of observed) {
        const entry = byName.get(fix.name) ?? { observed: [], forecast: [] };
        entry.observed.push(fix);
        byName.set(fix.name, entry);
      }
      for (const fix of forecast) {
        const entry = byName.get(fix.name) ?? { observed: [], forecast: [] };
        entry.forecast.push(fix);
        byName.set(fix.name, entry);
      }

      return [...byName.entries()]
        .filter(([, entry]) => isRecent(entry))
        .map(([name, entry]) => ({
          name,
          observed: entry.observed,
          forecast: entry.forecast,
          nearestDistanceKm: null,
          sourceId: 'imd-cyclone',
        }));
    },
  });
  return outcome.ok ? { ...outcome, value: withDistances(outcome.value, near) } : outcome;
}

/** Sets each track's distance from `near` to its closest observed or forecast fix. */
export function withDistances(tracks: CycloneTrack[], near: GeoPoint | null): CycloneTrack[] {
  return tracks.map((track) => {
    const fixes = [...track.observed, ...track.forecast];
    return {
      ...track,
      nearestDistanceKm:
        near === null || fixes.length === 0
          ? null
          : roundTo(Math.min(...fixes.map((fix) => haversineKm(near, fix.position))), 1),
    };
  });
}

/** The track may still hold a storm that is over. Two days is our own limit, not IMD's. */
const STORM_OVER_MS = 48 * 3_600_000;

function isRecent({ observed, forecast }: { observed: CycloneFix[]; forecast: CycloneFix[] }) {
  const times = [...observed, ...forecast].map((fix) => Date.parse(fix.observedAt ?? ''));
  // One that cannot be dated is kept: a storm too many is better than one missed.
  return times.some((at) => Number.isNaN(at) || Date.now() - at < STORM_OVER_MS);
}

/** IMD writes "NIL", "NIL at all Ports" and the like where it has no warning. */
const NIL = /^(nil|none|no warnings?|n\/?a|-+)(\s+(at|for|over)\s+all\s+(the\s+)?ports?)?\s*\.?$/i;

const orNone = (text: string | null): string | null => (text && !NIL.test(text) ? text : null);

/** The rows, or an error: an error body or a login page is not an empty bulletin. */
function rowsOf(raw: unknown): Row[] {
  const list = Array.isArray(raw) ? raw : (raw as { data?: unknown } | null)?.data;
  if (!Array.isArray(list)) throw new Error('Unexpected IMD bulletin response');
  return toArray(list);
}

/** IMD may list one bulletin twice, before and after a change. The newer is kept. */
function newestOfEach(bulletins: MarineBulletin[]): MarineBulletin[] {
  const byId = new Map<string, MarineBulletin>();
  for (const bulletin of bulletins) {
    const held = byId.get(bulletin.id);
    const stamp = (item: MarineBulletin) => item.updatedAt ?? item.validFrom ?? '';
    // "YYYY-MM-DD HH:MM:SS" sorts by time as text.
    if (!held || stamp(bulletin) >= stamp(held)) byId.set(bulletin.id, bulletin);
  }
  return [...byId.values()];
}

/** Exported for tests. */
export function parseBulletins(raw: unknown, kind: MarineBulletin['kind']): MarineBulletin[] {
  const rows = rowsOf(raw);

  const read = rows.flatMap((row, index) => {
    const id = asString(row, 'Id', 'ID', 'id') ?? `${kind}-${index}`;
    const storm = orNone(asString(row, 'TTT Warning', 'Warning', 'warning'));
    // A signal hoisted at a port is a warning in its own right.
    const signal = orNone(asString(row, 'Port Signal', 'PortSignal'));
    const warning = [storm, signal && `Port signal: ${signal}`].filter(Boolean).join('. ') || null;
    const wind = asString(row, 'Wind', 'wind');
    const sea = asString(row, 'Sea Condition', 'SeaCondition');

    // A bulletin with no meteorological content at all is not worth quoting.
    if (warning === null && wind === null && sea === null) {
      return [];
    }

    return [
      {
        id: `${kind}:${id}`,
        kind,
        issuedBy:
          asString(row, 'Issued by', 'Issued By', 'issued_by') ?? 'India Meteorological Department',
        validFrom: asString(row, 'Valid From', 'ValidFrom'),
        validity: asString(row, 'Validity', 'validity'),
        area: asString(row, 'Layer', 'Area', 'Port Name'),
        warning,
        wind,
        seaCondition: sea,
        weather: asString(row, 'Weather', 'weather'),
        visibility: asString(row, 'Visibility', 'visibility'),
        updatedAt: asString(row, 'Update Time', 'UpdateTime'),
      },
    ];
  });
  if (rows.length > 0 && read.length === 0) {
    throw new Error('No IMD bulletin in the response could be read');
  }
  return newestOfEach(read);
}

/** Sea-area bulletin: offshore conditions for the Indian Ocean sea areas. */
export async function fetchSeaAreaBulletins(): Promise<FetchOutcome<MarineBulletin[]>> {
  return fetchJson<MarineBulletin[]>({
    sourceId: 'imd-marine-bulletin',
    url: `${env.sources.imdApiBase}/seabulletin`,
    cacheKey: 'imd:seabulletin',
    ttlSeconds: 3600,
    ...imdAccess(),
    ...FEED_LIMITS,
    parse: (raw) => parseBulletins(raw, 'sea_area'),
  });
}

/** Coastal bulletin: conditions and port signals along the coast. */
export async function fetchCoastalBulletins(): Promise<FetchOutcome<MarineBulletin[]>> {
  return fetchJson<MarineBulletin[]>({
    sourceId: 'imd-marine-bulletin',
    url: `${env.sources.imdApiBase}/coastalbulletin`,
    cacheKey: 'imd:coastalbulletin',
    ttlSeconds: 3600,
    ...imdAccess(),
    ...FEED_LIMITS,
    parse: (raw) => parseBulletins(raw, 'coastal'),
  });
}

/** Port warnings, including the signal number hoisted at each port. */
export async function fetchPortWarnings(): Promise<FetchOutcome<MarineBulletin[]>> {
  return fetchJson<MarineBulletin[]>({
    sourceId: 'imd-port-warning',
    url: `${env.sources.imdApiBase}/portwarning`,
    cacheKey: 'imd:portwarning',
    ttlSeconds: 3600,
    ...imdAccess(),
    ...FEED_LIMITS,
    parse: parsePortWarnings,
  });
}

/** Only the ports that have a warning. Exported for tests. */
export function parsePortWarnings(raw: unknown): MarineBulletin[] {
  const rows = rowsOf(raw);
  const known = rows.filter((row) => asString(row, 'Port Id', 'PortId', 'Id', 'Port Name'));
  if (rows.length > 0 && known.length === 0) {
    throw new Error('No IMD port warning in the response could be read');
  }
  const ports = known.map((row): MarineBulletin => {
    const name = asString(row, 'Port Name', 'PortName');
    return {
      id: `port:${asString(row, 'Port Id', 'PortId', 'Id') ?? name}`,
      kind: 'port',
      issuedBy: asString(row, 'Issued By', 'Issued by') ?? 'India Meteorological Department',
      validFrom: asString(row, 'Date of Issue', 'DateOfIssue'),
      validity: null,
      area: name,
      warning: orNone(asString(row, 'Warning', 'warning')),
      wind: null,
      seaCondition: null,
      weather: null,
      visibility: null,
    };
  });
  // The newest word on each port first, and only then whether it is a warning:
  // a later "NIL" ends the one before it.
  return newestOfEach(ports).filter(({ warning }) => warning !== null);
}
