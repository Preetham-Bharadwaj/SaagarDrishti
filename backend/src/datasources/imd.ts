import type { CycloneFix, CycloneTrack, GeoPoint, MarineBulletin } from '@saagardrishti/shared';

import { fetchJson, type FetchOutcome } from './httpClient';
import { env } from '../config/env';
import { haversineKm, roundTo } from '../utils/geo';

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
 * IMD's API requires both an `x-api-key` and an `Authorization: Bearer <JWT>`
 * header. Returns them only when both are configured; otherwise an empty object,
 * so the request still goes out and fails with a clear 401 the dashboard reports.
 */
function imdAuthHeaders(): Record<string, string> {
  const key = env.sources.imdApiKey;
  const token = env.sources.imdAuthToken;
  if (!key || !token) {
    return {};
  }
  return { 'x-api-key': key, Authorization: `Bearer ${token}` };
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
    url: `${env.sources.imdApiBase}/cyclone_track`,
    cacheKey: 'imd:cyclone_track',
    ttlSeconds: 1800,
    headers: imdAuthHeaders(),
    parse: (raw) => {
      if (typeof raw !== 'object' || raw === null) {
        throw new Error('Unexpected IMD cyclone response');
      }
      const data = (raw as { data?: unknown }).data;
      if (data === undefined || data === null) {
        return [];
      }

      const container = typeof data === 'object' ? (data as Row) : {};
      const observed = parseFixes(container.observed);
      const forecast = parseFixes(container.forecast);

      const all = [...observed, ...forecast];
      if (all.length === 0) {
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

      return [...byName.entries()].map(([name, entry]) => ({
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

function parseBulletins(raw: unknown, kind: MarineBulletin['kind']): MarineBulletin[] {
  const rows = Array.isArray(raw) ? toArray(raw) : toArray((raw as { data?: unknown })?.data);

  return rows.flatMap((row, index) => {
    const id = asString(row, 'Id', 'ID', 'id') ?? `${kind}-${index}`;
    const warning = asString(row, 'TTT Warning', 'Warning', 'warning');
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
      },
    ];
  });
}

/** Sea-area bulletin: offshore conditions for the Indian Ocean sea areas. */
export async function fetchSeaAreaBulletins(): Promise<FetchOutcome<MarineBulletin[]>> {
  return fetchJson<MarineBulletin[]>({
    sourceId: 'imd-marine-bulletin',
    url: `${env.sources.imdApiBase}/seabulletin`,
    cacheKey: 'imd:seabulletin',
    ttlSeconds: 3600,
    headers: imdAuthHeaders(),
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
    headers: imdAuthHeaders(),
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
    headers: imdAuthHeaders(),
    parse: (raw) => {
      const rows = Array.isArray(raw) ? toArray(raw) : toArray((raw as { data?: unknown })?.data);
      return rows.flatMap((row, index) => {
        const warning = asString(row, 'Warning', 'warning');
        if (warning === null) {
          return [];
        }
        return [
          {
            id: `port:${asString(row, 'Port Id', 'PortId', 'Id') ?? index}`,
            kind: 'port' as const,
            issuedBy: asString(row, 'Issued By', 'Issued by') ?? 'India Meteorological Department',
            validFrom: asString(row, 'Date of Issue', 'DateOfIssue'),
            validity: null,
            area: asString(row, 'Port Name', 'PortName'),
            warning,
            wind: null,
            seaCondition: null,
            weather: null,
            visibility: null,
          },
        ];
      });
    },
  });
}
