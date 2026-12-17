import type { GeoPoint, PfzAdvisory, Position, SourceRef } from '@saagardrishti/shared';

import { buildUrl, fetchJson, type FetchOutcome } from './httpClient';
import { buildSourceRef } from './sourceRegistry';
import { env } from '../config/env';
import { query } from '../db/pool';
import { bearingDeg, nearestPointOnLines, roundTo } from '../utils/geo';
import { logger } from '../utils/logger';

/**
 * INCOIS adapters.
 *
 * Both endpoints are intentionally unconfigured by default. The PFZ GeoServer
 * host could not be confirmed as a stable public contract, and the service is
 * known to return 503 intermittently. Shipping a guessed URL would produce an
 * app that silently reports "no fishing zones" — the most dangerous possible
 * failure for this user. So:
 *
 *   - unconfigured  -> `unavailable`, with instructions in the note
 *   - configured and reachable -> live advisories, snapshotted to the database
 *   - configured and failing  -> the last snapshot, labelled `cached` with its age
 *
 * At no point is a fishing zone invented.
 */

const PFZ_SETUP_NOTE =
  'INCOIS PFZ source is not configured. Set INCOIS_PFZ_WFS_URL (and optionally ' +
  'INCOIS_PFZ_LAYER) to your verified INCOIS GeoServer endpoint — see docs/DATA_SOURCES.md.';

interface GeoJsonFeature {
  type: string;
  geometry: { type: string; coordinates: unknown } | null;
  properties: Record<string, unknown> | null;
}

interface GeoJsonCollection {
  type: string;
  features: GeoJsonFeature[];
}

function isCollection(raw: unknown): raw is GeoJsonCollection {
  return (
    typeof raw === 'object' &&
    raw !== null &&
    (raw as { type?: unknown }).type === 'FeatureCollection' &&
    Array.isArray((raw as { features?: unknown }).features)
  );
}

function coordinatePairs(value: unknown): Position[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap<Position>((pair) => {
    if (!Array.isArray(pair) || pair.length < 2) {
      return [];
    }
    const [lon, lat] = pair;
    if (
      typeof lon !== 'number' ||
      typeof lat !== 'number' ||
      !Number.isFinite(lon) ||
      !Number.isFinite(lat)
    ) {
      return [];
    }
    return [[lon, lat] as Position];
  });
}

/** Accepts LineString and MultiLineString; anything else yields no lines. */
function linesOf(geometry: GeoJsonFeature['geometry']): Position[][] {
  if (!geometry) {
    return [];
  }
  if (geometry.type === 'LineString') {
    const line = coordinatePairs(geometry.coordinates);
    return line.length > 0 ? [line] : [];
  }
  if (geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates
      .map((part) => coordinatePairs(part))
      .filter((line) => line.length > 0);
  }
  return [];
}

/**
 * INCOIS PFZ features carry the advisory date in varying forms. Reads an ISO
 * date, a `YYYY` + day-of-year pair, or returns null rather than guessing.
 */
export function deriveAdvisoryDate(properties: Record<string, unknown> | null): string | null {
  if (!properties) {
    return null;
  }

  for (const key of ['advisory_date', 'ADVISORY_DATE', 'date', 'DATE', 'valid_date']) {
    const value = properties[key];
    if (typeof value === 'string') {
      const parsed = Date.parse(value);
      if (!Number.isNaN(parsed)) {
        return new Date(parsed).toISOString().slice(0, 10);
      }
    }
  }

  const yearValue = properties.year ?? properties.YEAR ?? properties.Year;
  const doyValue =
    properties.doy ??
    properties.DOY ??
    properties.julian_day ??
    // The live INCOIS pfzlines layer spells it this way (checked 2026-12-12).
    properties.Julian_day ??
    properties.JULIAN_DAY;
  const year = Number(yearValue);
  const doy = Number(doyValue);

  if (Number.isInteger(year) && year > 1990 && Number.isInteger(doy) && doy >= 1 && doy <= 366) {
    const date = new Date(Date.UTC(year, 0, 1));
    date.setUTCDate(doy);
    return date.toISOString().slice(0, 10);
  }

  return null;
}

function toAdvisories(collection: GeoJsonCollection, origin: GeoPoint | null): PfzAdvisory[] {
  return collection.features.flatMap((feature, index) => {
    const lines = linesOf(feature.geometry);
    if (lines.length === 0) {
      return [];
    }

    const nearest = origin ? nearestPointOnLines(origin, lines) : null;
    const properties = feature.properties;

    return [
      {
        id: String(
          (properties?.id as string | number | undefined) ??
            (properties?.ID as string | number | undefined) ??
            `pfz-${index}`,
        ),
        advisoryDate: deriveAdvisoryDate(properties),
        lines,
        nearestPoint: nearest?.point ?? null,
        distanceKm: nearest ? roundTo(nearest.distanceKm, 2) : null,
        bearingDeg: nearest && origin ? Math.round(bearingDeg(origin, nearest.point)) : null,
        description:
          typeof properties?.description === 'string'
            ? properties.description
            : typeof properties?.remarks === 'string'
              ? properties.remarks
              : null,
        // Filled in by the PFZ agent, which checks each advisory's point
        // against the geofence; this datasource only parses INCOIS's feed.
        geofenceWarning: null,
      },
    ];
  });
}

async function saveSnapshot(collection: GeoJsonCollection): Promise<void> {
  try {
    const advisoryDate = collection.features
      .map((feature) => deriveAdvisoryDate(feature.properties))
      .filter((value): value is string => value !== null)
      .sort()
      .at(-1);

    await query(
      `INSERT INTO pfz_snapshots (source_id, advisory_date, feature_count, payload)
       VALUES ('incois-pfz', $1::date, $2, $3::jsonb)`,
      [advisoryDate ?? null, collection.features.length, JSON.stringify(collection)],
    );

    // Keep the archive bounded: the 30 most recent snapshots are plenty.
    await query(
      `DELETE FROM pfz_snapshots
        WHERE id NOT IN (
          SELECT id FROM pfz_snapshots ORDER BY fetched_at DESC LIMIT 30
        )`,
    );
  } catch (error) {
    logger.debug({ err: error }, 'Could not store PFZ snapshot');
  }
}

async function loadSnapshot(): Promise<{ collection: GeoJsonCollection; fetchedAt: Date } | null> {
  try {
    const { rows } = await query<{ payload: GeoJsonCollection; fetched_at: Date }>(
      'SELECT payload, fetched_at FROM pfz_snapshots ORDER BY fetched_at DESC LIMIT 1',
    );
    const row = rows[0];
    return row && isCollection(row.payload)
      ? { collection: row.payload, fetchedAt: row.fetched_at }
      : null;
  } catch (error) {
    logger.debug({ err: error }, 'Could not read PFZ snapshot');
    return null;
  }
}

export interface PfzResult {
  advisories: PfzAdvisory[];
  source: SourceRef;
}

export async function fetchPfzAdvisories(origin: GeoPoint | null): Promise<PfzResult> {
  const wfsBase = env.sources.incoisPfzWfsUrl;

  if (wfsBase === null) {
    const snapshot = await loadSnapshot();
    if (snapshot) {
      return {
        advisories: toAdvisories(snapshot.collection, origin),
        source: buildSourceRef({
          id: 'incois-pfz',
          status: 'cached',
          retrievedAt: snapshot.fetchedAt,
          note: 'Live INCOIS PFZ source is not configured; showing the stored snapshot.',
        }),
      };
    }
    return {
      advisories: [],
      source: buildSourceRef({ id: 'incois-pfz', status: 'unavailable', note: PFZ_SETUP_NOTE }),
    };
  }

  const url = buildUrl(wfsBase, {
    service: 'WFS',
    version: '1.0.0',
    request: 'GetFeature',
    typeName: env.sources.incoisPfzLayer,
    outputFormat: 'application/json',
    srsName: 'EPSG:4326',
  });

  const outcome: FetchOutcome<GeoJsonCollection> = await fetchJson<GeoJsonCollection>({
    sourceId: 'incois-pfz',
    url,
    cacheKey: `incois:pfz:${env.sources.incoisPfzLayer}`,
    ttlSeconds: 10_800,
    parse: (raw) => {
      if (!isCollection(raw)) {
        throw new Error('INCOIS PFZ endpoint did not return a GeoJSON FeatureCollection');
      }
      return raw;
    },
  });

  if (outcome.ok) {
    if (outcome.source.status === 'live') {
      void saveSnapshot(outcome.value);
    }
    return { advisories: toAdvisories(outcome.value, origin), source: outcome.source };
  }

  const snapshot = await loadSnapshot();
  if (snapshot) {
    const ageHours = Math.round((Date.now() - snapshot.fetchedAt.getTime()) / 3_600_000);
    return {
      advisories: toAdvisories(snapshot.collection, origin),
      source: buildSourceRef({
        id: 'incois-pfz',
        status: 'cached',
        retrievedAt: snapshot.fetchedAt,
        note: `INCOIS unreachable (${outcome.error}); showing the advisory stored ${ageHours} hour(s) ago. Confirm against the official bulletin before sailing.`,
      }),
    };
  }

  return { advisories: [], source: outcome.source };
}

/**
 * Chlorophyll-a from an ERDDAP griddap dataset.
 *
 * ERDDAP's griddap query grammar is dataset-specific, so the dataset id is
 * configuration rather than a hardcoded guess. Returns null — never a
 * fabricated concentration — when no dataset is configured or reachable.
 */
export async function fetchChlorophyll(
  location: GeoPoint,
): Promise<{ value: number | null; source: SourceRef }> {
  const base = env.sources.incoisErddapBase;
  const dataset = env.sources.incoisChlorophyllDataset;

  if (base === null || dataset === null) {
    return {
      value: null,
      source: buildSourceRef({
        id: 'incois-erddap',
        status: 'unavailable',
        note: 'No ocean-colour dataset configured (INCOIS_ERDDAP_BASE, INCOIS_CHLOROPHYLL_DATASET).',
      }),
    };
  }

  const lat = roundTo(location.latitude, 3);
  const lon = roundTo(location.longitude, 3);
  const url =
    `${base}/griddap/${encodeURIComponent(dataset)}.json` +
    `?chlorophyll[(last)][(${lat}):(${lat})][(${lon}):(${lon})]`;

  const outcome = await fetchJson<number | null>({
    sourceId: 'incois-erddap',
    url,
    cacheKey: `incois:chl:${dataset}:${lat}:${lon}`,
    ttlSeconds: 21_600,
    parse: (raw) => {
      // ERDDAP .json returns { table: { columnNames, rows } }.
      const table = (raw as { table?: { columnNames?: unknown; rows?: unknown } }).table;
      if (!table || !Array.isArray(table.columnNames) || !Array.isArray(table.rows)) {
        throw new Error('Unexpected ERDDAP response shape');
      }
      const columnIndex = table.columnNames.findIndex(
        (name) => typeof name === 'string' && name.toLowerCase().includes('chlor'),
      );
      if (columnIndex < 0) {
        throw new Error('ERDDAP response has no chlorophyll column');
      }
      for (const row of table.rows) {
        if (Array.isArray(row)) {
          const candidate = row[columnIndex];
          if (typeof candidate === 'number' && Number.isFinite(candidate)) {
            return roundTo(candidate, 4);
          }
        }
      }
      return null;
    },
  });

  return outcome.ok
    ? { value: outcome.value, source: outcome.source }
    : { value: null, source: outcome.source };
}
