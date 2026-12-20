import type { GeoPoint, PfzAdvisory, Position, SourceRef } from '@saagardrishti/shared';

import { buildUrl, fetchJson, type FetchOutcome } from './httpClient';
import { buildSourceRef } from './sourceRegistry';
import { env } from '../config/env';
import { query } from '../db/pool';
import { bearingDeg, nearestPointOnLines, roundTo } from '../utils/geo';
import { logger } from '../utils/logger';
import { packJson, unpackJson } from '../utils/packed';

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

const NOT_SET_UP_NOTE = 'We cannot read this source at the moment.';
const FROM_STORE_NOTE =
  'This is the list stored earlier. Check the date against the official bulletin before you go.';
let setupSaid = false;

/** What to do about it is for whoever runs the server, so it goes to the log. */
function reportMissingSetup(): void {
  if (setupSaid) return;
  setupSaid = true;
  logger.warn('INCOIS_PFZ_WFS_URL is not set: see docs/DATA_SOURCES.md');
}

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

/** The first of `keys`, whatever its letter case, read as a time. */
function timeOf(
  properties: Record<string, unknown> | null,
  keys: readonly string[],
  endOfDay: boolean,
): string | null {
  const entry = Object.entries(properties ?? {}).find(([key]) => keys.includes(key.toLowerCase()));
  if (typeof entry?.[1] !== 'string') return null;
  const text = entry[1].trim();
  // A bare date means that day in India, the whole of it.
  const parsed = Date.parse(
    /^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T${endOfDay ? '23:59:59' : '00:00:00'}+05:30` : text,
  );
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

/**
 * The validity INCOIS states for an advisory. The live layer had no such field
 * when it was checked (2026-12-17), so this is normally null and the advisory
 * is reported as "validity not stated"; it is here to be honoured if given.
 */
export function deriveValidity(properties: Record<string, unknown> | null): {
  validFrom: string | null;
  validTo: string | null;
} {
  return {
    validFrom: timeOf(properties, ['valid_from', 'validfrom'], false),
    validTo: timeOf(properties, ['valid_to', 'validto', 'valid_upto', 'validupto'], true),
  };
}

/**
 * INCOIS's own identifier (`UID`, for example 2026350001: year, day, number).
 * Without one the id follows the position in the list, which changes between
 * bulletins, so callers must also match such a zone by where it is.
 */
const advisoryId = (properties: Record<string, unknown> | null, index: number): string =>
  String(
    [properties?.UID, properties?.uid, properties?.id, properties?.ID].find(
      (value) => typeof value === 'string' || typeof value === 'number',
    ) ?? `pfz-${index}`,
  );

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
        id: advisoryId(properties, index),
        advisoryDate: deriveAdvisoryDate(properties),
        ...deriveValidity(properties),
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

/** The bulletin stored last, so that the same one is not sent again. */
let saved: { text: string; at: number; id: string } | null = null;

/**
 * Stores a bulletin that has just been read from INCOIS. It is over a megabyte:
 * storing it again with every answer once kept a slow line to the database busy
 * for minutes. One that has not changed only gets its time updated.
 */
async function saveSnapshot(collection: GeoJsonCollection, readAt: number): Promise<void> {
  if (saved && readAt <= saved.at) return;
  const text = JSON.stringify(collection);
  const previous = saved;
  saved = { text, at: readAt, id: previous?.id ?? '' };
  try {
    if (previous?.id && previous.text === text) {
      const { rowCount } = await query(
        'UPDATE pfz_snapshots SET fetched_at = now() WHERE id::text = $1',
        [previous.id],
      );
      if (rowCount) return;
    }
    const advisoryDate = collection.features
      .map((feature) => deriveAdvisoryDate(feature.properties))
      .filter((value): value is string => value !== null)
      .sort()
      .at(-1);

    const { rows } = await query<{ id: string }>(
      `INSERT INTO pfz_snapshots (source_id, advisory_date, feature_count, payload)
       VALUES ('incois-pfz', $1::date, $2, $3::jsonb) RETURNING id::text AS id`,
      [advisoryDate ?? null, collection.features.length, packJson(collection)],
    );
    saved = { text, at: readAt, id: rows[0]?.id ?? '' };
    held = null;

    // Keep the archive bounded: the 30 most recent snapshots are plenty.
    await query(
      `DELETE FROM pfz_snapshots
        WHERE id NOT IN (
          SELECT id FROM pfz_snapshots ORDER BY fetched_at DESC LIMIT 30
        )`,
    );
  } catch (error) {
    saved = previous;
    logger.debug({ err: error }, 'Could not store PFZ snapshot');
  }
}

/** Read once and kept a while: it is over a megabyte, and an answer is waiting. */
const SNAPSHOT_KEPT_MS = 10 * 60_000;
type Snapshot = { collection: GeoJsonCollection; fetchedAt: Date };
let held: { at: number; value: Promise<Snapshot | null> } | null = null;

function loadSnapshot(): Promise<Snapshot | null> {
  if (held && Date.now() - held.at < SNAPSHOT_KEPT_MS) return held.value;
  const value = readSnapshot();
  const entry = { at: Date.now(), value };
  held = entry;
  void value.then((snapshot) => {
    if (!snapshot && held === entry) held = null;
  });
  return value;
}

/** Test seam: forgets what is held in memory, not what is stored. */
export function forgetSnapshots(): void {
  held = null;
  saved = null;
}

async function readSnapshot(): Promise<Snapshot | null> {
  try {
    const { rows } = await query<{ payload: GeoJsonCollection; fetched_at: Date }>(
      // An empty bulletin is not worth falling back to: "INCOIS listed nothing
      // then" would be read as "there are no zones now".
      `SELECT payload, fetched_at FROM pfz_snapshots
        WHERE feature_count > 0 ORDER BY fetched_at DESC LIMIT 1`,
    );
    const row = rows[0];
    const collection = row ? unpackJson<GeoJsonCollection>(row.payload) : null;
    return row && isCollection(collection) ? { collection, fetchedAt: row.fetched_at } : null;
  } catch (error) {
    logger.debug({ err: error }, 'Could not read PFZ snapshot');
    return null;
  }
}

export interface PfzResult {
  advisories: PfzAdvisory[];
  source: SourceRef;
  /** True when the stored copy is used because INCOIS did not answer. */
  stored: boolean;
  /** Entries INCOIS listed that could not be read. */
  unreadable: number;
}

/** Entries without a readable line, and entries the server held back. */
function unreadableIn(collection: GeoJsonCollection): number {
  const matched = Number((collection as { numberMatched?: unknown }).numberMatched);
  const withheld = Number.isFinite(matched) ? matched - collection.features.length : 0;
  return (
    collection.features.filter((feature) => linesOf(feature.geometry).length === 0).length +
    Math.max(0, withheld)
  );
}

const fromStore = (collection: GeoJsonCollection, origin: GeoPoint | null, source: SourceRef) => ({
  advisories: toAdvisories(collection, origin),
  source,
  stored: true,
  unreadable: unreadableIn(collection),
});

/**
 * INCOIS is slow at times: a first request has taken over half a minute. An
 * answer cannot wait that long, so it tries twice and then uses the stored
 * advisory, labelled as stored. The background refresh can wait, and keeps
 * that stored copy recent.
 */
const ANSWER_FETCH = { timeoutMs: 11_000, retries: 1 };
/**
 * How long an answer waits for INCOIS before it looks at the stored list, and
 * how recent that has to be. It is still labelled as stored, and each zone in it
 * is still judged by its own date. The request goes on, for the next question.
 */
const PATIENCE_MS = 3_500;
const RECENT_STORE_MS = 12 * 3_600_000;

async function storedIfSlow(live: Promise<unknown>): Promise<Snapshot | null> {
  const answered = live.then(() => null);
  let timer: NodeJS.Timeout | undefined;
  const impatient = new Promise<'slow'>((resolve) => {
    timer = setTimeout(() => resolve('slow'), PATIENCE_MS);
  });
  const first = await Promise.race([answered, impatient]);
  clearTimeout(timer);
  if (first === null) return null;
  const stored = loadSnapshot().then((snapshot) =>
    snapshot && Date.now() - snapshot.fetchedAt.getTime() <= RECENT_STORE_MS ? snapshot : answered,
  );
  return Promise.race([answered, stored]);
}

const BACKGROUND_FETCH = { timeoutMs: 60_000, retries: 2, insist: true };

export async function fetchPfzAdvisories(
  origin: GeoPoint | null,
  options: { background?: boolean } = {},
): Promise<PfzResult> {
  const wfsBase = env.sources.incoisPfzWfsUrl;

  if (wfsBase === null) {
    reportMissingSetup();
    const snapshot = await loadSnapshot();
    if (snapshot) {
      return fromStore(
        snapshot.collection,
        origin,
        buildSourceRef({
          id: 'incois-pfz',
          status: 'cached',
          retrievedAt: snapshot.fetchedAt,
          reason: 'access',
          note: FROM_STORE_NOTE,
        }),
      );
    }
    return {
      advisories: [],
      stored: false,
      unreadable: 0,
      source: buildSourceRef({
        id: 'incois-pfz',
        status: 'unavailable',
        reason: 'access',
        note: NOT_SET_UP_NOTE,
      }),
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

  const live: Promise<FetchOutcome<GeoJsonCollection>> = fetchJson<GeoJsonCollection>({
    sourceId: 'incois-pfz',
    url,
    cacheKey: `incois:pfz:${env.sources.incoisPfzLayer}`,
    ttlSeconds: 10_800,
    ...(options.background ? BACKGROUND_FETCH : ANSWER_FETCH),
    // `pfz_snapshots` is its stored copy.
    persist: false,
    parse: (raw) => {
      if (!isCollection(raw)) {
        throw new Error('INCOIS PFZ endpoint did not return a GeoJSON FeatureCollection');
      }
      return raw;
    },
  });

  if (!options.background) {
    const stored = await storedIfSlow(live);
    if (stored) {
      return fromStore(
        stored.collection,
        origin,
        buildSourceRef({
          id: 'incois-pfz',
          status: 'cached',
          retrievedAt: stored.fetchedAt,
          reason: 'slow',
          note: FROM_STORE_NOTE,
        }),
      );
    }
  }
  const outcome = await live;

  if (outcome.ok) {
    if (outcome.source.status === 'live') {
      void saveSnapshot(outcome.value, Date.parse(outcome.source.retrievedAt ?? '') || Date.now());
    }
    return {
      advisories: toAdvisories(outcome.value, origin),
      source: outcome.source,
      // `cached` is an expired copy handed back because the request failed.
      stored: outcome.source.status === 'cached',
      unreadable: unreadableIn(outcome.value),
    };
  }

  const snapshot = await loadSnapshot();
  if (snapshot) {
    return fromStore(
      snapshot.collection,
      origin,
      buildSourceRef({
        id: 'incois-pfz',
        status: 'cached',
        retrievedAt: snapshot.fetchedAt,
        ...(outcome.source.reason ? { reason: outcome.source.reason } : {}),
        note: FROM_STORE_NOTE,
      }),
    );
  }

  return { advisories: [], source: outcome.source, stored: false, unreadable: 0 };
}

/**
 * Chlorophyll-a from an INCOIS ERDDAP griddap dataset, where one is set.
 *
 * ERDDAP's griddap query grammar is dataset-specific, so the dataset id is
 * configuration rather than a hardcoded guess. Returns null — never a
 * fabricated concentration — when no dataset is configured or reachable.
 */
export async function fetchIncoisChlorophyll(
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
        reason: 'access',
        note: NOT_SET_UP_NOTE,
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
