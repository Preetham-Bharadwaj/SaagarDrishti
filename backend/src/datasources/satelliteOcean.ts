import type { GeoPoint, OceanComparison, SatellitePeriod, SourceRef } from '@saagardrishti/shared';

import { fetchJson, type FetchOutcome } from './httpClient';
import { fetchIncoisChlorophyll } from './incois';
import { env } from '../config/env';
import { roundTo } from '../utils/geo';

/**
 * Satellite measurements of the sea from NOAA CoastWatch: free, no key, and
 * free to reuse. CoastWatch gives the same images out through two servers. Its
 * THREDDS server is asked first, because it answers in a second or two; its
 * ERDDAP server, which has days when it does not answer at all, is the backup.
 *
 * Both are grids of daily images. Cloud hides the sea from the chlorophyll
 * sensor on many days, so a value here is the middle of the clear readings in
 * the last ten images, and always travels with the dates of those images. It
 * is never called "now", and a place with too few clear readings has no value.
 */

type Measure = OceanComparison['measure'];

interface Dataset {
  id: string;
  variable: string;
  /** Index parts between the time and the position. */
  between: string;
  /** Which way the dataset's latitude axis runs; ERDDAP wants it that way round. */
  northFirst: boolean;
  /** Grid cells skipped, so that both sets are read about every 8-10 km. */
  stride: number;
  /** Days skipped in earlier years. A set without cloud gaps needs few images. */
  pastDayStep: number;
  sourceId: 'noaa-chlorophyll' | 'noaa-sst';
  unit: OceanComparison['unit'];
  min: number;
  max: number;
  grid: Grid;
}

/** The same images on the THREDDS server, which wants places in its grid, not degrees. */
interface Grid {
  path: string;
  /** Names of its axes. */
  time: string;
  lat: string;
  lon: string;
  between: string;
  firstLat: number;
  firstLon: number;
  stepDeg: number;
  /** Seconds from 1970 to where its clock starts. */
  clockStart: number;
  /** What a stored number is multiplied by. */
  scale: number;
}

const DATASETS: Readonly<Record<Measure, Dataset>> = {
  chlorophyll: {
    id: 'noaacwN20VIIRSchlaDaily',
    variable: 'chlor_a',
    between: '[(0.0)]',
    northFirst: true,
    stride: 2,
    pastDayStep: 1,
    sourceId: 'noaa-chlorophyll',
    unit: 'mg/m³',
    min: 0.001,
    max: 100,
    grid: {
      path: 'CoastWatch/VIIRS/n20/chlora/DailyGlobal/WW00',
      time: 'time_baseline',
      lat: 'rows',
      lon: 'cols',
      between: '[0]',
      firstLat: 89.75625,
      firstLon: -180.01875,
      stepDeg: 0.0375,
      clockStart: 0,
      scale: 1,
    },
  },
  sst: {
    id: 'noaacwBLENDEDCsstDaily',
    variable: 'analysed_sst',
    between: '',
    northFirst: false,
    stride: 2,
    pastDayStep: 5,
    sourceId: 'noaa-sst',
    unit: '°C',
    min: -2,
    max: 45,
    grid: {
      path: 'BlendedSST5kmNightAggGHRSSTLoM',
      time: 'time',
      lat: 'lat',
      lon: 'lon',
      between: '',
      firstLat: -89.975,
      firstLon: -179.975,
      stepDeg: 0.05,
      clockStart: Date.UTC(1981, 0, 1) / 1000,
      // Hundredths of a degree above 273.15 K, which is 0 °C.
      scale: 0.01,
    },
  },
};

/** How long an answer waits for today's images. */
const LATEST_PATIENCE_MS = 12_000;
/** How long each of the two THREDDS requests is waited for before the backup is asked. */
const GRID_PATIENCE_MS = 5_000;
const IMAGES = 10;
/** A value needs this many separate clear cells behind it. */
const MIN_CELLS = 3;
/** Half the side of the box read around a point, in degrees (about 28 km). */
const NEAR_DEG = 0.25;
export const CHLOROPHYLL_NEAR_KM = 28;

export interface SatelliteCell {
  point: GeoPoint;
  value: number;
}

export interface SatelliteField extends SatellitePeriod {
  cells: SatelliteCell[];
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

/** Turns ERDDAP's table of readings into one middle value per grid cell. */
export function parseSatelliteField(
  raw: unknown,
  variable: string,
  range: { min: number; max: number },
  days?: { from: string; to: string },
): SatelliteField {
  const table = (raw as { table?: { columnNames?: unknown; rows?: unknown } } | null)?.table;
  if (!Array.isArray(table?.columnNames) || !Array.isArray(table.rows)) {
    throw new Error('Unexpected ERDDAP response shape');
  }
  const names = table.columnNames as unknown[];
  const [time, lat, lon, value] = ['time', 'latitude', 'longitude', variable].map((name) =>
    names.indexOf(name),
  ) as [number, number, number, number];
  if ([time, lat, lon, value].some((index) => index < 0)) {
    throw new Error('ERDDAP response lacks an expected column');
  }

  return middleValues(
    (table.rows as unknown[][]).map((row) => ({
      date: String(row[time]).slice(0, 10),
      latitude: Number(row[lat]),
      longitude: Number(row[lon]),
      reading: row[value],
    })),
    range,
    days,
  );
}

interface Reading {
  date: string;
  latitude: number;
  longitude: number;
  reading: unknown;
}

function middleValues(
  all: readonly Reading[],
  range: { min: number; max: number },
  days?: { from: string; to: string },
): SatelliteField {
  const readings = new Map<string, { point: GeoPoint; values: number[] }>();
  const dates = new Set<string>();
  for (const { date, latitude, longitude, reading } of all) {
    if (
      typeof reading !== 'number' ||
      !Number.isFinite(reading) ||
      reading < range.min ||
      reading > range.max ||
      // ERDDAP answers with the nearest image it has, even one outside the days
      // asked for.
      (days && (date < days.from || date > days.to))
    ) {
      continue;
    }
    const key = `${latitude},${longitude}`;
    const cell = readings.get(key) ?? { point: { latitude, longitude }, values: [] };
    cell.values.push(reading);
    readings.set(key, cell);
    dates.add(date);
  }
  const ordered = [...dates].sort();
  return {
    from: ordered[0] ?? '',
    to: ordered.at(-1) ?? '',
    images: ordered.length,
    cells: [...readings.values()].map(({ point, values }) => ({ point, value: median(values) })),
  };
}

/** The blocks of numbers in an OPeNDAP text reply, by the name of each. */
function opendapBlocks(raw: unknown): Map<string, number[]> {
  const blocks = new Map<string, number[]>();
  const body = String(raw).split(/^-{10,}$/m)[1];
  if (body === undefined) throw new Error('Unexpected OPeNDAP response shape');
  let current: number[] | null = null;
  for (const line of body.split(/\r?\n/)) {
    const heading = /^(?:\w+\.)?(\w+)(?:\[\d+\])+$/.exec(line.trim());
    if (heading) {
      current = [];
      blocks.set(heading[1] as string, current);
    } else if (line.trim() !== '') {
      // A row of a grid starts with its place in it: "[0][3], NaN, 0.82".
      const numbers = line.replace(/^(?:\[\d+\])+,/, '').split(',');
      current?.push(...numbers.map((entry) => (entry.trim() === '' ? NaN : Number(entry))));
    }
  }
  return blocks;
}

/** One middle value per grid cell, out of the THREDDS server's text. */
export function parseGridField(
  raw: unknown,
  measure: Measure,
  days?: { from: string; to: string },
): SatelliteField {
  const { variable, grid, ...range } = DATASETS[measure];
  const blocks = opendapBlocks(raw);
  const [values, times, lats, lons] = [variable, grid.time, grid.lat, grid.lon].map((name) =>
    blocks.get(name),
  );
  if (!values || !times || !lats || !lons) {
    throw new Error('OPeNDAP response lacks an expected part');
  }
  if (values.length !== times.length * lats.length * lons.length) {
    throw new Error('OPeNDAP response is not whole');
  }
  const dates = times.map((seconds) => day((seconds + grid.clockStart) * 1000));
  return middleValues(
    values.map((value, index) => ({
      date: dates[Math.floor(index / (lats.length * lons.length))] as string,
      latitude: roundTo(lats[Math.floor(index / lons.length) % lats.length] as number, 5),
      longitude: roundTo(lons[index % lons.length] as number, 5),
      reading: roundTo(value * grid.scale, 5),
    })),
    range,
    days,
  );
}

interface Box {
  south: number;
  north: number;
  west: number;
  east: number;
  stride: number;
}

/** The places of a box in the grid, as the server wants them. */
export function gridBox(measure: Measure, { south, north, west, east, stride }: Box): string {
  const { grid, northFirst } = DATASETS[measure];
  const row = (lat: number): number =>
    Math.round((northFirst ? grid.firstLat - lat : lat - grid.firstLat) / grid.stepDeg);
  const column = (lon: number): number => Math.round((lon - grid.firstLon) / grid.stepDeg);
  const [first, last] = northFirst ? [north, south] : [south, north];
  return (
    `${grid.between}[${row(first)}:${stride}:${row(last)}]` +
    `[${column(west)}:${stride}:${column(east)}]`
  );
}

/** The images from CoastWatch's THREDDS server. */
async function fetchGridField(
  measure: Measure,
  box: Box,
  cacheKey: string,
  days?: { from: string; to: string },
): Promise<FetchOutcome<SatelliteField>> {
  const { sourceId, variable, grid, pastDayStep } = DATASETS[measure];
  const base = `${env.sources.noaaThreddsBase}/dodsC/${grid.path}.ascii?`;
  const waits = {
    as: 'text',
    timeoutMs: 20_000,
    retries: 0,
    patienceMs: GRID_PATIENCE_MS,
  } as const;
  // Which images there are. The list is long and quickly read again: not stored.
  const images = await fetchJson<number[]>({
    ...waits,
    sourceId,
    url: base + grid.time,
    cacheKey: `noaa-images:${measure}`,
    ttlSeconds: 21_600,
    persist: false,
    allowStale: false,
    parse: (raw) => {
      const times = opendapBlocks(raw).get(grid.time);
      if (!times?.length) throw new Error('OPeNDAP response lists no images');
      return times;
    },
  });
  if (!images.ok) return images;

  const dates = images.value.map((seconds) => day((seconds + grid.clockStart) * 1000));
  const first = days
    ? dates.findIndex((date) => date >= days.from)
    : Math.max(0, dates.length - IMAGES);
  const last = days ? dates.filter((date) => date <= days.to).length - 1 : dates.length - 1;
  if (first === -1 || last < first) {
    return { ...images, value: { from: '', to: '', images: 0, cells: [] } };
  }
  const step = days ? pastDayStep : 1;
  const query = `${variable}[${first}:${step}:${last}]${gridBox(measure, box)}`;
  return fetchJson<SatelliteField>({
    ...waits,
    sourceId,
    url: base + encodeURIComponent(query),
    cacheKey,
    ttlSeconds: days ? 30 * 86_400 : 21_600,
    parse: (raw) => parseGridField(raw, measure, days),
  });
}

async function fetchField(
  measure: Measure,
  centre: GeoPoint,
  halfDeg: number,
  options: { stride?: number; days?: { from: string; to: string } } = {},
): Promise<FetchOutcome<SatelliteField>> {
  const set = DATASETS[measure];
  const stride = options.stride ?? set.stride;
  // Neighbouring boats share one request; 0.1 degrees is about one grid step.
  const lat = roundTo(centre.latitude, 1);
  const lon = roundTo(centre.longitude, 1);
  const [south, north] = [lat - halfDeg, lat + halfDeg].map((value) => value.toFixed(3));
  const [west, east] = [lon - halfDeg, lon + halfDeg].map((value) => value.toFixed(3));
  const { days } = options;
  const startedAt = Date.now();
  const place = `${lat}:${lon}:${halfDeg}:${stride}:${days ? `${days.from}:${days.to}` : 'latest'}`;
  const box = {
    south: lat - halfDeg,
    north: lat + halfDeg,
    west: lon - halfDeg,
    east: lon + halfDeg,
    stride,
  };
  const grid = await fetchGridField(measure, box, `noaa-grid:${set.id}:${place}`, days);
  if (grid.ok && grid.source.status === 'live') return grid;

  const query =
    `${set.variable}` +
    (days
      ? `[(${days.from}T12:00:00Z):${set.pastDayStep}:(${days.to}T12:00:00Z)]`
      : `[last-${IMAGES - 1}:last]`) +
    set.between +
    (set.northFirst ? `[(${north}):${stride}:(${south})]` : `[(${south}):${stride}:(${north})]`) +
    `[(${west}):${stride}:(${east})]`;

  const backup = await fetchJson<SatelliteField>({
    sourceId: set.sourceId,
    url: `${env.sources.noaaErddapBase}/griddap/${set.id}.json?${encodeURIComponent(query)}`,
    cacheKey: `noaa:${set.id}:${place}`,
    // New images come once a day; images of earlier years do not change.
    ttlSeconds: days ? 30 * 86_400 : 21_600,
    // Earlier years are read slowly, and an answer can do without them. On its
    // slow days this server takes 25 s for a page: the answer stops waiting long
    // before, and what still arrives is kept for the next question.
    ...(days
      ? { timeoutMs: 20_000, retries: 0 }
      : {
          timeoutMs: 40_000,
          retries: 1,
          patienceMs: Math.max(1_000, LATEST_PATIENCE_MS - (Date.now() - startedAt)),
        }),
    parse: (raw) => parseSatelliteField(raw, set.variable, set, days),
  });
  // Neither answered now: a copy kept from the first is better than nothing.
  return grid.ok && !backup.ok ? grid : backup;
}

const middleOf = (field: SatelliteField): number | null =>
  field.cells.length >= MIN_CELLS ? median(field.cells.map((cell) => cell.value)) : null;

const periodOf = ({ from, to, images }: SatelliteField): SatellitePeriod => ({ from, to, images });

export interface ChlorophyllReading {
  value: number | null;
  /** Set when the source says which days the value is from. */
  from: SatellitePeriod | null;
  source: SourceRef;
}

/** Chlorophyll-a near a point. Null, with the reason in `source`, when unread. */
export async function fetchChlorophyll(location: GeoPoint): Promise<ChlorophyllReading> {
  if (env.sources.incoisErddapBase !== null && env.sources.incoisChlorophyllDataset !== null) {
    const incois = await fetchIncoisChlorophyll(location);
    if (incois.value !== null) {
      return { ...incois, from: null };
    }
  }
  const outcome = await fetchField('chlorophyll', location, NEAR_DEG);
  if (!outcome.ok) {
    return { value: null, from: null, source: outcome.source };
  }
  const value = middleOf(outcome.value);
  return value === null
    ? {
        value: null,
        from: null,
        source: {
          ...outcome.source,
          note: 'Cloud or land covered this spot in the last ten satellite images.',
        },
      }
    : { value: roundTo(value, 2), from: periodOf(outcome.value), source: outcome.source };
}

/** Chlorophyll over a wide area, for "which waters are productive". */
export function fetchChlorophyllField(
  centre: GeoPoint,
  radiusKm: number,
): Promise<FetchOutcome<SatelliteField>> {
  return fetchField('chlorophyll', centre, roundTo(radiusKm / 111, 1), { stride: 4 });
}

/** The reading for one place out of images already read for the waters around it. */
export function readingWithin(
  field: SatelliteField,
  point: GeoPoint,
  distanceKm: (a: GeoPoint, b: GeoPoint) => number,
): Pick<ChlorophyllReading, 'value' | 'from'> {
  const cells = field.cells.filter((cell) => distanceKm(cell.point, point) <= CHLOROPHYLL_NEAR_KM);
  const value = middleOf({ ...field, cells });
  return value === null
    ? { value, from: null }
    : { value: roundTo(value, 2), from: periodOf(field) };
}

/** The middle of the clear cells within `withinKm` of a point. */
export function valueNear(
  field: SatelliteField,
  point: GeoPoint,
  withinKm: number,
  distanceKm: (a: GeoPoint, b: GeoPoint) => number,
): number | null {
  const near = field.cells.filter((cell) => distanceKm(cell.point, point) <= withinKm);
  return near.length === 0 ? null : roundTo(median(near.map((cell) => cell.value)), 2);
}

const YEARS_BACK = 3;
const DAYS_EITHER_SIDE = 7;
const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * A measurement now against the same two weeks of the last three years, from
 * the same satellite product. Same weeks, because the monsoon turns this sea
 * over every year: July against December would only show the season.
 */
export async function compareWithEarlierYears(
  measure: Measure,
  location: GeoPoint,
): Promise<{ comparison: OceanComparison | null; source: SourceRef }> {
  const set = DATASETS[measure];
  const now = await fetchField(measure, location, NEAR_DEG);
  const value = now.ok ? middleOf(now.value) : null;
  if (!now.ok || value === null) {
    return { comparison: null, source: now.source };
  }
  const years = Array.from({ length: YEARS_BACK }, (_, index) => index + 1);
  const past = await Promise.all(
    years.map(async (back) => {
      const centre = new Date(`${now.value.to}T12:00:00Z`);
      centre.setUTCFullYear(centre.getUTCFullYear() - back);
      const days = {
        from: day(centre.getTime() - DAYS_EITHER_SIDE * 86_400_000),
        to: day(centre.getTime() + DAYS_EITHER_SIDE * 86_400_000),
      };
      const outcome = await fetchField(measure, location, NEAR_DEG, { days });
      const then = outcome.ok ? middleOf(outcome.value) : null;
      return then === null ? null : { year: centre.getUTCFullYear(), value: roundTo(then, 2) };
    }),
  );
  return {
    comparison: {
      measure,
      unit: set.unit,
      current: { ...periodOf(now.value), value: roundTo(value, 2) },
      past: past.filter((entry) => entry !== null),
    },
    source: now.source,
  };
}
